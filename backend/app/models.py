from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base


class DailyStat(Base):
    __tablename__ = "daily_stats"

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, unique=True, index=True)
    focus_minutes: Mapped[int] = mapped_column(Integer, default=0)
    screen_minutes: Mapped[int] = mapped_column(Integer, default=0)
    focus_app_minutes: Mapped[int] = mapped_column(Integer, default=0)
    raw_screen_minutes: Mapped[int] = mapped_column(Integer, default=0)
    distractions: Mapped[int] = mapped_column(Integer, default=0)
    reels: Mapped[int] = mapped_column(Integer, default=0)
    touches: Mapped[int] = mapped_column(Integer, default=0)
    opens: Mapped[int] = mapped_column(Integer, default=0)
    score: Mapped[int] = mapped_column(Integer, default=0)


class AppUsage(Base):
    __tablename__ = "app_usage"
    __table_args__ = (UniqueConstraint("day", "package", name="uq_app_day"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    package: Mapped[str] = mapped_column(String(180))
    app_name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(60), default="Other")
    minutes: Mapped[int] = mapped_column(Integer, default=0)
    opens: Mapped[int] = mapped_column(Integer, default=0)
    touches: Mapped[int] = mapped_column(Integer, default=0)
    reels: Mapped[int] = mapped_column(Integer, default=0)


class HourlyStat(Base):
    __tablename__ = "hourly_stats"
    __table_args__ = (UniqueConstraint("day", "hour", name="uq_hour_day"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    hour: Mapped[int] = mapped_column(Integer)
    focus_minutes: Mapped[int] = mapped_column(Integer, default=0)
    screen_minutes: Mapped[int] = mapped_column(Integer, default=0)


class Goal(Base):
    __tablename__ = "goals"

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    title: Mapped[str] = mapped_column(String(240))
    category: Mapped[str] = mapped_column(String(40), default="Work")
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class DayPlan(Base):
    __tablename__ = "day_plans"

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, unique=True, index=True)
    intention: Mapped[str] = mapped_column(Text, default="")


class FocusSession(Base):
    __tablename__ = "focus_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    label: Mapped[str] = mapped_column(String(120), default="Deep work")
    minutes: Mapped[int] = mapped_column(Integer, default=25)
    started_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class Profile(Base):
    __tablename__ = "profile"

    id: Mapped[int] = mapped_column(primary_key=True)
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


class AppSession(Base):
    """One foreground session of an app: opened at `start`, closed at `end`."""

    __tablename__ = "app_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    package: Mapped[str] = mapped_column(String(180), index=True)
    app_name: Mapped[str] = mapped_column(String(120))
    start: Mapped[datetime] = mapped_column(DateTime, index=True)
    end: Mapped[datetime] = mapped_column(DateTime)
    minutes: Mapped[int] = mapped_column(Integer, default=0)


class BrowserUsage(Base):
    """One domain's daily total from the browser extension."""

    __tablename__ = "browser_usage"
    __table_args__ = (
        UniqueConstraint("day", "browser", "domain", name="uq_browser_day_domain"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    browser: Mapped[str] = mapped_column(String(40), default="Chrome")
    domain: Mapped[str] = mapped_column(String(180), index=True)
    label: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(60), default="Browsing")
    minutes: Mapped[int] = mapped_column(Integer, default=0)
    opens: Mapped[int] = mapped_column(Integer, default=0)


class BrowserSession(Base):
    """One active-tab session from the browser extension."""

    __tablename__ = "browser_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    browser: Mapped[str] = mapped_column(String(40), default="Chrome")
    domain: Mapped[str] = mapped_column(String(180), index=True)
    label: Mapped[str] = mapped_column(String(120))
    start: Mapped[datetime] = mapped_column(DateTime, index=True)
    end: Mapped[datetime] = mapped_column(DateTime)
    minutes: Mapped[int] = mapped_column(Integer, default=0)



class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    google_sub: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120), default="")
    picture: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    last_login: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    token: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    user_id: Mapped[int] = mapped_column(Integer, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
