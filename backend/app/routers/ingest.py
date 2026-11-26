from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import AppUsage, DailyStat, FocusSession, HourlyStat
from ..scoring import focus_score

router = APIRouter(prefix="/api", tags=["ingest"])

PRODUCTIVE_CATEGORIES = {"Productivity", "Work", "Learning", "Health", "Utilities"}


class AppPayload(BaseModel):
    package: str = Field(min_length=1, max_length=180)
    app_name: str = Field(min_length=1, max_length=120)
    category: str = Field(default="Other", max_length=60)
    minutes: int = Field(default=0, ge=0, le=1440)
    opens: int = Field(default=0, ge=0)
    touches: int = Field(default=0, ge=0)
    reels: int = Field(default=0, ge=0)


class HourlyPayload(BaseModel):
    hour: int = Field(ge=0, le=23)
    focus_minutes: int = Field(default=0, ge=0, le=1440)
    screen_minutes: int = Field(default=0, ge=0, le=1440)


class UsagePayload(BaseModel):
    day: date | None = None
    screen_minutes: int | None = Field(default=None, ge=0, le=1440)
    focus_minutes: int | None = Field(default=None, ge=0, le=1440)
    apps: list[AppPayload] = []
    hourly: list[HourlyPayload] | None = None


@router.post("/ingest/usage")
def ingest_usage(payload: UsagePayload, db: Session = Depends(get_db)) -> dict:
    day = payload.day or date.today()
    productive = sum(
        app.minutes for app in payload.apps if app.category in PRODUCTIVE_CATEGORIES
    )
    screen = payload.screen_minutes if payload.screen_minutes is not None else sum(
        app.minutes for app in payload.apps
    )

    # Manual focus sessions made in the web timer survive a phone sync.
    day_start = datetime.combine(day, time.min)
    manual = db.scalar(
        select(func.coalesce(func.sum(FocusSession.minutes), 0)).where(
            FocusSession.started_at >= day_start,
            FocusSession.started_at < day_start + timedelta(days=1),
        )
    ) or 0

    focus = payload.focus_minutes if payload.focus_minutes is not None else productive
    focus = min(focus, screen) if screen else focus
    focus += int(manual)

    # The phone reports the full day's app list, so replace rather than merge.
    db.execute(delete(AppUsage).where(AppUsage.day == day))
    db.flush()

    for app in payload.apps:
        row = db.scalar(
            select(AppUsage).where(AppUsage.day == day, AppUsage.package == app.package)
        )
        if row is None:
            row = AppUsage(day=day, package=app.package, app_name=app.app_name)
            db.add(row)
        row.app_name = app.app_name
        row.category = app.category
        row.minutes = app.minutes
        row.opens = app.opens
        row.touches = app.touches
        row.reels = app.reels

    stat = db.scalar(select(DailyStat).where(DailyStat.day == day))
    if stat is None:
        stat = DailyStat(day=day)
        db.add(stat)
    stat.focus_minutes = focus
    stat.screen_minutes = screen
    stat.reels = sum(app.reels for app in payload.apps)
    stat.touches = sum(app.touches for app in payload.apps)
    stat.opens = sum(app.opens for app in payload.apps)
    stat.distractions = sum(
        app.opens for app in payload.apps if app.category not in PRODUCTIVE_CATEGORIES
    )
    stat.score = focus_score(stat.focus_minutes, stat.screen_minutes, stat.distractions)

    if payload.hourly is not None:
        # Replace the day's hour buckets with the phone's event-derived view.
        db.execute(delete(HourlyStat).where(HourlyStat.day == day))
        db.flush()
        for bucket in payload.hourly:
            db.add(
                HourlyStat(
                    day=day,
                    hour=bucket.hour,
                    focus_minutes=bucket.focus_minutes,
                    screen_minutes=bucket.screen_minutes,
                )
            )

    db.commit()
    return {
        "ok": True,
        "day": day.isoformat(),
        "apps": len(payload.apps),
        "focus_minutes": focus,
        "screen_minutes": screen,
        "hourly_buckets": len(payload.hourly or []),
        "score": stat.score,
    }
