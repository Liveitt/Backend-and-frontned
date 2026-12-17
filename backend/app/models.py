from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .core.ids import new_public_id
from .database import Base
from .timeutil import utcnow


class UserOwned:
    """Mixin for rows that belong to exactly one signed-in account."""

    user_id: Mapped[int] = mapped_column(Integer, index=True)


class DailyStat(UserOwned, Base):
    __tablename__ = "daily_stats"
    __table_args__ = (UniqueConstraint("user_id", "day", name="uq_daily_user_day"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    focus_minutes: Mapped[int] = mapped_column(Integer, default=0)
    screen_minutes: Mapped[int] = mapped_column(Integer, default=0)
    focus_app_minutes: Mapped[int] = mapped_column(Integer, default=0)
    raw_screen_minutes: Mapped[int] = mapped_column(Integer, default=0)
    distractions: Mapped[int] = mapped_column(Integer, default=0)
    reels: Mapped[int] = mapped_column(Integer, default=0)
    touches: Mapped[int] = mapped_column(Integer, default=0)
    opens: Mapped[int] = mapped_column(Integer, default=0)
    score: Mapped[int] = mapped_column(Integer, default=0)


class AppUsage(UserOwned, Base):
    __tablename__ = "app_usage"
    __table_args__ = (
        UniqueConstraint("user_id", "day", "package", name="uq_app_user_day"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    package: Mapped[str] = mapped_column(String(180))
    app_name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(60), default="Other")
    minutes: Mapped[int] = mapped_column(Integer, default=0)
    opens: Mapped[int] = mapped_column(Integer, default=0)
    touches: Mapped[int] = mapped_column(Integer, default=0)
    reels: Mapped[int] = mapped_column(Integer, default=0)


class HourlyStat(UserOwned, Base):
    __tablename__ = "hourly_stats"
    __table_args__ = (
        UniqueConstraint("user_id", "day", "hour", name="uq_hour_user_day"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    hour: Mapped[int] = mapped_column(Integer)
    focus_minutes: Mapped[int] = mapped_column(Integer, default=0)
    screen_minutes: Mapped[int] = mapped_column(Integer, default=0)


class Goal(UserOwned, Base):
    __tablename__ = "goals"

    id: Mapped[int] = mapped_column(primary_key=True)
    public_id: Mapped[str] = mapped_column(
        String(36), unique=True, index=True, default=new_public_id
    )
    day: Mapped[date] = mapped_column(Date, index=True)
    title: Mapped[str] = mapped_column(String(240))
    category: Mapped[str] = mapped_column(String(40), default="Work")
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class DayPlan(UserOwned, Base):
    __tablename__ = "day_plans"
    __table_args__ = (UniqueConstraint("user_id", "day", name="uq_plan_user_day"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    intention: Mapped[str] = mapped_column(Text, default="")


class FocusSession(UserOwned, Base):
    __tablename__ = "focus_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    public_id: Mapped[str] = mapped_column(
        String(36), unique=True, index=True, default=new_public_id
    )
    label: Mapped[str] = mapped_column(String(120), default="Deep work")
    minutes: Mapped[int] = mapped_column(Integer, default=25)
    # Local wall-clock time, matching the day buckets and the phone's
    # session timestamps. UTC here made sessions land on the wrong local day
    # whenever TZ was not UTC.
    started_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)


class Profile(UserOwned, Base):
    __tablename__ = "profile"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(Integer, unique=True, index=True)
    # Legacy plaintext column, cleared by the migration. New tokens are only
    # stored as a SHA-256 hash plus a short hint.
    ingest_token: Mapped[str | None] = mapped_column(
        String(80),
        unique=True,
        index=True,
        nullable=True,
        default=None,
    )
    ingest_token_hash: Mapped[str | None] = mapped_column(
        String(64),
        unique=True,
        index=True,
        nullable=True,
    )
    ingest_token_hint: Mapped[str] = mapped_column(String(40), default="")
    name: Mapped[str] = mapped_column(String(80), default="You")
    handle: Mapped[str] = mapped_column(String(80), default="you")
    daily_focus_goal: Mapped[int] = mapped_column(Integer, default=150)
    screen_budget: Mapped[int] = mapped_column(Integer, default=240)
    late_night_start: Mapped[int] = mapped_column(Integer, default=22)
    late_night_end: Mapped[int] = mapped_column(Integer, default=6)
    week_start: Mapped[int] = mapped_column(Integer, default=0)
    track_apps: Mapped[bool] = mapped_column(Boolean, default=True)
    track_opens: Mapped[bool] = mapped_column(Boolean, default=True)
    track_touches: Mapped[bool] = mapped_column(Boolean, default=True)
    track_reels: Mapped[bool] = mapped_column(Boolean, default=True)
    overlay_bubble: Mapped[bool] = mapped_column(Boolean, default=False)
    sync_interval_minutes: Mapped[int] = mapped_column(Integer, default=15)
    focus_allowed_packages: Mapped[str] = mapped_column(Text, default="[]")
    focus_allowed_domains: Mapped[str] = mapped_column(Text, default="[]")
    focus_lock_until: Mapped[datetime | None] = mapped_column(
        DateTime, nullable=True, default=None
    )
    focus_lock_label: Mapped[str] = mapped_column(String(80), default="")


class Device(UserOwned, Base):
    """A paired phone or browser extension. Tokens are stored as hashes."""

    __tablename__ = "devices"

    id: Mapped[int] = mapped_column(primary_key=True)
    public_id: Mapped[str] = mapped_column(
        String(36), unique=True, index=True, default=new_public_id
    )
    name: Mapped[str] = mapped_column(String(80), default="Device")
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    token_hint: Mapped[str] = mapped_column(String(40), default="")
    device_id: Mapped[str | None] = mapped_column(
        String(120), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_seen: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # Sliding inactivity expiry: renewed whenever the device is used, so an
    # active phone/extension never re-pairs but an abandoned token dies.
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime, nullable=True, index=True
    )
    last_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    revoked_reason: Mapped[str] = mapped_column(String(80), default="")


class AppSession(UserOwned, Base):
    """One foreground session of an app: opened at `start`, closed at `end`."""

    __tablename__ = "app_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    package: Mapped[str] = mapped_column(String(180), index=True)
    app_name: Mapped[str] = mapped_column(String(120))
    start: Mapped[datetime] = mapped_column(DateTime, index=True)
    end: Mapped[datetime] = mapped_column(DateTime)
    minutes: Mapped[int] = mapped_column(Integer, default=0)


class BrowserUsage(UserOwned, Base):
    """One domain's daily total from one paired browser extension."""

    __tablename__ = "browser_usage"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "day",
            "browser",
            "device",
            "domain",
            name="uq_browser_user_day_device_domain",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    browser: Mapped[str] = mapped_column(String(40), default="Chrome")
    # The paired device's random id. Without it, two Chrome installs on one
    # account replaced each other's day bucket on every sync.
    device: Mapped[str] = mapped_column(String(120), default="")
    domain: Mapped[str] = mapped_column(String(180), index=True)
    label: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(60), default="Browsing")
    minutes: Mapped[int] = mapped_column(Integer, default=0)
    # Exact recorded time for the day, so a total does not drift by up to
    # half a minute per site when rounded minutes are summed. Nullable for
    # rows written by older clients; those fall back to minutes * 60.
    seconds: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)
    opens: Mapped[int] = mapped_column(Integer, default=0)


class BrowserSession(UserOwned, Base):
    """One active-tab session from a paired browser extension."""

    __tablename__ = "browser_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    browser: Mapped[str] = mapped_column(String(40), default="Chrome")
    device: Mapped[str] = mapped_column(String(120), default="")
    domain: Mapped[str] = mapped_column(String(180), index=True)
    label: Mapped[str] = mapped_column(String(120))
    start: Mapped[datetime] = mapped_column(DateTime, index=True)
    end: Mapped[datetime] = mapped_column(DateTime)
    minutes: Mapped[int] = mapped_column(Integer, default=0)
    # Exact recorded span, so a 10-second visit is not reported as a whole
    # minute in the duration histogram and averages. Nullable for rows
    # written by older clients; those fall back to minutes.
    seconds: Mapped[int | None] = mapped_column(
        Integer, nullable=True, default=None
    )



class Feedback(Base):
    """One piece of feedback from a signed-in dashboard user.

    Not ``UserOwned``: feedback is admin-facing, not part of a user's
    workspace, so it must never be filtered by the request's user scope.
    """

    __tablename__ = "feedback"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(Integer, index=True, nullable=True)
    email: Mapped[str] = mapped_column(String(200), default="")
    rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    message: Mapped[str] = mapped_column(Text, default="")
    page: Mapped[str] = mapped_column(String(160), default="")
    platform: Mapped[str] = mapped_column(String(120), default="")
    emailed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    public_id: Mapped[str] = mapped_column(
        String(36), unique=True, index=True, default=new_public_id
    )
    google_sub: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120), default="")
    picture: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_login: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Legacy plaintext column, cleared by the migration.
    token: Mapped[str | None] = mapped_column(
        String(120), unique=True, index=True, nullable=True
    )
    token_hash: Mapped[str] = mapped_column(
        String(64), unique=True, index=True
    )
    user_id: Mapped[int] = mapped_column(Integer, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
