import time
from contextlib import asynccontextmanager
from pathlib import Path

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

configure_logging()
logger = get_logger("main")

PUBLIC_API_PREFIXES = ("/api/auth", "/api/health", "/api/ready", "/api/ingest")
# The phone reads these without a browser session: it is the local tracker.
PUBLIC_DEVICE_READS = {"/api/profile", "/api/focus/lock"}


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


@asynccontextmanager
async def lifespan(_: FastAPI):
    logger.info(
        "starting %s v%s (env=%s)",
        settings.APP_NAME,
        settings.APP_VERSION,
        settings.ENV,
    )
    Base.metadata.create_all(bind=engine)
    _ensure_profile_columns()
    with SessionLocal() as db:
        recompute_daily_stats(db)
    yield
    logger.info("%s stopped", settings.APP_NAME)


app = FastAPI(
    title="Liveit API",
    description="Single-workspace time, focus and screen-time backend with Google sign-in.",
    version=settings.APP_VERSION,
    lifespan=lifespan,
)

register_exception_handlers(app)


_session_valid: dict[str, float] = {}


@app.middleware("http")
async def require_session(request: Request, call_next):
    if request.method == "OPTIONS":
        return await call_next(request)

    path = request.url.path
    public = path.startswith(PUBLIC_API_PREFIXES) or (
        request.method == "GET" and path in PUBLIC_DEVICE_READS
    )
    if path.startswith("/api") and not public:
        token = request.cookies.get(COOKIE)
        if token:
            now = time.monotonic()
            expiry = _session_valid.get(token)
            if expiry is not None and expiry > now:
                user = True
            else:
                with SessionLocal() as db:
                    user = session_user(db, token)
                if user is None:
                    _session_valid.pop(token, None)
                else:
                    _session_valid[token] = now + 60
        else:
            user = None
        if user is None:
            return JSONResponse(
                status_code=401,
                content={"detail": "Not authenticated"},
            )
    return await call_next(request)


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
            _session_valid.clear()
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
