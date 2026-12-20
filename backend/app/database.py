import contextvars
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable, TypeVar

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

DATABASE_URL = (os.getenv("DATABASE_URL") or "").strip() or "sqlite:///./data/liveit.db"

# SQLAlchemy 2.1 prefers psycopg 3 for a bare postgresql:// URL. Pin the
# classic psycopg2 driver so the Neon URL can be pasted unchanged.
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = "postgresql+psycopg2://" + DATABASE_URL[len("postgres://"):]
elif DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = "postgresql+psycopg2://" + DATABASE_URL[len("postgresql://"):]

if DATABASE_URL.startswith("sqlite"):
    path = (
        DATABASE_URL.replace("sqlite:///", "", 1)
        .replace("sqlite://", "", 1)
        .split("?", 1)[0]
    )
    is_memory = not path or path == ":memory:"
    if not is_memory:
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False, "timeout": 15},
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _configure_sqlite(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA busy_timeout=15000")
            if not is_memory:
                cursor.execute("PRAGMA journal_mode=WAL")
                cursor.execute("PRAGMA synchronous=NORMAL")
        finally:
            cursor.close()
else:
    engine = create_engine(DATABASE_URL, pool_pre_ping=True, future=True)

SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


T = TypeVar("T")


def gather(*readers: Callable[[Session], T]) -> list[T]:
    """Run independent reads concurrently, each on its own pooled session.

    The production database is remote, so a page that needs four queries would
    otherwise pay four roundtrips in series. Keeping each read on its own
    session is required because SQLAlchemy sessions are not thread-safe.
    """

    if not readers:
        return []

    def run(reader: Callable[[Session], T]) -> T:
        with SessionLocal() as session:
            return reader(session)

    # ThreadPoolExecutor does not copy context variables. Each reader must run
    # inside a copy of the request context so the per-user ORM filter follows
    # the request into the worker thread.
    #
    # The pool is capped so a reader-heavy endpoint (insights passes nine)
    # cannot open more sessions than the SQLAlchemy pool has connections —
    # otherwise two concurrent requests could exhaust it and time out.
    with ThreadPoolExecutor(max_workers=min(len(readers), 4)) as pool:
        futures = [
            pool.submit(contextvars.copy_context().run, run, reader)
            for reader in readers
        ]
        return [future.result() for future in futures]
