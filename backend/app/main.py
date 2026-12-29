import hashlib
import secrets
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlparse

from fastapi import Depends, FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import (
    HTMLResponse,
    JSONResponse,
    PlainTextResponse,
    RedirectResponse,
)
from sqlalchemy import DateTime, MetaData, UniqueConstraint, bindparam, inspect, text

from . import seo
from .core import (
    configure_logging,
    configure_middleware,
    get_logger,
    health_payload,
    readiness_payload,
    register_exception_handlers,
    settings,
)
from .core.ids import new_public_id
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
    feedback,
    focus,
    goals,
    ingest,
    insights,
    metrics,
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
from .timeutil import reset_client_today, set_client_today, utcnow

configure_logging()
logger = get_logger("main")

PUBLIC_API_PREFIXES = (
    "/api/auth",
    "/api/health",
    "/api/ready",
    "/api/ingest",
)
# The browser extension needs the current lock state without a page session.
# Profile reads require a browser session now that the Android client is gone.
PUBLIC_DEVICE_READS = {"/api/focus/lock"}
# Device tokens may stop a focus lock (the extension popup's emergency exit)
# but may not start one; starting requires a signed-in browser session.
PUBLIC_DEVICE_WRITES = {"/api/focus/lock"}

# Every table that gained a user_id column in the isolation migration.
DATA_TABLES = (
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
)

# Tables whose rows are addressed by clients. Their integer primary key stays
# internal; the API speaks UUIDv7 instead.
PUBLIC_ID_TABLES = ("users", "goals", "devices", "focus_sessions")


def _ensure_public_ids() -> None:
    """Add and backfill the non-enumerable public id column.

    This is intentionally not a one-shot ``_run_once``: legacy migrations and
    raw-SQL inserts can add rows after the first startup, and every row that
    can reach the API must have a public id. Running every startup is cheap
    because only rows with a NULL/empty value are touched.
    """
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    with engine.begin() as connection:
        for table in PUBLIC_ID_TABLES:
            if table not in tables:
                continue
            columns = {column["name"] for column in inspector.get_columns(table)}
            if "public_id" not in columns:
                connection.execute(
                    text(f"ALTER TABLE {table} ADD COLUMN public_id VARCHAR(36)")
                )
            missing = connection.execute(
                text(
                    f"SELECT id FROM {table} "
                    "WHERE public_id IS NULL OR public_id = ''"
                )
            ).scalars().all()
            for row_id in missing:
                connection.execute(
                    text(
                        f"UPDATE {table} SET public_id = :public_id "
                        "WHERE id = :row_id"
                    ),
                    {"public_id": new_public_id(), "row_id": row_id},
                )
            connection.execute(
                text(
                    f"CREATE UNIQUE INDEX IF NOT EXISTS ix_{table}_public_id "
                    f"ON {table} (public_id)"
                )
            )


def _ensure_profile_columns() -> None:
    """Tiny forward-only migration for the single-user SQLite database."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    # DDL must be dialect-correct: PostgreSQL rejects SQLite's DATETIME and a
    # bare "BOOLEAN DEFAULT 1", and a failed ALTER here blocks every startup.
    postgres = engine.dialect.name == "postgresql"
    true = "TRUE" if postgres else "1"
    false = "FALSE" if postgres else "0"
    timestamp = "TIMESTAMP" if postgres else "DATETIME"
    additions = {
        "profile": {
            "track_apps": f"BOOLEAN DEFAULT {true}",
            "track_opens": f"BOOLEAN DEFAULT {true}",
            "track_touches": f"BOOLEAN DEFAULT {true}",
            "track_reels": f"BOOLEAN DEFAULT {true}",
            "overlay_bubble": f"BOOLEAN DEFAULT {false}",
            "sync_interval_minutes": "INTEGER DEFAULT 15",
            "focus_allowed_packages": "TEXT DEFAULT '[]'",
            "focus_allowed_domains": "TEXT DEFAULT '[]'",
            "focus_lock_until": timestamp,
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

    Legacy rows (``user_id IS NULL``) come from the old shared workspace and
    cannot be attributed to a person, so they are claimed directly into the
    quarantine account (``user_id = -1``), which no login can match — the
    behaviour the README documents ("quarantines the old mixed rows").
    Claiming them for "the most recently active account" first, as this
    migration used to, meant the follow-up quarantine step moved that
    account's own legitimate rows too whenever this key ran on a database
    that already had per-account writes, hiding real history behind -1.

    Rows that already carry a real ``user_id`` are never touched, so every
    account keeps its history. Every account starts empty and gets its own
    profile and device token the first time it signs in.
    """
    data_tables = DATA_TABLES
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

        # Legacy rows go straight to the quarantine account: they came from
        # the old shared workspace and cannot be attributed to a person.
        # Rows with a real user_id (per-account writes that already exist)
        # are deliberately left untouched.
        for table in data_tables:
            if table in tables and table != "profile":
                connection.execute(
                    text(f"UPDATE {table} SET user_id = -1 WHERE user_id IS NULL")
                )

        if "profile" in tables:
            # The old app used a single profile row (id=1). Quarantine the
            # first unassigned row and leave any stray extra rows
            # unassigned so the unique user_id index can be created.
            has_quarantine_profile = connection.execute(
                text("SELECT id FROM profile WHERE user_id = -1 LIMIT 1")
            ).scalar()
            if has_quarantine_profile is None:
                legacy_profile = connection.execute(
                    text(
                        "SELECT id FROM profile WHERE user_id IS NULL "
                        "ORDER BY id LIMIT 1"
                    )
                ).scalar()
                if legacy_profile is not None:
                    connection.execute(
                        text(
                            "UPDATE profile SET user_id = -1 "
                            "WHERE id = :profile_id AND user_id IS NULL"
                        ),
                        {"profile_id": legacy_profile},
                    )

        # The legacy ingest-token upgrade only applies when real accounts
        # exist to own the devices; keep it gated exactly as before.
        has_users = False
        if "users" in tables:
            has_users = (
                connection.execute(text("SELECT id FROM users LIMIT 1")).scalar()
                is not None
            )
        if has_users and "profile" in tables:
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
                    if (
                        name
                        and "user_id" not in columns
                        and "public_id" not in columns
                    ):
                        connection.execute(
                            text(
                                f'ALTER TABLE {table} '
                                f'DROP CONSTRAINT IF EXISTS "{name}"'
                            )
                        )
                for index in inspector.get_indexes(table):
                    columns = set(index.get("column_names") or [])
                    name = index.get("name")
                    if (
                        name
                        and index.get("unique")
                        and "user_id" not in columns
                        and "public_id" not in columns
                    ):
                        connection.execute(
                            text(f'DROP INDEX IF EXISTS "{name}"')
                        )

    unique_indexes = {
        "daily_stats": ("uq_daily_user_day", ["user_id", "day"]),
        "app_usage": ("uq_app_user_day", ["user_id", "day", "package"]),
        "hourly_stats": ("uq_hour_user_day", ["user_id", "day", "hour"]),
        "day_plans": ("uq_plan_user_day", ["user_id", "day"]),
        "browser_usage": (
            "uq_browser_user_day_device_domain",
            ["user_id", "day", "browser", "device", "domain"],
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


def _model_unique_column_sets(table) -> set[frozenset[str]]:
    """Every uniqueness rule the current model declares for a table."""
    sets: set[frozenset[str]] = set()
    for constraint in table.constraints:
        if isinstance(constraint, UniqueConstraint):
            sets.add(frozenset(column.name for column in constraint.columns))
    for index in table.indexes:
        if index.unique:
            sets.add(frozenset(column.name for column in index.columns))
    return sets


def _missing_column_literal(column) -> str:
    """SQL literal for a required column the legacy table never had."""
    default = getattr(column, "default", None)
    arg = getattr(default, "arg", None)
    if arg is not None and not callable(arg):
        if isinstance(arg, bool):
            return "1" if arg else "0"
        if isinstance(arg, (int, float)):
            return str(arg)
        return "'" + str(arg).replace("'", "''") + "'"
    try:
        python_type = column.type.python_type
    except NotImplementedError:
        return "NULL"
    from datetime import date as _date
    from datetime import datetime as _datetime

    if python_type in {bool, int, float}:
        return "0"
    if python_type is str:
        return "''"
    if python_type is _datetime:
        return "CURRENT_TIMESTAMP"
    if python_type is _date:
        return "CURRENT_DATE"
    try:
        from decimal import Decimal

        if python_type is Decimal:
            return "0"
    except ImportError:
        pass
    return "NULL"


def _rebuild_sqlite_table(connection, name: str) -> None:
    """Recreate one SQLite table from the current model.

    SQLite has no ALTER TABLE ... DROP CONSTRAINT, so the only way to remove
    a legacy single-user UNIQUE constraint is to rebuild the table. The new
    table is created under a temporary name so the old table's internal
    indexes cannot collide with the rebuilt ones.
    """
    table = Base.metadata.tables[name]
    legacy = f"{name}__legacy"
    temp = f"{name}__new"
    # SQLite index names are database-wide; drop the old explicit indexes so
    # the model's indexes can take their names back.
    for row in connection.exec_driver_sql(
        f'PRAGMA index_list("{name}")'
    ).fetchall():
        index_name, origin = row[1], row[3]
        if origin == "c":
            connection.exec_driver_sql(f'DROP INDEX "{index_name}"')
    connection.exec_driver_sql(f'ALTER TABLE "{name}" RENAME TO "{legacy}"')
    new_table = table.to_metadata(MetaData(), name=temp)
    new_table.create(bind=connection)
    old_columns = {
        column["name"] for column in inspect(connection).get_columns(legacy)
    }
    insert_columns: list[str] = []
    select_expressions: list[str] = []
    for column in new_table.columns:
        if column.name in old_columns:
            insert_columns.append(f'"{column.name}"')
            select_expressions.append(f'"{column.name}"')
        elif not column.nullable:
            # A required column added since the legacy schema needs a value.
            insert_columns.append(f'"{column.name}"')
            select_expressions.append(_missing_column_literal(column))
    columns = ", ".join(insert_columns)
    expressions = ", ".join(select_expressions)
    connection.exec_driver_sql(
        f'INSERT INTO "{temp}" ({columns}) SELECT {expressions} FROM "{legacy}"'
    )
    connection.exec_driver_sql(f'DROP TABLE "{legacy}"')
    connection.exec_driver_sql(f'ALTER TABLE "{temp}" RENAME TO "{name}"')


def _ensure_browser_seconds() -> None:
    """Add the exact-seconds column for the browser day rows."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "browser_usage" not in tables:
        return
    columns = {column["name"] for column in inspector.get_columns("browser_usage")}
    if "seconds" not in columns:
        with engine.begin() as connection:
            connection.execute(
                text("ALTER TABLE browser_usage ADD COLUMN seconds INTEGER")
            )


def _ensure_browser_session_seconds() -> None:
    """Add the exact-seconds column for the browser session rows.

    Sessions used to carry only whole minutes with a one-minute floor, so
    every sub-minute fragment inflated the duration histogram and the
    per-site averages. Nullable column: old rows fall back to minutes.
    """
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "browser_sessions" not in tables:
        return
    columns = {
        column["name"] for column in inspector.get_columns("browser_sessions")
    }
    if "seconds" not in columns:
        with engine.begin() as connection:
            connection.execute(
                text("ALTER TABLE browser_sessions ADD COLUMN seconds INTEGER")
            )


def _ensure_browser_device() -> None:
    """Bucket browser rows per paired device, not just per browser family.

    Two Chrome installs on one account used to share a (user, day, browser)
    bucket, and the backend replaces buckets on sync, so whichever synced
    last erased the other's day. The device id comes from the authenticated
    X-Liveit-Device header.
    """
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    with engine.begin() as connection:
        for table in ("browser_usage", "browser_sessions"):
            if table not in tables:
                continue
            columns = {column["name"] for column in inspector.get_columns(table)}
            if "device" not in columns:
                connection.execute(
                    text(f"ALTER TABLE {table} ADD COLUMN device VARCHAR(120) DEFAULT ''")
                )
    browser_columns = (
        {column["name"] for column in inspector.get_columns("browser_usage")}
        if "browser_usage" in tables
        else set()
    )
    # On a pre-isolation database user_id is added later by
    # _ensure_user_isolation; an index on it here would abort startup.
    if (
        engine.dialect.name == "postgresql"
        and "user_id" in browser_columns
    ):
        with engine.begin() as connection:
            # A model-created index is backed by a UNIQUE CONSTRAINT and
            # cannot be dropped with DROP INDEX; a migration-created one is a
            # plain index. Clear both forms before rebuilding the rule.
            for name in (
                "uq_browser_user_day_domain",
                "uq_browser_user_day_device_domain",
            ):
                connection.execute(
                    text(
                        f'ALTER TABLE browser_usage '
                        f'DROP CONSTRAINT IF EXISTS "{name}"'
                    )
                )
                connection.execute(text(f'DROP INDEX IF EXISTS "{name}"'))
            connection.execute(
                text(
                    'CREATE UNIQUE INDEX IF NOT EXISTS '
                    '"uq_browser_user_day_device_domain" ON browser_usage '
                    "(user_id, day, browser, device, domain)"
                )
            )


def _ensure_browser_device_index() -> None:
    """Create the per-device browser unique index after isolation has run."""
    if engine.dialect.name != "postgresql":
        return
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "browser_usage" not in tables:
        return
    columns = {column["name"] for column in inspector.get_columns("browser_usage")}
    if "user_id" not in columns:
        return
    with engine.begin() as connection:
        for name in (
            "uq_browser_user_day_domain",
            "uq_browser_user_day_device_domain",
        ):
            connection.execute(
                text(
                    f'ALTER TABLE browser_usage '
                    f'DROP CONSTRAINT IF EXISTS "{name}"'
                )
            )
            connection.execute(text(f'DROP INDEX IF EXISTS "{name}"'))
        connection.execute(
            text(
                'CREATE UNIQUE INDEX IF NOT EXISTS '
                '"uq_browser_user_day_device_domain" ON browser_usage '
                "(user_id, day, browser, device, domain)"
            )
        )


def _rebuild_legacy_sqlite_uniques() -> None:
    """Drop the pre-isolation single-user UNIQUE constraints on SQLite.

    Only PostgreSQL can drop the old constraints directly, so existing local
    SQLite databases keep them and a second account syncing a day the old
    workspace already has would hit IntegrityError. Rebuild affected tables
    once from the current models instead. Uniqueness rules the model still
    declares (for example the unique token columns) are left alone.
    """
    if engine.dialect.name != "sqlite":
        return
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    affected: list[str] = []
    for table_name in DATA_TABLES:
        if table_name not in tables:
            continue
        model_sets = _model_unique_column_sets(Base.metadata.tables[table_name])
        legacy = False
        for index in inspector.get_indexes(table_name):
            columns = set(index.get("column_names") or [])
            if (
                index.get("unique")
                and "user_id" not in columns
                and frozenset(columns) not in model_sets
            ):
                legacy = True
                break
        if not legacy:
            for constraint in inspector.get_unique_constraints(table_name):
                columns = set(constraint.get("column_names") or [])
                if "user_id" not in columns and frozenset(columns) not in model_sets:
                    legacy = True
                    break
        if legacy:
            affected.append(table_name)
    if not affected:
        return
    with engine.begin() as connection:
        # SQLite rewrites foreign-key references when a table is renamed;
        # keep them pointed at the names we restore after the rebuild.
        connection.exec_driver_sql("PRAGMA legacy_alter_table=ON")
        for table_name in affected:
            _rebuild_sqlite_table(connection, table_name)
        connection.exec_driver_sql("PRAGMA legacy_alter_table=OFF")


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
    """Record that the one-time legacy quarantine has been handled.

    The rows themselves are claimed by ``_ensure_user_isolation`` in the
    same startup: every ``user_id IS NULL`` row goes straight into the
    quarantine account (``user_id = -1``), which no login can match, and
    rows that already carry a real ``user_id`` are never touched. This
    step only stamps ``legacy_quarantine_v1`` so later boots skip the
    work — including databases that ran the older claim-then-quarantine
    flow, where the isolation key exists but this marker does not. Those
    keep whatever attribution the old flow already applied; guessing
    again here would erase a real account's history.
    """
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if not tables:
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
                "WHERE key = 'legacy_quarantine_v1'"
            )
        ).scalar()
        if done:
            return

        connection.execute(
            text(
                "INSERT INTO schema_meta (key, value) "
                "VALUES ('legacy_quarantine_v1', '1') "
                "ON CONFLICT (key) DO NOTHING"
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
                        "INSERT INTO devices (user_id, public_id, name, "
                        "token_hash, token_hint, created_at, expires_at, "
                        "revoked, revoked_reason) "
                        "VALUES (:user_id, :public_id, :name, :hash, :hint, "
                        ":created, :expires, :revoked, :reason)"
                    ),
                    {
                        "user_id": user_id,
                        "public_id": new_public_id(),
                        "name": "Existing device",
                        "hash": token_hash,
                        "hint": hint or "",
                        "created": utcnow().strftime(
                            "%Y-%m-%d %H:%M:%S"
                        ),
                        # Migrated tokens are unbound until their first use,
                        # so give them the same short claim grace as a freshly
                        # minted token. The first successful use renews them to
                        # the full sliding DEVICE_TOKEN_DAYS window.
                        "expires": (
                            utcnow() + devices.UNBOUND_TOKEN_GRACE
                        ).strftime("%Y-%m-%d %H:%M:%S"),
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
                "VALUES ('device_tokens_v1', '1') "
                "ON CONFLICT (key) DO NOTHING"
            )
        )


def _ensure_device_expiry() -> None:
    """Add the sliding device-token expiry column and backfill it.

    Existing tokens get one full window from now; from then on any normal use
    (last_seen renewal in scope.device_from_token) pushes the expiry out.
    """
    inspector = inspect(engine)
    if "devices" not in set(inspector.get_table_names()):
        return
    columns = {column["name"] for column in inspector.get_columns("devices")}
    postgres = engine.dialect.name == "postgresql"
    with engine.begin() as connection:
        if "expires_at" not in columns:
            connection.execute(
                text(
                    "ALTER TABLE devices ADD COLUMN expires_at "
                    + ("TIMESTAMP" if postgres else "DATETIME")
                )
            )
        connection.execute(
            text(
                "UPDATE devices SET expires_at = :expires "
                "WHERE expires_at IS NULL AND device_id IS NOT NULL"
            ).bindparams(bindparam("expires", type_=DateTime)),
            {
                "expires": utcnow()
                + timedelta(days=settings.DEVICE_TOKEN_DAYS)
            },
        )
        # Unbound rows (fresh mints and migrated legacy tokens) get only
        # the claim grace, not the full inactivity window: a token nobody
        # has used yet must not stay claimable for months — the device it
        # belongs to re-pairs automatically after the first 401.
        connection.execute(
            text(
                "UPDATE devices SET expires_at = :expires "
                "WHERE expires_at IS NULL AND device_id IS NULL"
            ).bindparams(bindparam("expires", type_=DateTime)),
            {"expires": utcnow() + devices.UNBOUND_TOKEN_GRACE},
        )


def _cap_unbound_device_expiry() -> None:
    """Cap already-migrated unbound legacy tokens to the claim grace.

    Older builds inserted migrated legacy tokens with the full inactivity
    window (180 days), so a copied-but-unclaimed hash stayed claimable for
    months. Only shorten rows that exceed the grace; already-bound rows and
    rows already inside the grace keep their expiry.
    """
    inspector = inspect(engine)
    if "devices" not in set(inspector.get_table_names()):
        return
    postgres = engine.dialect.name == "postgresql"
    with engine.begin() as connection:
        columns = {
            column["name"] for column in inspector.get_columns("devices")
        }
        if "expires_at" not in columns:
            connection.execute(
                text(
                    "ALTER TABLE devices ADD COLUMN expires_at "
                    + ("TIMESTAMP" if postgres else "DATETIME")
                )
            )
        connection.execute(
            text(
                "UPDATE devices SET expires_at = :expires "
                "WHERE device_id IS NULL AND expires_at IS NOT NULL "
                "AND expires_at > :expires"
            ).bindparams(bindparam("expires", type_=DateTime)),
            {"expires": utcnow() + devices.UNBOUND_TOKEN_GRACE},
        )


def _run_once(key: str, migration):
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
            return False, None
    result = migration()
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO schema_meta (key, value) "
                "VALUES (:key, 'done') "
                "ON CONFLICT (key) DO NOTHING"
            ),
            {"key": key},
        )
    return True, result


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
    _ensure_public_ids()
    _run_once("profile_columns_v1", _ensure_profile_columns)
    # Device columns must exist before user isolation creates the per-device
    # unique index, or that index cannot be built on a legacy database.
    _run_once("browser_device_v1", _ensure_browser_device)
    _run_once("browser_seconds_v1", _ensure_browser_seconds)
    _run_once("browser_session_seconds_v1", _ensure_browser_session_seconds)
    _run_once("user_isolation_v1", _ensure_user_isolation)
    _run_once("browser_device_index_v2", _ensure_browser_device_index)
    _run_once("token_hashing_v1", _ensure_token_hashing)
    _run_once("device_expiry_v1", _ensure_device_expiry)
    _run_once("clear_default_intention_v1", _clear_default_intention)
    _run_once("sqlite_unique_rebuild_v2", _rebuild_legacy_sqlite_uniques)
    # Migrate device tokens while the legacy profile still has a real user_id;
    # quarantine moves that profile to -1 and would hide the token from the
    # migration, silently breaking existing phones and extensions.
    _migrate_legacy_device_tokens()
    _run_once("unbound_device_expiry_v1", _cap_unbound_device_expiry)
    # The expiry backfill (device_expiry_v1) above ran before this migration
    # existed, and it is a one-shot, so databases that already recorded it kept
    # NULL expires_at on migrated legacy tokens — which the sliding-expiry check
    # in device_from_token treats as "never expires". This keyed re-run of the
    # idempotent backfill stamps those NULL rows once, then is skipped forever.
    _run_once("device_expiry_backfill_v2", _ensure_device_expiry)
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


# Read-only JSON responses are cached briefly per session. The database is
# remote (Neon), so a single page makes several roundtrips; this keeps tab
# switches and reloads instant. The cache lives *inside* the auth middleware
# and is keyed by user id: a revoked or expired session must never be served
# from it, and a login/switch can never read another account's rows.
_READ_CACHE_TTL = 30.0
_READ_CACHE_MAX = 128
_READ_CACHE_MAX_ENTRY_BYTES = 256 * 1024
_READ_CACHE_MAX_TOTAL_BYTES = 16 * 1024 * 1024
_read_cache: dict[str, tuple[float, bytes, str]] = {}
_read_cache_bytes = 0
# Bumped on every authenticated write. A read only stores its result if no
# write landed while it was running; otherwise it would cache pre-write data
# for the TTL.
_read_cache_generation = 0


def _invalidate_read_cache() -> None:
    global _read_cache_generation, _read_cache_bytes
    _read_cache_generation += 1
    _read_cache.clear()
    _read_cache_bytes = 0


@app.middleware("http")
async def require_session(request: Request, call_next):
    global _read_cache_bytes
    if request.method == "OPTIONS":
        return await call_next(request)

    path = request.url.path
    is_write = request.method != "GET" and path.startswith("/api/")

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

    # Only invalidate on authenticated writes so anonymous 401s cannot thrash
    # every user's cached reads. Public-prefix/device writes invalidate below
    # once they succeed (< 400).
    if is_write and user_id is not None:
        _invalidate_read_cache()

    cacheable = (
        user_id is not None
        and request.method == "GET"
        and path.startswith("/api/")
        and not path.startswith("/api/auth/")
        and not path.startswith("/api/ingest")
        and not path.startswith("/api/export")
        and path not in {"/api/health", "/api/ready"}
    )
    # The browser's calendar day changes the response ("today", default day
    # ranges), so a cached copy from before local midnight must not be served
    # after it.
    cache_key = (
        f"{user_id}:{request.headers.get('x-liveit-date', '')}:"
        f"{path}?{request.url.query}"
    )
    if cacheable:
        hit = _read_cache.get(cache_key)
        if hit and hit[0] > time.monotonic():
            return Response(content=hit[1], media_type=hit[2])

    generation = _read_cache_generation
    scope_token = set_user_scope(user_id) if user_id is not None else None
    status_code = 0
    try:
        response = await call_next(request)
        status_code = response.status_code
    finally:
        if scope_token is not None:
            reset_user_scope(scope_token)
        if is_write and (user_id is not None or 0 < status_code < 400):
            _invalidate_read_cache()

    if cacheable and response.status_code == 200:
        body = b"".join([chunk async for chunk in response.body_iterator])
        media_type = response.media_type or "application/json"
        if (
            generation == _read_cache_generation
            and len(body) <= _READ_CACHE_MAX_ENTRY_BYTES
        ):
            previous = _read_cache.get(cache_key)
            prev_len = len(previous[1]) if previous is not None else 0
            if (
                len(_read_cache) >= _READ_CACHE_MAX
                or _read_cache_bytes - prev_len + len(body)
                > _READ_CACHE_MAX_TOTAL_BYTES
            ):
                _read_cache.clear()
                _read_cache_bytes = 0
                prev_len = 0
            _read_cache[cache_key] = (
                time.monotonic() + _READ_CACHE_TTL,
                body,
                media_type,
            )
            _read_cache_bytes += len(body) - prev_len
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
            # The same deployment can answer on more than one hostname (for
            # example a custom domain). A write from that host is same-origin
            # and safe; CORS_ORIGINS only lists the canonical one.
            same_origin = auth.request_origin(request)
            if not (origin and origin in allowed) and (
                site == "cross-site"
                or (site and site not in {"same-origin", "none"})
            ):
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Cross-site request blocked"},
                )
            if origin:
                if origin not in allowed and origin != same_origin:
                    return JSONResponse(
                        status_code=403,
                        content={"detail": "Origin not allowed"},
                    )
            elif referer:
                parsed = urlparse(referer)
                referer_origin = f"{parsed.scheme}://{parsed.netloc}"
                if referer_origin not in allowed and referer_origin != same_origin:
                    return JSONResponse(
                        status_code=403,
                        content={"detail": "Referrer not allowed"},
                    )
    return await call_next(request)


@app.middleware("http")
async def client_clock(request: Request, call_next):
    """Use the browser's calendar day for every date-bucketed response.

    The server runs in UTC. A dashboard in India at 00:30 still looked like
    "yesterday" to the server, so a fresh extension sync stored under the
    user's local day fell outside every report range. The web client sends
    ``X-Liveit-Date`` (YYYY-MM-DD); device clients and older cached pages omit
    it and keep the server date.
    """
    token = set_client_today(request.headers.get("x-liveit-date"))
    try:
        return await call_next(request)
    finally:
        reset_client_today(token)


@app.middleware("http")
async def canonical_host_redirect(request: Request, call_next):
    """Send the www host permanently to the canonical apex."""
    host = request.headers.get("host", "").split(":", 1)[0].strip().lower()
    if host == "www.liveit.site":
        target = f"https://liveit.site{request.url.path}"
        if request.url.query:
            target += f"?{request.url.query}"
        return RedirectResponse(
            target, status_code=301 if request.method in {"GET", "HEAD"} else 308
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
    if request.url.path.startswith(("/app", "/api")):
        # Account-gated SPA routes and API payloads must never appear in a
        # search index, even when a crawler ignores robots.txt.
        response.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"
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
app.include_router(feedback.router)
app.include_router(goals.router)
app.include_router(ingest.router)
app.include_router(insights.router)
app.include_router(metrics.router)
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
            # Prefer the freshest source build: backend/dist is a copied
            # mirror and used to go stale (old Google-Fonts links that the
            # CSP now blocks) after a new `npm run build`.
            here.parent.parent.parent / "frontend" / "dist",  # repo layout
            here.parent.parent / "frontend_dist",  # Dockerfile: /app/frontend_dist
            here.parent.parent / "dist",  # backend/dist (FastAPI Cloud)
            Path.cwd() / "frontend" / "dist",
            Path.cwd() / "backend" / "dist",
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

# Point the pre-renderer at the same build FastAPI serves, then register the
# public HTML routes before the low-priority frontend fallback so they win.
seo.configure(FRONTEND_DIST)


@app.get("/robots.txt", include_in_schema=False)
def robots_txt(request: Request) -> PlainTextResponse:
    return PlainTextResponse(
        seo.robots_txt(request),
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.get("/sitemap.xml", include_in_schema=False)
def sitemap_xml(request: Request) -> Response:
    return Response(
        content=seo.sitemap_xml(request),
        media_type="application/xml",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.get("/.well-known/security.txt", include_in_schema=False)
def security_txt(request: Request) -> PlainTextResponse:
    return PlainTextResponse(
        seo.security_txt(request),
        headers={"Cache-Control": "public, max-age=3600"},
    )


def _seo_view(page: seo.PublicPage):
    def view(request: Request) -> HTMLResponse:
        return HTMLResponse(seo.render(page, request))

    return view


# Every public page gets its own title, description, canonical and JSON-LD,
# plus a <noscript> block for crawlers that do not run JavaScript. `/app/*`
# is intentionally absent: it is account-gated and must not be indexed.
for _page in seo.PUBLIC_PAGES:
    app.add_api_route(
        _page.path,
        _seo_view(_page),
        methods=["GET"],
        include_in_schema=False,
    )


@app.api_route(
    "/api/{path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    include_in_schema=False,
)
def api_not_found(path: str) -> JSONResponse:
    """Keep unknown API paths as JSON so the SPA fallback cannot swallow them."""
    return JSONResponse(status_code=404, content={"detail": "Not found"})


if FRONTEND_DIST is not None:
    # Account-gated routes get the shell with noindex metadata (never the
    # landing page's canonical/index meta), and answer regardless of Accept.
    @app.get("/app", include_in_schema=False)
    @app.get("/app/{path:path}", include_in_schema=False)
    def app_shell(path: str = "") -> HTMLResponse:
        return HTMLResponse(seo.app_shell_html())

    # Deep links such as /privacy are handled by the React router. Without an
    # explicit fallback the static frontend returns 404 on refresh, which also
    # makes stale browser tabs harder to replace.
    app.frontend("/", directory=FRONTEND_DIST, fallback="index.html")
