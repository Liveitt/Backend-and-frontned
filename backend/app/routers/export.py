from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..scope import ensure_profile
from ..timeutil import client_today, utcnow
from ..models import (
    AppSession,
    AppUsage,
    BrowserSession,
    BrowserUsage,
    DailyStat,
    DayPlan,
    FocusSession,
    Goal,
    HourlyStat,
    Profile,
)

router = APIRouter(prefix="/api", tags=["export"])


def _iso(value: date | datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _iso_utc(value: datetime | None) -> str | None:
    """Serialise a naive-UTC column with an explicit offset.

    ``created_at`` is written with ``utcnow()`` (no tzinfo); emitted bare, a
    dashboard importing the backup parses it as local wall time and shifts it
    by the viewer's offset. Distinct from session timestamps, which are client
    local wall clock by contract and must stay naive.
    """
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


@router.get("/export")
def export_data(
    days: int = Query(365, ge=1, le=3650),
    db: Session = Depends(get_db),
) -> dict:
    """A private JSON export of the workspace's tracked history."""
    today = client_today()
    start = today - timedelta(days=days - 1)
    start_dt = datetime.combine(start, datetime.min.time())
    end_dt = datetime.combine(today + timedelta(days=1), datetime.min.time())

    profile = ensure_profile(db)
    stats = db.scalars(
        select(DailyStat).where(DailyStat.day >= start, DailyStat.day <= today)
    ).all()
    usage = db.scalars(
        select(AppUsage).where(AppUsage.day >= start, AppUsage.day <= today)
    ).all()
    sessions = db.scalars(
        select(AppSession).where(AppSession.day >= start, AppSession.day <= today)
    ).all()
    hourly = db.scalars(
        select(HourlyStat).where(HourlyStat.day >= start, HourlyStat.day <= today)
    ).all()
    browser_usage = db.scalars(
        select(BrowserUsage).where(
            BrowserUsage.day >= start, BrowserUsage.day <= today
        )
    ).all()
    browser_sessions = db.scalars(
        select(BrowserSession).where(
            BrowserSession.day >= start, BrowserSession.day <= today
        )
    ).all()
    focus_sessions = db.scalars(
        select(FocusSession).where(
            FocusSession.started_at >= start_dt,
            FocusSession.started_at < end_dt,
        )
    ).all()
    goals = db.scalars(
        select(Goal).where(Goal.day >= start, Goal.day <= today)
    ).all()
    plans = db.scalars(
        select(DayPlan).where(DayPlan.day >= start, DayPlan.day <= today)
    ).all()

    return {
        "app": "liveit",
        "exported_at": utcnow().isoformat() + "Z",
        "range": {
            "days": days,
            "start": start.isoformat(),
            "end": today.isoformat(),
        },
        "profile": {
            "name": profile.name,
            "handle": profile.handle,
            "daily_focus_goal": profile.daily_focus_goal,
            "screen_budget": profile.screen_budget,
            "late_night_start": profile.late_night_start,
            "late_night_end": profile.late_night_end,
            "week_start": profile.week_start,
            "track_apps": profile.track_apps,
            "track_opens": profile.track_opens,
            "track_touches": profile.track_touches,
            "track_reels": profile.track_reels,
            "sync_interval_minutes": profile.sync_interval_minutes,
            "focus_allowed_packages": profile.focus_allowed_packages,
            "focus_allowed_domains": profile.focus_allowed_domains,
        }
        if profile
        else None,
        "daily_stats": [
            {
                "day": row.day.isoformat(),
                "focus_minutes": row.focus_minutes,
                "screen_minutes": row.screen_minutes,
                "focus_app_minutes": row.focus_app_minutes,
                "raw_screen_minutes": row.raw_screen_minutes,
                "distractions": row.distractions,
                "reels": row.reels,
                "touches": row.touches,
                "opens": row.opens,
                "score": row.score,
            }
            for row in stats
        ],
        "app_usage": [
            {
                "day": row.day.isoformat(),
                "package": row.package,
                "app_name": row.app_name,
                "category": row.category,
                "minutes": row.minutes,
                "opens": row.opens,
                "touches": row.touches,
                "reels": row.reels,
            }
            for row in usage
        ],
        "app_sessions": [
            {
                "day": row.day.isoformat(),
                "package": row.package,
                "app_name": row.app_name,
                "start": row.start.isoformat(),
                "end": row.end.isoformat(),
                "minutes": row.minutes,
            }
            for row in sessions
        ],
        "hourly_stats": [
            {
                "day": row.day.isoformat(),
                "hour": row.hour,
                "focus_minutes": row.focus_minutes,
                "screen_minutes": row.screen_minutes,
            }
            for row in hourly
        ],
        "browser_usage": [
            {
                "day": row.day.isoformat(),
                "browser": row.browser,
                "device": row.device,
                "domain": row.domain,
                "label": row.label,
                "category": row.category,
                "minutes": row.minutes,
                "seconds": row.seconds,
                "opens": row.opens,
            }
            for row in browser_usage
        ],
        "browser_sessions": [
            {
                "day": row.day.isoformat(),
                "browser": row.browser,
                "device": row.device,
                "domain": row.domain,
                "label": row.label,
                "start": row.start.isoformat(),
                "end": row.end.isoformat(),
                "minutes": row.minutes,
                "seconds": row.seconds,
            }
            for row in browser_sessions
        ],
        "focus_sessions": [
            {
                "label": row.label,
                "minutes": row.minutes,
                "started_at": row.started_at.isoformat(),
            }
            for row in focus_sessions
        ],
        "goals": [
            {
                "day": row.day.isoformat(),
                "title": row.title,
                "category": row.category,
                "done": row.done,
                "position": row.position,
                "created_at": _iso_utc(row.created_at),
            }
            for row in goals
        ],
        "day_plans": [
            {"day": row.day.isoformat(), "intention": row.intention}
            for row in plans
        ],
    }
