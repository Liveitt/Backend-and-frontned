import json
from datetime import date, datetime, time, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import AppUsage, DailyStat, FocusSession, Profile
from .scoring import focus_score

# When no focus apps are chosen, productive categories remain the default.
PRODUCTIVE_CATEGORIES = {
    "Productivity",
    "Work",
    "Learning",
    "Health",
    "Utilities",
}


def allowed_packages(profile: Profile | None) -> list[str]:
    if profile is None:
        return []
    try:
        values = json.loads(profile.focus_allowed_packages or "[]")
    except (TypeError, ValueError):
        return []
    if not isinstance(values, list):
        return []
    return [value for value in values if isinstance(value, str)]


def focus_package_set(profile: Profile | None) -> set[str]:
    return set(allowed_packages(profile))


def is_focus_app(package: str, category: str, allowed: set[str]) -> bool:
    if allowed:
        return package in allowed
    return category in PRODUCTIVE_CATEGORIES


def manual_focus_minutes(
    db: Session, day: date, user_id: int | None = None
) -> int:
    day_start = datetime.combine(day, time.min)
    statement = select(func.coalesce(func.sum(FocusSession.minutes), 0)).where(
        FocusSession.started_at >= day_start,
        FocusSession.started_at < day_start + timedelta(days=1),
    )
    if user_id is not None:
        statement = statement.where(FocusSession.user_id == user_id)
    value = db.scalar(statement)
    return int(value or 0)


def focus_app_minutes_for_day(
    db: Session,
    day: date,
    allowed: set[str],
    user_id: int | None = None,
) -> int:
    statement = select(AppUsage).where(AppUsage.day == day)
    if user_id is not None:
        statement = statement.where(AppUsage.user_id == user_id)
    apps = db.scalars(statement).all()
    return sum(
        app.minutes
        for app in apps
        if is_focus_app(app.package, app.category, allowed)
    )


def _recompute_profile(db: Session, profile: Profile) -> None:
    allowed = focus_package_set(profile)
    stats = db.scalars(
        select(DailyStat).where(DailyStat.user_id == profile.user_id)
    ).all()
    for stat in stats:
        apps = db.scalars(
            select(AppUsage).where(
                AppUsage.user_id == profile.user_id,
                AppUsage.day == stat.day,
            )
        ).all()
        if not apps:
            # No per-app detail to reclassify; preserve the stored totals.
            stat.raw_screen_minutes = stat.raw_screen_minutes or stat.screen_minutes
            continue
        focus_app = sum(
            app.minutes
            for app in apps
            if is_focus_app(app.package, app.category, allowed)
        )
        raw = stat.raw_screen_minutes or stat.screen_minutes
        if not raw:
            raw = sum(app.minutes for app in apps)
        raw = max(raw, focus_app)
        manual = manual_focus_minutes(db, stat.day, profile.user_id)

        stat.raw_screen_minutes = raw
        stat.focus_app_minutes = focus_app
        stat.screen_minutes = max(0, raw - focus_app)
        stat.focus_minutes = focus_app + manual
        stat.distractions = sum(
            app.opens
            for app in apps
            if not is_focus_app(app.package, app.category, allowed)
        )
        stat.score = focus_score(
            stat.focus_minutes,
            stat.screen_minutes,
            stat.distractions,
        )


def recompute_daily_stats(db: Session, user_id: int | None = None) -> None:
    """Keep focus/screen split in sync with each user's focus allowlist.

    `raw_screen_minutes` is the phone's total foreground time. Focus apps are
    subtracted from it and added to focus instead, so the same minute is never
    counted as both focus and other screen time.
    """
    if user_id is None:
        profiles = db.scalars(select(Profile)).all()
    else:
        profile = db.scalar(select(Profile).where(Profile.user_id == user_id))
        profiles = [profile] if profile is not None else []
    for profile in profiles:
        _recompute_profile(db, profile)
    db.commit()
