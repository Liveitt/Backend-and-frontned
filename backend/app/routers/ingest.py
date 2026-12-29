from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.validation import NoNulModel

from ..database import get_db
from ..focus_split import (
    focus_package_set,
    hour_slices,
    is_focus_app,
    manual_focus_minutes,
)
from ..models import AppSession, AppUsage, DailyStat, HourlyStat, Profile
from ..scope import ensure_profile, require_device_user
from ..scoring import focus_score
from ..timeutil import client_today, local_naive

router = APIRouter(prefix="/api", tags=["ingest"])

# No real tracking session spans more than this. Longer spans are dropped
# rather than stored and sliced hour by hour in every later report.
MAX_SESSION_SPAN = timedelta(days=2)

PRIVATE_HINTS = (
    "camera",
    "recorder",
    "voicerecord",
    "dialer",
    "phone",
    "contacts",
    "settings",
    "systemui",
    "keyguard",
    "permissioncontroller",
    "credential",
)


def _is_private(package: str) -> bool:
    name = package.lower()
    return name == "android" or any(hint in name for hint in PRIVATE_HINTS)


def _derived_hourly_focus(
    sessions: list[SessionPayload],
    allowed: set[str],
    category_by_package: dict[str, str],
) -> dict[tuple[date, int], int] | None:
    """Focus minutes per clock hour, sliced from the day's real sessions.

    The phone classifies focus with a narrower rule than the server (two
    hardcoded categories, no allowlist), so its hourly `focus_minutes`
    disagrees with every daily focus stat the moment the allowlist or a
    category like Learning/Health is involved. Returns ``None`` when a
    session's category is unknown, so the caller can keep the phone's
    own split instead of guessing.
    """
    hourly: dict[tuple[date, int], int] = defaultdict(int)
    for session in sessions:
        category = category_by_package.get(session.package)
        if category is None and not allowed:
            return None
        if not is_focus_app(session.package, category or "Other", allowed):
            continue
        for slice_day, hour, minutes in hour_slices(session.start, session.end):
            hourly[(slice_day, hour)] += minutes
    return hourly


class AppPayload(NoNulModel):
    package: str = Field(min_length=1, max_length=180)
    # Display names can be longer than the storage width; truncate on write
    # instead of rejecting the whole day's sync.
    app_name: str = Field(min_length=1, max_length=253)
    category: str = Field(default="Other", max_length=60)
    minutes: int = Field(default=0, ge=0, le=1440)
    opens: int = Field(default=0, ge=0, le=1_000_000)
    touches: int = Field(default=0, ge=0, le=1_000_000)
    reels: int = Field(default=0, ge=0, le=1_000_000)


class HourlyPayload(NoNulModel):
    hour: int = Field(ge=0, le=23)
    focus_minutes: int = Field(default=0, ge=0, le=1440)
    screen_minutes: int = Field(default=0, ge=0, le=1440)


class SessionPayload(NoNulModel):
    package: str = Field(min_length=1, max_length=180)
    app_name: str = Field(default="App", max_length=253)
    start: datetime
    end: datetime
    minutes: int = Field(default=1, ge=1, le=1440)

    @field_validator("start", "end")
    @classmethod
    def _local_time(cls, value: datetime) -> datetime:
        return local_naive(value)


class UsagePayload(NoNulModel):
    day: date | None = None
    screen_minutes: int | None = Field(default=None, ge=0, le=1440)
    focus_minutes: int | None = Field(default=None, ge=0, le=1440)
    apps: list[AppPayload] = Field(default_factory=list, max_length=600)
    hourly: list[HourlyPayload] | None = Field(default=None, max_length=24)
    sessions: list[SessionPayload] | None = Field(default=None, max_length=2000)


@router.post("/ingest/usage")
def ingest_usage(
    payload: UsagePayload,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    user = require_device_user(request, db)
    user_id = user.id
    day = payload.day or client_today()
    if abs((day - client_today()).days) > 2:
        raise HTTPException(
            status_code=400,
            detail="Day is outside the allowed sync window",
        )
    # A payload can contain the same package twice; the unique constraint would
    # turn that into a 500. Keep one row per package (the last one wins).
    by_package: dict[str, AppPayload] = {}
    for app in payload.apps:
        if not _is_private(app.package):
            by_package[app.package] = app
    safe_apps = list(by_package.values())
    profile = ensure_profile(db)
    allowed = focus_package_set(profile)
    # Kept once and used by both the session insert and the hourly focus
    # derivation below: same filters, one definition of a valid session. The
    # day bucket guard mirrors the browser ingest: a session must belong to the
    # synced day (±1 for a midnight crossing), so a malformed client cannot
    # stamp a 1999/2030 session under today and corrupt the hour charts while
    # still returning 200.
    day_start = datetime.combine(day, time.min)
    day_end = day_start + timedelta(days=1)
    valid_sessions = [
        session
        for session in payload.sessions or []
        if session.end > session.start
        and not _is_private(session.package)
        and session.end - session.start <= MAX_SESSION_SPAN
        and abs((session.start.date() - day).days) <= 1
        and abs((session.end.date() - day).days) <= 1
        # The interval must actually overlap the requested day; a session
        # wholly on the adjacent day is not part of this day's bucket.
        and session.start < day_end
        and session.end > day_start
    ]
    focus_apps = [
        app
        for app in safe_apps
        if is_focus_app(app.package, app.category, allowed)
    ]
    focus_app_minutes = min(1440, sum(app.minutes for app in focus_apps))
    raw_screen = payload.screen_minutes
    if raw_screen is None:
        raw_screen = sum(app.minutes for app in safe_apps)
    # A single clock day cannot exceed 1440 minutes. Cap the derived totals so
    # a buggy or malicious client (600 apps × 1440) cannot poison every later
    # daily average, share percentage and score — per-field caps alone do not
    # bound the sums.
    raw_screen = min(1440, max(raw_screen, focus_app_minutes))
    screen = max(0, raw_screen - focus_app_minutes)
    manual = manual_focus_minutes(db, day, user_id)
    focus = min(1440, focus_app_minutes + manual)

    # Snapshot previous sessions (and the categories that classified them)
    # before replacing them so a cross-midnight spillover into the following
    # day can be adjusted by the delta instead of overwriting that day's own
    # recorded focus — including when the new payload removes all sessions.
    sessions_mode = payload.sessions is not None
    old_session_rows = (
        db.scalars(
            select(AppSession).where(
                AppSession.day == day, AppSession.user_id == user_id
            )
        ).all()
        if sessions_mode
        else []
    )
    old_category_by_package = (
        {
            row.package: row.category
            for row in db.scalars(
                select(AppUsage).where(
                    AppUsage.day == day, AppUsage.user_id == user_id
                )
            ).all()
        }
        if sessions_mode
        else {}
    )

    # The phone reports the full day's app list, so replace rather than merge.
    db.execute(delete(AppUsage).where(AppUsage.day == day, AppUsage.user_id == user_id))
    db.flush()

    for app in safe_apps:
        db.add(
            AppUsage(
                user_id=user_id,
                day=day,
                package=app.package,
                app_name=app.app_name[:120],
                category=app.category,
                minutes=app.minutes,
                opens=app.opens,
                touches=app.touches,
                reels=app.reels,
            )
        )

    stat = db.scalar(
        select(DailyStat).where(
            DailyStat.day == day,
            DailyStat.user_id == user_id,
        )
    )
    if stat is None:
        stat = DailyStat(user_id=user_id, day=day)
        db.add(stat)
    stat.focus_minutes = focus
    stat.focus_app_minutes = focus_app_minutes
    stat.screen_minutes = screen
    stat.raw_screen_minutes = raw_screen
    stat.reels = sum(app.reels for app in safe_apps)
    stat.touches = sum(app.touches for app in safe_apps)
    stat.opens = sum(app.opens for app in safe_apps)
    stat.distractions = sum(
        app.opens
        for app in safe_apps
        if not is_focus_app(app.package, app.category, allowed)
    )
    stat.score = focus_score(stat.focus_minutes, stat.screen_minutes, stat.distractions)

    category_by_package = {app.package: app.category for app in safe_apps}
    # Re-derive hourly focus from the day's sessions with this account's
    # allowlist whenever the categories are known; the phone's own split stays
    # only as a fallback. An explicitly empty session list still means "no
    # session-derived focus", which removes any old cross-midnight spillover.
    derived = (
        _derived_hourly_focus(valid_sessions, allowed, category_by_package)
        if valid_sessions
        else None
    )
    if derived is not None:
        derived = {key: min(60, value) for key, value in derived.items()}

    def _spillover(session_rows, categories, source_day=day):
        spill: dict[tuple[date, int], int] = defaultdict(int)
        for row in session_rows:
            category = categories.get(row.package, "Other")
            if not is_focus_app(row.package, category, allowed):
                continue
            for slice_day, hour, minutes in hour_slices(row.start, row.end):
                if (
                    slice_day != source_day
                    and abs((slice_day - source_day).days) <= 1
                ):
                    spill[(slice_day, hour)] += minutes
        return {key: min(60, value) for key, value in spill.items()}

    old_spill = (
        _spillover(old_session_rows, old_category_by_package)
        if sessions_mode
        else {}
    )
    new_spill = (
        _spillover(valid_sessions, category_by_package)
        if sessions_mode and valid_sessions
        else {}
    )

    hourly_count = 0
    if payload.hourly is not None:
        # Replace the day's hour buckets with the phone's event-derived view.
        db.execute(
            delete(HourlyStat).where(
                HourlyStat.day == day,
                HourlyStat.user_id == user_id,
            )
        )
        db.flush()
        # One bucket per hour: duplicate hours would break the unique index.
        buckets = {bucket.hour: bucket for bucket in payload.hourly}
        hourly_count = len(buckets)
        for hour in sorted(buckets):
            bucket = buckets[hour]
            focus_minutes = (
                derived.get((day, hour), 0)
                if derived is not None
                else bucket.focus_minutes
            )
            db.add(
                HourlyStat(
                    user_id=user_id,
                    day=day,
                    hour=hour,
                    focus_minutes=focus_minutes,
                    screen_minutes=bucket.screen_minutes,
                )
            )
        # SessionLocal disables autoflush; flush today's newly inserted hourly
        # rows so the cross-midnight spillover query below updates them in
        # place instead of inserting duplicate (user, day, hour) rows.
        db.flush()

        # Replacing today's hourly rows must not erase the cross-midnight
        # spillover from yesterday's stored sessions. Those minutes were
        # added to this day's clock hours when yesterday synced, and are not
        # part of today's own payload.
        previous_day = day - timedelta(days=1)
        previous_sessions = db.scalars(
            select(AppSession).where(
                AppSession.day == previous_day,
                AppSession.user_id == user_id,
            )
        ).all()
        if previous_sessions:
            previous_categories = {
                row.package: row.category
                for row in db.scalars(
                    select(AppUsage).where(
                        AppUsage.day == previous_day,
                        AppUsage.user_id == user_id,
                    )
                ).all()
            }
            spill_in = {
                key: value
                for key, value in _spillover(
                    previous_sessions, previous_categories, previous_day
                ).items()
                if key[0] == day
            }
            for (_spill_day, hour), minutes in spill_in.items():
                existing = db.scalar(
                    select(HourlyStat).where(
                        HourlyStat.day == day,
                        HourlyStat.hour == hour,
                        HourlyStat.user_id == user_id,
                    )
                )
                if existing is None:
                    db.add(
                        HourlyStat(
                            user_id=user_id,
                            day=day,
                            hour=hour,
                            focus_minutes=min(60, minutes),
                            screen_minutes=0,
                        )
                    )
                else:
                    existing.focus_minutes = min(
                        60, (existing.focus_minutes or 0) + minutes
                    )

    # A session crossing midnight contributes focus to the following day's
    # clock hours too; apply only the delta against the previous spillover so
    # that day's own synced focus is preserved. This runs whenever sessions
    # were submitted, not only when an hourly array accompanied them, so a
    # session-only sync cannot leave a stale spillover behind.
    if sessions_mode:
        spill_keys = set(new_spill) | set(old_spill)
        for other_day, other_hour in spill_keys:
            if other_day == day:
                continue
            delta = new_spill.get((other_day, other_hour), 0) - old_spill.get(
                (other_day, other_hour), 0
            )
            if delta == 0:
                continue
            existing = db.scalar(
                select(HourlyStat).where(
                    HourlyStat.day == other_day,
                    HourlyStat.hour == other_hour,
                    HourlyStat.user_id == user_id,
                )
            )
            if existing is None:
                if delta > 0:
                    db.add(
                        HourlyStat(
                            user_id=user_id,
                            day=other_day,
                            hour=other_hour,
                            focus_minutes=min(60, delta),
                            screen_minutes=0,
                        )
                    )
            else:
                existing.focus_minutes = min(
                    60, max(0, (existing.focus_minutes or 0) + delta)
                )

    if payload.sessions is not None:
        # Real open/close sessions replace any previous sessions for the day.
        db.execute(
            delete(AppSession).where(
                AppSession.day == day,
                AppSession.user_id == user_id,
            )
        )
        db.flush()
        for session in valid_sessions:
            # A bad client must not be able to store a multi-year session and
            # make every later report slice it hour by hour.
            db.add(
                AppSession(
                    user_id=user_id,
                    day=day,
                    package=session.package,
                    app_name=session.app_name[:120],
                    start=session.start,
                    end=session.end,
                    minutes=session.minutes,
                )
            )

    try:
        db.commit()
    except IntegrityError:
        # See the browser ingest: overlapping syncs for the same (user, day)
        # can collide on the per-day unique indexes after their deletes. Roll
        # back and ask for a retry rather than 500; the retry converges.
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Concurrent sync for the same day; retry",
        )
    return {
        "ok": True,
        "day": day.isoformat(),
        "apps": len(safe_apps),
        "focus_minutes": focus,
        "focus_app_minutes": focus_app_minutes,
        "screen_minutes": screen,
        "phone_minutes": raw_screen,
        "hourly_buckets": hourly_count,
        "sessions": len(valid_sessions),
        "score": stat.score,
    }
