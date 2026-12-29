import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.settings import settings
from ..database import get_db
from ..models import AuthSession, Device, Profile, User
from ..timeutil import utcnow
from ..scope import (
    forget_all_sessions,
    forget_session,
    hash_token,
    non_secret_placeholder,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

COOKIE = "liveit_session"
STATE_COOKIE = "liveit_oauth_state"
CALLBACK_PATH = "/api/auth/google/callback"
LOGIN_PATH = "/api/auth/google/login"
# Public home of the hosted app. Both official hostnames serve the same
# deployment, so both may start a sign-in; every other host falls back to
# FRONTEND_URL.
HOSTED_CANONICAL = "https://liveit.site"
HOSTED_ORIGINS = frozenset({HOSTED_CANONICAL, "https://liveit.fastapicloud.dev"})
_ORIGIN_RE = re.compile(r"^https?://[A-Za-z0-9.-]+(?::[0-9]{1,5})?$")
GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO = "https://www.googleapis.com/oauth2/v3/userinfo"

# The redirect preflight costs one outbound Google roundtrip. Caching a
# successful/failed check for a few minutes keeps that work off the login
# path without hiding a configuration fix for long.
_PREFLIGHT_TTL_SECONDS = 300.0
_preflight_cache: dict[tuple[str, str], tuple[float, bool]] = {}
_preflight_lock = threading.Lock()


def _env_bool(name: str, default: bool) -> bool:
    return os.getenv(name, str(default)).lower() in {"1", "true", "yes", "on"}


def google_enabled() -> bool:
    return bool(os.getenv("GOOGLE_CLIENT_ID") and os.getenv("GOOGLE_CLIENT_SECRET"))


def frontend_url() -> str:
    return (
        os.getenv("FRONTEND_URL") or "http://localhost:8180"
    ).strip().rstrip("/")


def _first_header(request: Request, name: str) -> str:
    return (request.headers.get(name) or "").split(",", 1)[0].strip()


def actual_origin(request: Request) -> str | None:
    """The origin the browser used, read from the proxy-aware Host headers."""
    scheme = _first_header(request, "x-forwarded-proto") or request.url.scheme
    host = (
        _first_header(request, "x-forwarded-host")
        or _first_header(request, "host")
        or request.url.netloc
    )
    origin = f"{scheme}://{host}"
    return origin if _ORIGIN_RE.fullmatch(origin) else None


def request_origin(request: Request) -> str:
    """The origin Liveit will redirect back to.

    The same deployment answers on more than one hostname (a custom domain
    plus the platform default). Cookies are host-scoped, so OAuth has to
    start and finish on one origin. Only origins the operator configured are
    accepted here; anything else falls back to the canonical FRONTEND_URL,
    which also stops a spoofed Host header from steering the flow.
    """
    candidate = actual_origin(request)
    canonical = frontend_url()
    allowed = {canonical, *settings.CORS_ORIGINS}
    if canonical in HOSTED_ORIGINS:
        # The hosted deployment answers on both official hostnames.
        allowed |= HOSTED_ORIGINS
    if candidate and candidate in allowed:
        return candidate
    return canonical


def callback_uri(origin: str) -> str:
    return f"{origin}{CALLBACK_PATH}"


def redirect_uri(request: Request | None = None) -> str:
    explicit = os.getenv("OAUTH_REDIRECT_URI", "").strip()
    if explicit:
        return explicit
    origin = request_origin(request) if request is not None else frontend_url()
    return callback_uri(origin)


def _secure_cookie(request: Request | None = None) -> bool:
    # Never send a session cookie without Secure over HTTPS, even if the
    # deployment forgot to set SESSION_COOKIE_SECURE. Plain HTTP (local dev)
    # still follows the environment flag; when the flag is not set at all,
    # production defaults to Secure and development does not.
    if request is not None:
        if request.url.scheme.lower() == "https":
            return True
        proto = request.headers.get("x-forwarded-proto", "")
        if proto.split(",", 1)[0].strip().lower() == "https":
            return True
    raw = os.getenv("SESSION_COOKIE_SECURE", "").strip()
    if not raw:
        return settings.is_prod
    return raw.lower() in {"1", "true", "yes", "on"}


def _session_days() -> int:
    # Match every other numeric setting: a typo'd SESSION_DAYS must not
    # crash every login with a 500.
    raw = os.getenv("SESSION_DAYS", "").strip()
    try:
        value = int(raw) if raw else 30
    except ValueError:
        return 30
    return max(1, value)


def _allowed_emails() -> set[str]:
    raw = os.getenv("ALLOWED_EMAILS", "")
    return {item.strip().lower() for item in raw.split(",") if item.strip()}


def _user_payload(user: User) -> dict:
    return {
        "id": user.public_id,
        "email": user.email,
        "name": user.name or user.email.split("@")[0],
        "picture": user.picture,
    }


def _create_session(db: Session, user: User) -> str:
    db.execute(delete(AuthSession).where(AuthSession.expires_at < utcnow()))
    token = secrets.token_urlsafe(32)
    db.add(
        AuthSession(
            token=non_secret_placeholder(),
            token_hash=hash_token(token),
            user_id=user.id,
            expires_at=utcnow() + timedelta(days=_session_days()),
        )
    )
    db.commit()
    return token


def _set_session_cookie(
    response: Response, token: str, request: Request
) -> None:
    response.set_cookie(
        COOKIE,
        token,
        max_age=_session_days() * 86_400,
        httponly=True,
        samesite="lax",
        secure=_secure_cookie(request),
        path="/",
    )


def _clear_cookie(response: Response, name: str, request: Request | None) -> None:
    """Expire a cookie with the same security attributes it was set with."""
    response.delete_cookie(
        name,
        path="/",
        httponly=True,
        samesite="lax",
        secure=_secure_cookie(request),
    )


def session_user(db: Session, token: str | None) -> User | None:
    if not token:
        return None
    token_hash = hash_token(token)
    row = db.execute(
        select(User, AuthSession.expires_at)
        .join(AuthSession, AuthSession.user_id == User.id)
        .where(AuthSession.token_hash == token_hash)
    ).first()
    if row is None:
        return None
    user, expires_at = row
    if expires_at < utcnow():
        db.execute(delete(AuthSession).where(AuthSession.token_hash == token_hash))
        db.commit()
        return None
    return user


def _fail(reason: str, request: Request | None = None) -> RedirectResponse:
    if request is not None:
        audit(
            "auth.login_failed",
            reason=reason,
            client=request.client.host if request.client else None,
            method="google",
        )
    # request_origin only returns a configured origin, so this cannot be
    # steered by a spoofed Host header.
    base = request_origin(request) if request is not None else frontend_url()
    response = RedirectResponse(f"{base}/?auth={reason}", status_code=302)
    # A failed callback must not leave the one-time state cookie behind for
    # its remaining max-age.
    _clear_cookie(response, STATE_COOKIE, request)
    return response


@router.get("/config")
def auth_config() -> dict:
    return {"google": google_enabled()}


@router.get("/me")
def me(request: Request, db: Session = Depends(get_db)) -> dict:
    user = session_user(db, request.cookies.get(COOKIE))
    return {"user": _user_payload(user) if user else None}


def _redirect_uri_registered(redirect: str) -> bool:
    """Google reports redirect mismatches on its own error page.

    A quick preflight lets the app explain the fix locally instead of sending
    the person to Google's generic "Access blocked" page. Network failures are
    not treated as a mismatch; Google still gets the final say.
    """
    client_id = os.getenv("GOOGLE_CLIENT_ID", "")
    key = (client_id, redirect)
    now = time.monotonic()
    with _preflight_lock:
        hit = _preflight_cache.get(key)
        if hit and hit[0] > now:
            return hit[1]

    params = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "redirect_uri": redirect,
            "response_type": "code",
            "scope": "openid email profile",
            "state": "liveit-preflight",
            "access_type": "online",
            "prompt": "select_account",
        }
    )
    request = urllib.request.Request(
        f"{GOOGLE_AUTH}?{params}",
        headers={"User-Agent": "Mozilla/5.0"},
    )
    try:
        # Short timeout: this runs on the login path inside the worker, so
        # a slow Google response must fail open quickly instead of holding
        # the request for the better part of ten seconds.
        with urllib.request.urlopen(request, timeout=3) as response:
            body = response.read(8192).decode("utf-8", "replace")
            final_url = response.geturl()
        registered = (
            "signin/oauth/error" not in final_url
            and "redirect_uri_mismatch" not in body
        )
    except urllib.error.HTTPError as exc:
        # Google responds with HTTP 400 on signin/oauth/error for
        # redirect_uri_mismatch; urllib raises HTTPError for 4xx, so read the
        # error body instead of treating it as a transient network failure.
        try:
            body = exc.read(8192).decode("utf-8", "replace")
            final_url = exc.geturl() or ""
        finally:
            exc.close()
        if (
            "signin/oauth/error" in final_url
            or "redirect_uri_mismatch" in body
        ):
            registered = False
        else:
            return True
    except Exception:
        # Do not cache a transient network failure as a mismatch.
        return True

    with _preflight_lock:
        if len(_preflight_cache) > 16:
            for old_key, (expires_at, _) in list(_preflight_cache.items()):
                if expires_at <= now:
                    _preflight_cache.pop(old_key, None)
        _preflight_cache[key] = (now + _PREFLIGHT_TTL_SECONDS, registered)
    return registered


@router.get("/google/login")
def google_login(request: Request) -> RedirectResponse:
    if not google_enabled():
        return _fail("not_configured", request)

    canonical = frontend_url()
    redirect = redirect_uri(request)
    # Cookies follow the callback's host, not the one that rendered the page.
    # With no OAUTH_REDIRECT_URI override this is the request origin; with an
    # override it is whatever host the operator pinned.
    parsed = urllib.parse.urlsplit(redirect)
    callback_origin = f"{parsed.scheme}://{parsed.netloc}"
    if not _ORIGIN_RE.fullmatch(callback_origin):
        callback_origin = canonical
    bounce = f"{callback_origin}{LOGIN_PATH}?host=canonical"
    one_hop = request.query_params.get("host") == "canonical"

    # A second hostname shares the app but not its cookies. Move the browser
    # to the origin the callback will use before writing the state cookie.
    # The `host=canonical` marker stops a proxy that rewrites Host from
    # looping: after one hop we trust the configured origin and continue.
    actual = actual_origin(request)
    if actual and actual != callback_origin and not one_hop:
        return RedirectResponse(bounce, status_code=302)

    registered = _redirect_uri_registered(redirect)

    # The custom host is configured but Google does not know its callback
    # yet. Finish the sign-in on the canonical host instead of failing.
    if not registered and callback_origin != canonical and not one_hop:
        return RedirectResponse(
            f"{canonical}{LOGIN_PATH}?host=canonical", status_code=302
        )

    if not registered:
        audit(
            "auth.login_failed",
            reason="redirect_mismatch",
            client=request.client.host if request.client else None,
            method="google",
        )
        encoded = urllib.parse.quote(redirect, safe="")
        return RedirectResponse(
            f"{canonical}/?auth=redirect_mismatch&redirect_uri={encoded}",
            status_code=302,
        )

    state = secrets.token_urlsafe(24)
    params = urllib.parse.urlencode(
        {
            "client_id": os.getenv("GOOGLE_CLIENT_ID", ""),
            "redirect_uri": redirect,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "online",
            "prompt": "select_account",
        }
    )
    response = RedirectResponse(f"{GOOGLE_AUTH}?{params}", status_code=302)
    response.set_cookie(
        STATE_COOKIE,
        state,
        max_age=600,
        httponly=True,
        samesite="lax",
        secure=_secure_cookie(request),
        path="/",
    )
    return response


@router.get("/google/callback")
def google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
) -> RedirectResponse:
    if error or not code or not state:
        return _fail("error", request)
    cookie_state = request.cookies.get(STATE_COOKIE)
    if not cookie_state or not state or not secrets.compare_digest(
        cookie_state, state
    ):
        return _fail("state", request)

    try:
        body = urllib.parse.urlencode(
            {
                "code": code,
                "client_id": os.getenv("GOOGLE_CLIENT_ID", ""),
                "client_secret": os.getenv("GOOGLE_CLIENT_SECRET", ""),
                # Must equal the redirect_uri used to start the flow, which
                # is this same callback origin.
                "redirect_uri": redirect_uri(request),
                "grant_type": "authorization_code",
            }
        ).encode()
        token_request = urllib.request.Request(
            GOOGLE_TOKEN,
            data=body,
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(token_request, timeout=20) as response:
            tokens = json.loads(response.read().decode("utf-8"))

        access_token = tokens.get("access_token")
        if not access_token:
            return _fail("error", request)

        user_request = urllib.request.Request(
            GOOGLE_USERINFO,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(user_request, timeout=20) as response:
            info = json.loads(response.read().decode("utf-8"))
    except Exception:
        return _fail("error", request)

    sub = str(info.get("sub") or "")[:120]
    email = str(info.get("email") or "").strip().lower()[:200]
    if not sub or not email:
        return _fail("error", request)
    # Require an explicit true: a string "false" (or any other truthy value)
    # must not pass as a verified email.
    verified = info.get("email_verified")
    if not (verified is True or str(verified).strip().lower() == "true"):
        return _fail("unverified", request)

    allowed = _allowed_emails()
    if allowed and email not in allowed:
        return _fail("not_allowed", request)

    user = db.scalar(select(User).where(User.google_sub == sub))
    if user is None:
        user = db.scalar(select(User).where(User.email == email))
        # A different Google account presenting the same *verified* email must
        # not inherit an existing account: recycled/reassigned corporate
        # mailboxes hand a new person the same address, and silently rotating
        # the victim's google_sub turns a convenience link into a takeover and
        # a lockout primitive. Only link by email when the account has no
        # identity bound yet (legacy row); otherwise refuse and flag it.
        if user is not None and user.google_sub and user.google_sub != sub:
            audit(
                "auth.sub_conflict",
                actor=email,
                method="google",
                client=request.client.host if request.client else None,
            )
            return _fail("email_taken", request)
    else:
        # The account is known by its Google identity, but the Google email
        # now matches another account's address. Writing it would break the
        # unique email constraint (a 500 on sign-in); refuse instead.
        conflict = db.scalar(
            select(User).where(User.email == email, User.id != user.id)
        )
        if conflict is not None:
            audit(
                "auth.sub_conflict",
                actor=email,
                method="google",
                client=request.client.host if request.client else None,
            )
            return _fail("email_taken", request)
    if user is None:
        user = User(google_sub=sub, email=email)
        db.add(user)

    user.google_sub = sub
    user.email = email
    user.name = str(info.get("name") or email.split("@")[0])[:120]
    picture = info.get("picture")
    user.picture = str(picture)[:500] if picture else None
    user.last_login = utcnow()
    try:
        db.commit()
    except IntegrityError:
        # Two sign-ins raced to claim the same email or identity. Roll back
        # and fail cleanly instead of returning a 500 from the callback.
        db.rollback()
        audit(
            "auth.sub_conflict",
            actor=email,
            method="google",
            client=request.client.host if request.client else None,
        )
        return _fail("email_taken", request)
    db.refresh(user)

    token = _create_session(db, user)
    # Stay on the host that started the sign-in; the state check above proves
    # this callback came from our own flow.
    response = RedirectResponse(f"{request_origin(request)}/app", status_code=302)
    _set_session_cookie(response, token, request)
    _clear_cookie(response, STATE_COOKIE, request)
    audit(
        "auth.login",
        actor=user.email,
        user_id=user.id,
        method="google",
        client=request.client.host if request.client else None,
    )
    return response


@router.post("/logout-all")
def logout_all(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict:
    """Revoke every browser session and device token for this account."""
    token = request.cookies.get(COOKIE)
    user = session_user(db, token)
    if user is None:
        raise HTTPException(status_code=401, detail="Not authenticated")
    profile = db.scalar(select(Profile).where(Profile.user_id == user.id))
    if (
        profile is not None
        and profile.focus_lock_until is not None
        and profile.focus_lock_until > utcnow()
    ):
        raise HTTPException(
            status_code=409,
            detail="Focus mode is active. Finish focus mode before signing out.",
        )
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
    db.execute(
        update(Device)
        .where(Device.user_id == user.id, Device.revoked.is_(False))
        .values(revoked=True, revoked_reason="logout_all")
    )
    db.commit()
    forget_all_sessions()
    _clear_cookie(response, COOKIE, request)
    audit(
        "auth.logout_all",
        actor=user.email,
        user_id=user.id,
        client=request.client.host if request.client else None,
    )
    return {"ok": True}


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict:
    user = session_user(db, request.cookies.get(COOKIE))
    profile = (
        db.scalar(select(Profile).where(Profile.user_id == user.id))
        if user is not None
        else None
    )
    if (
        profile is not None
        and profile.focus_lock_until is not None
        and profile.focus_lock_until > utcnow()
    ):
        raise HTTPException(
            status_code=409,
            detail="Focus mode is active. Finish focus mode before signing out.",
        )
    token = request.cookies.get(COOKIE)
    if token:
        db.execute(
            delete(AuthSession).where(
                AuthSession.token_hash == hash_token(token)
            )
        )
        db.commit()
        forget_session(token)
        audit(
            "auth.logout",
            actor=user.email if user else None,
            user_id=user.id if user else None,
            client=request.client.host if request.client else None,
        )
    _clear_cookie(response, COOKIE, request)
    return {"ok": True}
