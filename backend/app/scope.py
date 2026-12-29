"""Per-request user scoping for the single database.

Liveit used to be one shared workspace. Every data row now belongs to a user,
and this module makes that impossible to forget: authenticated requests set a
context variable, and every ORM SELECT on a ``UserOwned`` model is filtered to
that user automatically. Writes and deletes still set ``user_id`` explicitly.
"""

from __future__ import annotations

import hashlib
import secrets
import time
from contextvars import ContextVar, Token
from datetime import timedelta

from fastapi import HTTPException, Request
from sqlalchemy import delete, event, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, with_loader_criteria

from .core.audit import audit
from .core.settings import settings
from .models import AuthSession, Device, Profile, User, UserOwned
from .timeutil import utcnow

_current_user_id: ContextVar[int | None] = ContextVar(
    "liveit_current_user_id", default=None
)

SESSION_COOKIE = "liveit_session"

# Very short-lived session validation cache. Logout explicitly forgets the
# token, so a deleted session cannot keep reading for the full cache window.
_session_cache: dict[str, tuple[float, int]] = {}
_SESSION_CACHE_SECONDS = 5.0


def cached_session_user(token: str) -> int | None:
    hit = _session_cache.get(token)
    if hit is None:
        return None
    expires_at, user_id = hit
    if expires_at <= time.monotonic():
        _session_cache.pop(token, None)
        return None
    return user_id


def remember_session(token: str, user_id: int) -> None:
    if len(_session_cache) > 512:
        _session_cache.clear()
    _session_cache[token] = (time.monotonic() + _SESSION_CACHE_SECONDS, user_id)


def forget_session(token: str | None) -> None:
    if token:
        _session_cache.pop(token, None)


def forget_all_sessions() -> None:
    _session_cache.clear()


def set_user_scope(user_id: int) -> Token:
    return _current_user_id.set(user_id)


def reset_user_scope(token: Token) -> None:
    _current_user_id.reset(token)


def maybe_user_id() -> int | None:
    return _current_user_id.get()


def clear_user_scope() -> Token:
    """Run the following queries across every account (platform aggregates)."""
    return _current_user_id.set(None)


def current_user_id() -> int:
    user_id = _current_user_id.get()
    if user_id is None:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return user_id


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def token_hint(token: str) -> str:
    if len(token) <= 14:
        return token
    return f"{token[:7]}…{token[-4:]}"


def new_device_token() -> str:
    return f"lv1_{secrets.token_urlsafe(32)}"


def non_secret_placeholder() -> str:
    """Satisfy old NOT NULL token columns without storing a usable secret."""
    return f"hashed_{secrets.token_hex(16)}"


def issue_device_token(
    db: Session,
    user_id: int,
    name: str,
    *,
    expires_in: timedelta | None = None,
) -> tuple[Device, str]:
    raw = new_device_token()
    ttl = (
        expires_in
        if expires_in is not None
        else timedelta(days=settings.DEVICE_TOKEN_DAYS)
    )
    device = Device(
        user_id=user_id,
        name=(name.strip() or "Device")[:80],
        token_hash=hash_token(raw),
        token_hint=token_hint(raw),
        expires_at=utcnow() + ttl,
    )
    db.add(device)
    db.commit()
    db.refresh(device)
    return device, raw


def request_device_token(request: Request) -> str:
    authorization = request.headers.get("authorization", "").strip()
    if authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return request.headers.get("x-liveit-token", "").strip()


def request_device_id(request: Request) -> str:
    return request.headers.get("x-liveit-device", "").strip()


def device_from_token(
    db: Session,
    token: str | None,
    device_id: str,
) -> tuple[User | None, Device | None, str]:
    if not token:
        return None, None, "missing"
    row = db.execute(
        select(Device, User)
        .join(User, User.id == Device.user_id)
        .where(
            Device.token_hash == hash_token(token),
            Device.revoked.is_(False),
        )
    ).first()
    if row is None:
        return None, None, "invalid"
    device, user = row

    now = utcnow()
    if device.expires_at is not None and device.expires_at < now:
        # Sliding inactivity expiry. The dashboard re-pairs automatically on
        # the next sync, so an active device never notices.
        return None, device, "expired"
    device_id = device_id[:120]
    if not device_id:
        return None, device, "device-required"

    now = utcnow()
    if device.device_id is None:
        # Bind atomically so two concurrent first requests from different
        # install ids cannot overwrite each other instead of triggering the
        # mismatch lockdown below.
        bound = db.execute(
            update(Device)
            .where(
                Device.id == device.id,
                Device.revoked.is_(False),
                Device.device_id.is_(None),
                or_(Device.expires_at.is_(None), Device.expires_at >= now),
            )
            .values(
                device_id=device_id,
                last_seen=now,
                expires_at=now + timedelta(days=settings.DEVICE_TOKEN_DAYS),
            )
        )
        if bound.rowcount == 1:
            # No IP: binding uses the random device id; storing addresses
            # would keep personal data nothing ever reads.
            db.commit()
            db.refresh(device)
            # First-bind is when a stolen unbound token (within its short grace
            # window) becomes permanently bound — audit it so operators can see
            # which device id claimed each token and when.
            audit(
                "device.bound",
                user_id=device.user_id,
                device=device.public_id,
            )
            return user, device, "ok"
        db.rollback()
        device = db.get(Device, device.id)
        if device is None or device.revoked:
            return None, None, "invalid"
        if device.expires_at is not None and device.expires_at < now:
            return None, device, "expired"
        if device.device_id is None:
            return None, device, "invalid"

    if device.device_id != device_id:
        # A token copied to another device is an immediate compromise signal:
        # revoke every device token and every browser session for the account.
        db.execute(
            update(Device)
            .where(Device.user_id == device.user_id, Device.revoked.is_(False))
            .values(revoked=True, revoked_reason="device_mismatch")
        )
        db.execute(
            delete(AuthSession).where(AuthSession.user_id == device.user_id)
        )
        db.commit()
        forget_all_sessions()
        audit(
            "device.mismatch_lockdown",
            user_id=device.user_id,
            device_row=device.id,
            reason="device_mismatch",
        )
        return None, device, "device-mismatch"

    if (
        device.last_seen is None
        or (now - device.last_seen).total_seconds() > 60
    ):
        device.last_seen = now
        # Sliding renewal: any use pushes the expiry out again.
        device.expires_at = now + timedelta(days=settings.DEVICE_TOKEN_DAYS)
        db.commit()
    return user, device, "ok"


def session_user_from_request(request: Request, db: Session) -> User | None:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    row = db.execute(
        select(User, AuthSession.expires_at)
        .join(AuthSession, AuthSession.user_id == User.id)
        .where(AuthSession.token_hash == hash_token(token))
    ).first()
    if row is None:
        return None
    user, expires_at = row
    if expires_at < utcnow():
        return None
    return user


_DEVICE_ERRORS = {
    "missing": "Missing device token",
    "invalid": "Invalid or revoked device token",
    "expired": "Device token expired. Re-pair this device to continue.",
    "device-required": "Device identifier required",
    "device-mismatch": (
        "Device mismatch. All device tokens and browser sessions for this "
        "account were revoked. Sign in with Google and reconnect your browser "
        "extension."
    ),
}


def resolve_request_user(request: Request, db: Session) -> User:
    """Accept a browser session or a bound device token."""
    user = session_user_from_request(request, db)
    if user is not None:
        # Scope to the resolved identity here too. The middleware does this for
        # normal session routes, but a caller on a path the middleware leaves
        # unscoped would otherwise run the query unscoped and read across every
        # account through the ORM hook (which is a no-op when scope is unset).
        set_user_scope(user.id)
        return user
    user, _device, reason = device_from_token(
        db,
        request_device_token(request),
        request_device_id(request),
    )
    if user is None:
        raise HTTPException(
            status_code=401,
            detail=_DEVICE_ERRORS.get(reason, "Not authenticated"),
        )
    set_user_scope(user.id)
    return user


def require_device_user(request: Request, db: Session) -> User:
    user, _device, reason = device_from_token(
        db,
        request_device_token(request),
        request_device_id(request),
    )
    if user is None:
        raise HTTPException(
            status_code=401,
            detail=_DEVICE_ERRORS.get(reason, "Missing or invalid device token"),
        )
    set_user_scope(user.id)
    return user


def ensure_profile(db: Session) -> Profile:
    user_id = current_user_id()
    profile = db.scalar(select(Profile).where(Profile.user_id == user_id))
    if profile is None:
        user = db.get(User, user_id)
        # Never derive a handle from the integer primary key: it would leak
        # account age and make ids enumerable in exports and the API.
        suffix = (
            user.public_id[:8]
            if user is not None and user.public_id
            else secrets.token_hex(4)
        )
        profile = Profile(
            user_id=user_id,
            ingest_token=non_secret_placeholder(),
            name="You",
            handle=f"user-{suffix}",
        )
        db.add(profile)
        try:
            db.commit()
        except IntegrityError:
            # Two first requests for a fresh account can race to create the
            # profile. The loser reads the winner's row instead of returning 500.
            db.rollback()
            profile = db.scalar(select(Profile).where(Profile.user_id == user_id))
            if profile is None:
                raise
        else:
            db.refresh(profile)
    return profile


@event.listens_for(Session, "do_orm_execute")
def _apply_user_scope(execute_state) -> None:
    if not execute_state.is_select or execute_state.is_column_load:
        return
    user_id = _current_user_id.get()
    if user_id is None:
        return
    execute_state.statement = execute_state.statement.options(
        with_loader_criteria(
            UserOwned,
            lambda cls: cls.user_id == user_id,
            include_aliases=True,
            track_closure_variables=False,
        )
    )
