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
from datetime import datetime

from fastapi import HTTPException, Request
from sqlalchemy import event, select
from sqlalchemy.orm import Session, with_loader_criteria

from .models import AuthSession, Profile, User, UserOwned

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


def issue_device_token(profile: Profile) -> str:
    raw = new_device_token()
    profile.ingest_token_hash = hash_token(raw)
    profile.ingest_token_hint = token_hint(raw)
    profile.ingest_token = non_secret_placeholder()
    return raw


def request_device_token(request: Request) -> str:
    authorization = request.headers.get("authorization", "").strip()
    if authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return request.headers.get("x-liveit-token", "").strip()


def user_from_device_token(db: Session, token: str | None) -> User | None:
    if not token:
        return None
    profile = db.scalar(
        select(Profile).where(Profile.ingest_token_hash == hash_token(token))
    )
    if profile is None:
        return None
    return db.get(User, profile.user_id)


def session_user_from_request(request: Request, db: Session) -> User | None:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    row = db.scalar(
        select(AuthSession).where(AuthSession.token_hash == hash_token(token))
    )
    if row is None or row.expires_at < datetime.utcnow():
        return None
    return db.get(User, row.user_id)


def resolve_request_user(request: Request, db: Session) -> User:
    """Accept a browser session or a device token for device-readable routes."""
    user = session_user_from_request(request, db)
    if user is None:
        user = user_from_device_token(db, request_device_token(request))
    if user is None:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return user


def require_device_user(request: Request, db: Session) -> User:
    user = user_from_device_token(db, request_device_token(request))
    if user is None:
        raise HTTPException(status_code=401, detail="Missing or invalid device token")
    set_user_scope(user.id)
    return user


def ensure_profile(db: Session) -> Profile:
    user_id = current_user_id()
    profile = db.scalar(select(Profile).where(Profile.user_id == user_id))
    if profile is None:
        profile = Profile(
            user_id=user_id,
            ingest_token=non_secret_placeholder(),
            name="You",
            handle=f"user-{user_id}",
        )
        db.add(profile)
        db.commit()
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
