from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect, text

from .database import Base, SessionLocal, engine
from .routers import activity, analytics, apps, community, goals, ingest, profile
from .seed import seed_if_empty, seed_sessions_if_empty


def _ensure_profile_columns() -> None:
    """Tiny forward-only migration for the single-user SQLite database."""
    inspector = inspect(engine)
    if "profile" not in inspector.get_table_names():
        return
    existing = {column["name"] for column in inspector.get_columns("profile")}
    additions = {
        "track_apps": "BOOLEAN DEFAULT 1",
        "track_opens": "BOOLEAN DEFAULT 1",
        "track_touches": "BOOLEAN DEFAULT 1",
        "track_reels": "BOOLEAN DEFAULT 1",
        "overlay_bubble": "BOOLEAN DEFAULT 0",
        "sync_interval_minutes": "INTEGER DEFAULT 15",
    }
    with engine.begin() as connection:
        for name, ddl in additions.items():
            if name not in existing:
                connection.execute(text(f"ALTER TABLE profile ADD COLUMN {name} {ddl}"))


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    _ensure_profile_columns()
    with SessionLocal() as db:
        seed_if_empty(db)
        seed_sessions_if_empty(db)
    yield


app = FastAPI(
    title="Liveit API",
    description="Single-user time, focus and screen-time backend.",
    version="1.3.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(activity.router)
app.include_router(analytics.router)
app.include_router(apps.router)
app.include_router(goals.router)
app.include_router(community.router)
app.include_router(ingest.router)
app.include_router(profile.router)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "app": "liveit", "version": "1.3.0"}


@app.get("/")
def root() -> dict:
    return {
        "app": "Liveit API",
        "docs": "/docs",
        "health": "/api/health",
    }
