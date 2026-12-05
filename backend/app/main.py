import hashlib
import secrets
import time
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

from fastapi import Depends, FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import inspect, text

from .core import (
    configure_logging,
    configure_middleware,
    get_logger,
    health_payload,
    readiness_payload,
    register_exception_handlers,
    settings,
)
from .database import Base, SessionLocal, engine, get_db
from .focus_split import recompute_daily_stats
from .routers import (
    activity,
    analytics,
    apps,
    auth,
    browser,
    day,
    devices,
    export,
    focus,
    goals,
    ingest,
    insights,
    patterns,
    profile,
    report,
    setup,
)
from .routers.auth import COOKIE, session_user
from .scope import (
    cached_session_user,
    forget_session,
    remember_session,
    reset_user_scope,
    set_user_scope,
)

configure_logging()
logger = get_logger("main")

PUBLIC_API_PREFIXES = ("/api/auth", "/api/health", "/api/ready", "/api/ingest")
# The phone reads these without a browser session: it is the local tracker.
PUBLIC_DEVICE_READS = {"/api/profile", "/api/focus/lock"}
# The paired browser extension and phone may also stop a focus lock with their
# device token (the extension popup's emergency exit).
PUBLIC_DEVICE_WRITES = {"/api/focus/lock"}


def _ensure_profile_columns() -> None:
    """Tiny forward-only migration for the single-user SQLite database."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    additions = {
        "profile": {
            "track_apps": "BOOLEAN DEFAULT 1",
            "track_opens": "BOOLEAN DEFAULT 1",
            "track_touches": "BOOLEAN DEFAULT 1",
            "track_reels": "BOOLEAN DEFAULT 1",
            "overlay_bubble": "BOOLEAN DEFAULT 0",
            "sync_interval_minutes": "INTEGER DEFAULT 15",
            "focus_allowed_packages": "TEXT DEFAULT '[]'",
            "focus_allowed_domains": "TEXT DEFAULT '[]'",
            "focus_lock_until": "DATETIME",
            "focus_lock_label": "TEXT DEFAULT ''",
            "late_night_start": "INTEGER DEFAULT 22",
            "late_night_end": "INTEGER DEFAULT 6",
            "week_start": "INTEGER DEFAULT 0",
        },
        "daily_stats": {
            "focus_app_minutes": "INTEGER DEFAULT 0",
            "raw_screen_minutes": "INTEGER DEFAULT 0",
        },
    }
    with engine.begin() as connection:
        for table, columns in additions.items():
            if table not in tables:
                continue
            existing = {
                column["name"] for column in inspector.get_columns(table)
            }
            for name, ddl in columns.items():
                if name not in existing:
                    connection.execute(
                        text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")
                    )


def _ensure_user_isolation() -> None:
    """Forward-only migration from the old shared workspace to per-user rows.

    Existing rows are assigned to the most recently active account, which is
    the best available owner for the old shared workspace. Every other account
    starts empty and gets its own profile and device token the first time it
    signs in.
    """
    data_tables = [
        "daily_stats",
        "app_usage",
        "hourly_stats",
        "goals",
        "day_plans",
        "focus_sessions",
        "profile",
        "app_sessions",
        "browser_usage",
        "browser_sessions",
    ]
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if not tables:
        return

    with engine.begin() as connection:
        for table in data_tables:
            if table not in tables:
                continue
            columns = {column["name"] for column in inspector.get_columns(table)}
            if "user_id" not in columns:
                connection.execute(
                    text(f"ALTER TABLE {table} ADD COLUMN user_id INTEGER")
                )
        if "profile" in tables:
            columns = {column["name"] for column in inspector.get_columns("profile")}
            if "ingest_token" not in columns:
                connection.execute(
                    text(
                        "ALTER TABLE profile ADD COLUMN ingest_token VARCHAR(80)"
                    )
                )

        owner_id = None
        if "users" in tables:
            owner_id = connection.execute(
                text(
                    "SELECT id FROM users "
                    "ORDER BY COALESCE(last_login, created_at) DESC, id DESC "
                    "LIMIT 1"
                )
            ).scalar()

        if owner_id is not None:
            for table in data_tables:
                if table in tables and table != "profile":
                    connection.execute(
                        text(
                            f"UPDATE {table} SET user_id = :owner_id "
                            "WHERE user_id IS NULL"
                        ),
                        {"owner_id": owner_id},
                    )

            if "profile" in tables:
                # The old app used a single profile row (id=1). Keep the first
                # row for the historical owner and leave any stray extra rows
                # unassigned so the unique user_id index can be created.
                profile_ids = connection.execute(
                    text("SELECT id FROM profile ORDER BY id")
                ).scalars().all()
                if profile_ids:
                    connection.execute(
                        text(
                            "UPDATE profile SET user_id = :owner_id "
                            "WHERE id = :profile_id AND user_id IS NULL"
                        ),
                        {"owner_id": owner_id, "profile_id": profile_ids[0]},
                    )
                token_ids = connection.execute(
                    text("SELECT id FROM profile WHERE ingest_token IS NULL")
                ).scalars().all()
                for profile_id in token_ids:
                    connection.execute(
                        text(
                            "UPDATE profile SET ingest_token = :token "
                            "WHERE id = :profile_id"
                        ),
                        {
                            "token": secrets.token_urlsafe(32),
                            "profile_id": profile_id,
                        },
                    )

    # Drop the old single-user uniqueness rules. PostgreSQL can do this
    # directly. SQLite cannot drop a column-level UNIQUE constraint, so a
    # second account on an existing local SQLite file should start from a
    # fresh database (the hosted deployment uses PostgreSQL).
    inspector = inspect(engine)
    if engine.dialect.name == "postgresql":
        with engine.begin() as connection:
            for table in data_tables:
                if table not in tables:
                    continue
                for constraint in inspector.get_unique_constraints(table):
                    columns = set(constraint.get("column_names") or [])
                    name = constraint.get("name")
                    if name and "user_id" not in columns:
                        connection.execute(
                            text(
                                f'ALTER TABLE {table} '
                                f'DROP CONSTRAINT IF EXISTS "{name}"'
                            )
                        )
                for index in inspector.get_indexes(table):
                    columns = set(index.get("column_names") or [])
                    name = index.get("name")
                    if name and index.get("unique") and "user_id" not in columns:
                        connection.execute(
                            text(f'DROP INDEX IF EXISTS "{name}"')
                        )

    unique_indexes = {
        "daily_stats": ("uq_daily_user_day", ["user_id", "day"]),
        "app_usage": ("uq_app_user_day", ["user_id", "day", "package"]),
        "hourly_stats": ("uq_hour_user_day", ["user_id", "day", "hour"]),
        "day_plans": ("uq_plan_user_day", ["user_id", "day"]),
        "browser_usage": (
            "uq_browser_user_day_domain",
            ["user_id", "day", "browser", "domain"],
        ),
        "profile": ("uq_profile_user", ["user_id"]),
    }
    with engine.begin() as connection:
        for table, (name, columns) in unique_indexes.items():
            if table in tables:
                connection.execute(
                    text(
                        f'CREATE UNIQUE INDEX IF NOT EXISTS "{name}" '
                        f"ON {table} ({', '.join(columns)})"
                    )
                )
        if "profile" in tables:
            columns = {column["name"] for column in inspector.get_columns("profile")}
            if "ingest_token" in columns:
                connection.execute(
                    text(
                        'CREATE UNIQUE INDEX IF NOT EXISTS "uq_profile_token" '
                        "ON profile (ingest_token)"
                    )
                )
        for table in data_tables:
            if table in tables:
                connection.execute(
                    text(
                        f'CREATE INDEX IF NOT EXISTS "ix_{table}_user_id" '
                        f"ON {table} (user_id)"
                    )
                )


def _hash_token(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _token_hint(value: str) -> str:
    return value if len(value) <= 14 else f"{value[:7]}…{value[-4:]}"


def _ensure_token_hashing() -> None:
    """Hash session and device tokens so a database dump cannot be replayed."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if not tables:
        return

    with engine.begin() as connection:
        if "profile" in tables:
            columns = {column["name"] for column in inspector.get_columns("profile")}
            if "ingest_token_hash" not in columns:
                connection.execute(
                    text("ALTER TABLE profile ADD COLUMN ingest_token_hash VARCHAR(64)")
                )
            if "ingest_token_hint" not in columns:
                connection.execute(
                    text(
                        "ALTER TABLE profile ADD COLUMN ingest_token_hint VARCHAR(40) "
                        "DEFAULT ''"
                    )
                )
            rows = connection.execute(
                text(
                    "SELECT id, ingest_token FROM profile "
                    "WHERE ingest_token IS NOT NULL "
                    "AND ingest_token_hash IS NULL"
                )
            ).all()
            for profile_id, raw in rows:
                connection.execute(
                    text(
                        "UPDATE profile SET ingest_token_hash = :hash, "
                        "ingest_token_hint = :hint, ingest_token = :placeholder "
                        "WHERE id = :profile_id"
                    ),
                    {
                        "hash": _hash_token(raw),
                        "hint": _token_hint(raw),
                        "placeholder": f"hashed_{secrets.token_hex(16)}",
                        "profile_id": profile_id,
                    },
                )

        if "auth_sessions" in tables:
            columns = {
                column["name"] for column in inspector.get_columns("auth_sessions")
            }
            if "token_hash" not in columns:
                connection.execute(
                    text(
                        "ALTER TABLE auth_sessions ADD COLUMN token_hash VARCHAR(64)"
                    )
                )
            rows = connection.execute(
                text(
                    "SELECT id, token FROM auth_sessions "
                    "WHERE token IS NOT NULL AND token_hash IS NULL"
                )
            ).all()
            for session_id, raw in rows:
                connection.execute(
                    text(
                        "UPDATE auth_sessions SET token_hash = :hash, "
                        "token = :placeholder WHERE id = :session_id"
                    ),
                    {
                        "hash": _hash_token(raw),
                        "placeholder": f"hashed_{secrets.token_hex(16)}",
                        "session_id": session_id,
                    },
                )

    with engine.begin() as connection:
        if "profile" in tables:
            connection.execute(
                text(
                    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_profile_token_hash" '
                    "ON profile (ingest_token_hash)"
                )
            )
        if "auth_sessions" in tables:
            connection.execute(
                text(
                    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_auth_token_hash" '
                    "ON auth_sessions (token_hash)"
                )
            )


def _quarantine_legacy_data() -> None:
    """Move the old mixed shared-workspace rows out of every real account.

    The pre-isolation app had one workspace, so its rows cannot be attributed
    to a specific person. Assigning them to any real account would expose one
    person's history to another. They are moved to user_id = -1, which no login
    can match, and left in place for the database owner to export or delete.
    """
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if not tables:
        return
    data_tables = [
        "daily_stats",
        "app_usage",
        "hourly_stats",
        "goals",
        "day_plans",
        "focus_sessions",
        "app_sessions",
        "browser_usage",
        "browser_sessions",
    ]
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE IF NOT EXISTS schema_meta ("
                "key VARCHAR(80) PRIMARY KEY, value VARCHAR(200))"
            )
        )
        done = connection.execute(
            text(
                "SELECT value FROM schema_meta "
                "WHERE key = 'legacy_quarantine_v1'"
            )
        ).scalar()
        if done:
            return

        legacy_owner = None
        if "profile" in tables:
            legacy_owner = connection.execute(
                text("SELECT user_id FROM profile ORDER BY id ASC LIMIT 1")
            ).scalar()
        if legacy_owner is None and "daily_stats" in tables:
            legacy_owner = connection.execute(
                text(
                    "SELECT user_id FROM daily_stats "
                    "WHERE user_id IS NOT NULL GROUP BY user_id "
                    "ORDER BY COUNT(*) DESC LIMIT 1"
                )
            ).scalar()
        if legacy_owner is None and "browser_usage" in tables:
            legacy_owner = connection.execute(
                text(
                    "SELECT user_id FROM browser_usage "
                    "WHERE user_id IS NOT NULL GROUP BY user_id "
                    "ORDER BY COUNT(*) DESC LIMIT 1"
                )
            ).scalar()

        if legacy_owner is not None and legacy_owner > 0:
            for table in data_tables:
                if table in tables:
                    connection.execute(
                        text(
                            f"UPDATE {table} SET user_id = -1 "
                            "WHERE user_id = :legacy_owner"
                        ),
                        {"legacy_owner": legacy_owner},
                    )
            if "profile" in tables:
                quarantine_profile = connection.execute(
                    text("SELECT id FROM profile WHERE user_id = -1 LIMIT 1")
                ).scalar()
                if quarantine_profile is None:
                    connection.execute(
                        text(
                            "UPDATE profile SET user_id = -1 "
                            "WHERE user_id = :legacy_owner"
                        ),
                        {"legacy_owner": legacy_owner},
                    )
                else:
                    connection.execute(
                        text(
                            "DELETE FROM profile WHERE user_id = :legacy_owner"
                        ),
                        {"legacy_owner": legacy_owner},
                    )

        connection.execute(
            text(
                "INSERT INTO schema_meta (key, value) "
                "VALUES ('legacy_quarantine_v1', '1')"
            )
        )


def _migrate_legacy_device_tokens() -> None:
    """Move the old one-token-per-account value into the devices table.

    Before per-device tokens, each account had a single ingest token stored on
    its profile. Those hashes are copied into ``devices`` (unbound, so the next
    client to use one binds it) and then removed from ``profile`` so credentials
    live in exactly one place.
    """
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "profile" not in tables or "devices" not in tables:
        return
    profile_columns = {column["name"] for column in inspector.get_columns("profile")}
    if "ingest_token_hash" not in profile_columns:
        return

    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE IF NOT EXISTS schema_meta ("
                "key VARCHAR(80) PRIMARY KEY, value VARCHAR(200))"
            )
        )
        done = connection.execute(
            text(
                "SELECT value FROM schema_meta "
                "WHERE key = 'device_tokens_v1'"
            )
        ).scalar()
        if done:
            return

        rows = connection.execute(
            text(
                "SELECT id, user_id, ingest_token_hash, ingest_token_hint "
                "FROM profile "
                "WHERE ingest_token_hash IS NOT NULL AND user_id > 0"
            )
        ).all()
        for profile_id, user_id, token_hash, hint in rows:
            exists = connection.execute(
                text("SELECT id FROM devices WHERE token_hash = :hash"),
                {"hash": token_hash},
            ).scalar()
            if exists is None:
                connection.execute(
                    text(
                        "INSERT INTO devices (user_id, name, token_hash, "
                        "token_hint, created_at, revoked, revoked_reason) "
                        "VALUES (:user_id, :name, :hash, :hint, :created, "
                        ":revoked, :reason)"
                    ),
                    {
                        "user_id": user_id,
                        "name": "Existing device",
                        "hash": token_hash,
                        "hint": hint or "",
                        "created": datetime.utcnow().strftime(
                            "%Y-%m-%d %H:%M:%S"
                        ),
                        "revoked": False,
                        "reason": "",
                    },
                )
            connection.execute(
                text(
                    "UPDATE profile SET ingest_token_hash = NULL, "
                    "ingest_token_hint = '' WHERE id = :profile_id"
                ),
                {"profile_id": profile_id},
            )

        connection.execute(
            text(
                "INSERT INTO schema_meta (key, value) "
                "VALUES ('device_tokens_v1', '1')"
            )
        )


@asynccontextmanager
def _run_once(key: str, migration) -> None:
    """Run a forward-only startup migration once per database.

    Each of these inspects the schema over the wire. Against a remote
    database the repeated inspection cost ~80 seconds before the server
    could accept a single request (57 s of it in user isolation alone),
    so the completed key is recorded in ``schema_meta`` and every later
    boot skips straight past it. Bump the key whenever the migration
    body changes so existing databases pick the change up again.
    """
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE IF NOT EXISTS schema_meta ("
                "key VARCHAR(80) PRIMARY KEY, value VARCHAR(200))"
            )
        )
        done = connection.execute(
            text("SELECT value FROM schema_meta WHERE key = :key"),
            {"key": key},
        ).scalar()
        if done:
            return
    migration()
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO schema_meta (key, value) "
                "VALUES (:key, 'done') "
                "ON CONFLICT (key) DO NOTHING"
            ),
            {"key": key},
        )


def _clear_default_intention() -> None:
    """Erase the historical placeholder intention from existing day plans.

    Day plans used to be created with a pre-written sentence that the
    dashboard displayed as if the person had written it. New plans start
    empty (the textarea has its own placeholder); this clears the old
    text from rows that still carry it.
    """
    with engine.begin() as connection:
        connection.execute(
            text(
                "UPDATE day_plans SET intention = '' "
                "WHERE intention = :phantom"
            ),
            {"phantom": "Protect the morning. Ship one hard thing."},
        )


async def lifespan(_: FastAPI):
    logger.info(
        "starting %s v%s (env=%s)",
        settings.APP_NAME,
        settings.APP_VERSION,
        settings.ENV,
    )
    Base.metadata.create_all(bind=engine)
    _run_once("profile_columns_v1", _ensure_profile_columns)
    _run_once("user_isolation_v1", _ensure_user_isolation)
    _run_once("token_hashing_v1", _ensure_token_hashing)
    _run_once("clear_default_intention_v1", _clear_default_intention)
    # Migrate device tokens while the legacy profile still has a real user_id;
    # quarantine moves that profile to -1 and would hide the token from the
    # migration, silently breaking existing phones and extensions.
    _migrate_legacy_device_tokens()
    _quarantine_legacy_data()
    with SessionLocal() as db:
        recompute_daily_stats(db)
    yield
    logger.info("%s stopped", settings.APP_NAME)


app = FastAPI(
    title="Liveit API",
    description="Private time, focus and screen-time backend with Google sign-in.",
    version=settings.APP_VERSION,
    lifespan=lifespan,
    docs_url=None if settings.is_prod else "/docs",
    redoc_url=None if settings.is_prod else "/redoc",
    openapi_url=None if settings.is_prod else "/openapi.json",
)

register_exception_handlers(app)


@app.middleware("http")
async def require_session(request: Request, call_next):
    if request.method == "OPTIONS":
        return await call_next(request)

    path = request.url.path
    public = (
        path.startswith(PUBLIC_API_PREFIXES)
        or (request.method == "GET" and path in PUBLIC_DEVICE_READS)
        or (request.method == "PUT" and path in PUBLIC_DEVICE_WRITES)
    )
    user_id: int | None = None
    if path.startswith("/api") and not public:
        token = request.cookies.get(COOKIE)
        if token:
            user_id = cached_session_user(token)
            if user_id is None:
                with SessionLocal() as db:
                    user = session_user(db, token)
                if user is None:
                    forget_session(token)
                else:
                    user_id = user.id
                    remember_session(token, user.id)
        if user_id is None:
            return JSONResponse(
                status_code=401,
                content={"detail": "Not authenticated"},
            )

    scope_token = set_user_scope(user_id) if user_id is not None else None
    try:
        return await call_next(request)
    finally:
        if scope_token is not None:
            reset_user_scope(scope_token)


# Read-only JSON responses are cached briefly per session. The database is
# remote (Neon), so a single page makes several roundtrips; this makes tab
# switches and reloads instant while writes clear the cache immediately.
_READ_CACHE_TTL = 30.0
_READ_CACHE_MAX = 128
_read_cache: dict[str, tuple[float, bytes, str]] = {}


@app.middleware("http")
async def cache_api_reads(request: Request, call_next):
    path = request.url.path
    if request.method != "GET":
        if path.startswith("/api/"):
            _read_cache.clear()
        return await call_next(request)

    if (
        not path.startswith("/api/")
        or (path.startswith("/api/auth/") and path != "/api/auth/me")
        or path.startswith("/api/ingest")
        or path in {"/api/health", "/api/ready"}
    ):
        return await call_next(request)

    token = request.cookies.get(COOKIE)
    if not token:
        return await call_next(request)

    key = f"{token}:{path}?{request.url.query}"
    hit = _read_cache.get(key)
    if hit and hit[0] > time.monotonic():
        return Response(content=hit[1], media_type=hit[2])

    response = await call_next(request)
    if response.status_code == 200:
        body = b"".join([chunk async for chunk in response.body_iterator])
        media_type = response.media_type or "application/json"
        if len(_read_cache) >= _READ_CACHE_MAX:
            _read_cache.clear()
        _read_cache[key] = (
            time.monotonic() + _READ_CACHE_TTL,
            body,
            media_type,
        )
        return Response(content=body, media_type=media_type, status_code=200)
    return response


_UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


@app.middleware("http")
async def csrf_guard(request: Request, call_next):
    """Block cross-site browser writes that carry a session cookie.

    Device clients use a bearer token instead of the cookie and are exempt.
    SameSite=Lax remains a second layer of protection.
    """
    if request.method in _UNSAFE_METHODS and request.url.path.startswith("/api/"):
        has_device_token = bool(
            request.headers.get("x-liveit-token")
            or request.headers.get("authorization", "")
            .lower()
            .startswith("bearer ")
        )
        if request.cookies.get(COOKIE) and not has_device_token:
            origin = request.headers.get("origin", "")
            referer = request.headers.get("referer", "")
            site = request.headers.get("sec-fetch-site", "")
            allowed = set(settings.CORS_ORIGINS)
            if site == "cross-site":
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Cross-site request blocked"},
                )
            if origin:
                if origin not in allowed:
                    return JSONResponse(
                        status_code=403,
                        content={"detail": "Origin not allowed"},
                    )
            elif referer:
                parsed = urlparse(referer)
                referer_origin = f"{parsed.scheme}://{parsed.netloc}"
                if referer_origin not in allowed:
                    return JSONResponse(
                        status_code=403,
                        content={"detail": "Referrer not allowed"},
                    )
    return await call_next(request)


@app.middleware("http")
async def cache_html(request: Request, call_next):
    """Never let a browser hold an old app shell.

    The hashed JS/CSS assets are immutable, but index.html must be revalidated
    so a refresh after a deploy picks up the new bundle instead of an old tab's
    cached HTML.
    """
    response = await call_next(request)
    if response.headers.get("content-type", "").startswith("text/html"):
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        response.headers["Pragma"] = "no-cache"
    elif request.url.path.startswith("/api/"):
        # A shared browser must never replay one account's API response for
        # another account after a sign-out/sign-in.
        response.headers["Cache-Control"] = "no-store"
    return response


configure_middleware(app)

# Added last so CORS is the outermost middleware.
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.CORS_ORIGINS),
    allow_credentials=settings.CORS_ALLOW_CREDENTIALS,
    allow_methods=list(settings.CORS_ALLOW_METHODS),
    allow_headers=list(settings.CORS_ALLOW_HEADERS),
    expose_headers=[
        "X-Request-ID",
        "X-Process-Time-Ms",
        "X-RateLimit-Limit",
        "X-RateLimit-Remaining",
        "X-RateLimit-Reset",
    ],
)

app.include_router(auth.router)
app.include_router(day.router)
app.include_router(export.router)
app.include_router(activity.router)
app.include_router(analytics.router)
app.include_router(apps.router)
app.include_router(browser.router)
app.include_router(focus.router)
app.include_router(devices.router)
app.include_router(goals.router)
app.include_router(ingest.router)
app.include_router(insights.router)
app.include_router(patterns.router)
app.include_router(profile.router)
app.include_router(report.router)
app.include_router(setup.router)


@app.get("/api/health")
def health() -> dict:
    return health_payload()


@app.get("/api/ready")
def ready(db=Depends(get_db)):
    ok, payload = readiness_payload(db)
    return JSONResponse(status_code=200 if ok else 503, content=payload)


@app.get("/ready", include_in_schema=False)
def ready_alias(db=Depends(get_db)):
    ok, payload = readiness_payload(db)
    return JSONResponse(status_code=200 if ok else 503, content=payload)


def _find_frontend_dist() -> Path | None:
    """Locate the built frontend (vite build output) if present.

    Single-service mode: FastAPI serves the UI so no separate frontend
    server is needed in production / FastAPI Cloud. The cloud build uses
    backend/dist (copied from frontend/dist before deploying).
    """
    import os

    candidates = []
    env_dir = os.getenv("FRONTEND_DIST", "").strip()
    if env_dir:
        candidates.append(Path(env_dir))
    here = Path(__file__).resolve()
    candidates.extend(
        [
            here.parent.parent / "dist",  # backend/dist (FastAPI Cloud)
            here.parent.parent.parent / "frontend" / "dist",  # repo layout
            Path.cwd() / "backend" / "dist",
            Path.cwd() / "frontend" / "dist",
        ]
    )
    for candidate in candidates:
        try:
            if candidate.is_dir() and (candidate / "index.html").is_file():
                return candidate
        except OSError:
            continue
    return None


FRONTEND_DIST = _find_frontend_dist()


@app.api_route(
    "/api/{path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    include_in_schema=False,
)
def api_not_found(path: str) -> JSONResponse:
    """Keep unknown API paths as JSON so the SPA fallback cannot swallow them."""
    return JSONResponse(status_code=404, content={"detail": "Not found"})


if FRONTEND_DIST is not None:
    # Deep links such as /app/activity and /privacy are handled by the React
    # router. Without an explicit fallback the static frontend returns 404 on
    # refresh, which also makes stale browser tabs harder to replace.
    app.frontend("/", directory=FRONTEND_DIST, fallback="index.html")
else:

    @app.get("/", include_in_schema=False)
    def root() -> dict:
        return {
            "app": "Liveit API",
            "docs": "/docs",
            "health": "/api/health",
            "ready": "/api/ready",
        }
