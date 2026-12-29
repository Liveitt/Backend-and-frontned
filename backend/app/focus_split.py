import json
from collections import defaultdict
from datetime import date, datetime, time, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import AppSession, AppUsage, DailyStat, FocusSession, HourlyStat, Profile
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


def hour_slices(start: datetime, end: datetime) -> list[tuple[date, int, int]]:
    """Split [start, end) into whole clock-hour buckets without dropping time.

    Slicing each hour with ``floor(seconds / 60)`` loses a minute whenever a
    session crosses an hour boundary on a non-zero second offset (e.g.
    10:59:30-11:01:30 gives 0 + 1 instead of 2). Floored slices plus the
    leftover minute on the final slice preserve the exact whole-minute total.
    """
    total_seconds = (end - start).total_seconds()
    if total_seconds <= 0:
        return []
    total_minutes = int(total_seconds // 60)
    slices: list[list] = []
    cursor = start
    while cursor < end:
        boundary = (
            cursor.replace(minute=0, second=0, microsecond=0)
            + timedelta(hours=1)
        )
        slice_end = min(end, boundary)
        slices.append(
            [cursor.date(), cursor.hour, int((slice_end - cursor).total_seconds() // 60)]
        )
        cursor = slice_end
    remainder = total_minutes - sum(item[2] for item in slices)
    if remainder and slices:
        slices[-1][2] += remainder
    return [(d, h, m) for d, h, m in slices if m > 0]


def focus_session_hourly(
    started_at: datetime,
    minutes: int,
    first_day: date | None = None,
    last_day: date | None = None,
) -> dict[tuple[date, int], int]:
    """Split a manual focus session into per-day/hour whole minutes.

    Slices are computed over the *whole* session before filtering so a block
    that crosses midnight on a non-zero second offset does not lose its
    leftover minute once per day — the sum always equals the session's
    ``minutes``. Boundary days can be filtered with ``first_day``/``last_day``
    inclusive.
    """
    end = started_at + timedelta(minutes=int(minutes or 0))
    result: dict[tuple[date, int], int] = defaultdict(int)
    for slice_day, hour, value in hour_slices(started_at, end):
        if first_day is not None and slice_day < first_day:
            continue
        if last_day is not None and slice_day > last_day:
            continue
        result[(slice_day, hour)] += value
    return dict(result)


def focus_session_daily(started_at: datetime, minutes: int) -> dict[date, int]:
    """Whole minutes per calendar day for a manual focus session.

    Uses the same whole-session slicing as ``focus_session_hourly`` so the
    daily and hourly totals always reconcile, including across midnight.
    """
    end = started_at + timedelta(minutes=int(minutes or 0))
    result: dict[date, int] = defaultdict(int)
    for slice_day, _hour, value in hour_slices(started_at, end):
        result[slice_day] += value
    return dict(result)


def is_focus_app(package: str, category: str, allowed: set[str]) -> bool:
    if allowed:
        return package in allowed
    return category in PRODUCTIVE_CATEGORIES


def manual_focus_minutes(
    db: Session, day: date, user_id: int | None = None
) -> int:
    day_start = datetime.combine(day, time.min)
    day_end = day_start + timedelta(days=1)
    # SQLite/Postgres cannot portably add a dynamic interval in SQL, so pull
    # sessions that started on this day or could overlap it from the previous
    # day and sum this day's share in Python.
    statement = select(FocusSession.started_at, FocusSession.minutes).where(
        FocusSession.started_at >= day_start - timedelta(days=1),
        FocusSession.started_at < day_end,
    )
    if user_id is not None:
        statement = statement.where(FocusSession.user_id == user_id)
    total = 0
    for started_at, minutes in db.execute(statement).all():
        total += focus_session_daily(started_at, int(minutes or 0)).get(day, 0)
    return max(0, total)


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
    # Three queries for the whole history instead of 2N+1: this runs on
    # every boot and on every allowlist edit, so per-day queries made a
    # year of data cost ~730 sequential round trips on a remote database.
    apps_by_day: dict[date, list[AppUsage]] = defaultdict(list)
    for app in db.scalars(
        select(AppUsage).where(AppUsage.user_id == profile.user_id)
    ).all():
        apps_by_day[app.day].append(app)
    manual_by_day: dict[date, int] = defaultdict(int)
    for started_at, minutes in db.execute(
        select(FocusSession.started_at, FocusSession.minutes).where(
            FocusSession.user_id == profile.user_id
        )
    ).all():
        for session_day, value in focus_session_daily(
            started_at, int(minutes or 0)
        ).items():
            manual_by_day[session_day] += value

    stat_days = {stat.day for stat in stats}
    for stat in stats:
        apps = apps_by_day.get(stat.day)
        manual = manual_by_day.get(stat.day, 0)
        if not apps:
            # No per-app detail to reclassify; preserve stored screen totals
            # but still apply manual focus overlap (including cross-midnight).
            stat.raw_screen_minutes = stat.raw_screen_minutes or (
                (stat.screen_minutes or 0) + (stat.focus_app_minutes or 0)
            )
            stored_focus_app = min(1440, stat.focus_app_minutes or 0)
            stat.focus_app_minutes = stored_focus_app
            stat.focus_minutes = min(1440, stored_focus_app + manual)
            stat.score = focus_score(
                stat.focus_minutes,
                stat.screen_minutes,
                stat.distractions,
            )
            continue
        focus_app = min(
            1440,
            sum(
                app.minutes
                for app in apps
                if is_focus_app(app.package, app.category, allowed)
            ),
        )
        raw = stat.raw_screen_minutes or (
            (stat.screen_minutes or 0) + (stat.focus_app_minutes or 0)
        )
        if not raw:
            raw = sum(app.minutes for app in apps)
        raw = min(1440, max(raw, focus_app))

        stat.raw_screen_minutes = raw
        stat.focus_app_minutes = focus_app
        stat.screen_minutes = max(0, raw - focus_app)
        stat.focus_minutes = min(1440, focus_app + manual)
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

    # Manual focus overlapping into a day with no DailyStat row still needs a
    # row so reports and streaks see those minutes.
    for day, minutes in manual_by_day.items():
        if day in stat_days or minutes <= 0:
            continue
        total = min(1440, minutes)
        db.add(
            DailyStat(
                user_id=profile.user_id,
                day=day,
                focus_minutes=total,
                focus_app_minutes=0,
                screen_minutes=0,
                raw_screen_minutes=0,
                distractions=0,
                reels=0,
                touches=0,
                opens=0,
                score=focus_score(total, 0, 0),
            )
        )

    # Hourly focus follows the allowlist too: the phone writes its own
    # narrower classification into HourlyStat on every sync, so without
    # this the 24-hour chart disagreed with the daily numbers after any
    # allowlist or category change.
    hourly_rows = db.scalars(
        select(HourlyStat).where(HourlyStat.user_id == profile.user_id)
    ).all()
    if hourly_rows:
        # Categories can change between days, so classify each session with
        # the AppUsage row from the day the session was recorded on.
        category_by_day = {
            day: {app.package: app.category for app in apps}
            for day, apps in apps_by_day.items()
        }
        focus_by_key: dict[tuple[date, int], int] = defaultdict(int)
        # Only a day with its own AppSession rows (session.day == slice_day)
        # should reclassify all 24 hours; a day that only received a
        # cross-midnight spillover from the previous day must keep its own
        # phone-derived HourlyStat focus for untouched hours.
        days_with_own_sessions: set[date] = set()
        spill_hours: set[tuple[date, int]] = set()
        for session_day, package, start, end in db.execute(
            select(
                AppSession.day,
                AppSession.package,
                AppSession.start,
                AppSession.end,
            ).where(AppSession.user_id == profile.user_id)
        ).all():
            category = category_by_day.get(session_day, {}).get(
                package, "Other"
            )
            focus_session = is_focus_app(package, category, allowed)
            for slice_day, hour, value in hour_slices(start, end):
                if slice_day == session_day:
                    days_with_own_sessions.add(slice_day)
                elif focus_session:
                    # Only a focus spill may override another day's phone-derived
                    # hourly focus; a non-focus spill must leave it untouched.
                    spill_hours.add((slice_day, hour))
                if focus_session:
                    focus_by_key[(slice_day, hour)] += value
        for row in hourly_rows:
            # Days without own sessions keep the phone's own split on
            # untouched hours; only spilled hours are adjusted from sessions.
            if row.day in days_with_own_sessions:
                row.focus_minutes = min(
                    60, focus_by_key.get((row.day, row.hour), 0)
                )
            elif (row.day, row.hour) in spill_hours:
                # Preserve the phone-derived focus already in this hour while
                # overlaying the cross-midnight focus spill.
                row.focus_minutes = min(
                    60,
                    max(
                        row.focus_minutes or 0,
                        focus_by_key.get((row.day, row.hour), 0),
                    ),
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
