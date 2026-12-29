from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from ..rounding import round_half_up
from ..database import gather
from ..focus_split import (
    focus_package_set,
    focus_session_hourly,
    hour_slices,
    is_focus_app,
    manual_focus_minutes,
)
from ..models import (
    AppSession,
    AppUsage,
    DailyStat,
    FocusSession,
    HourlyStat,
    Profile,
)
from ..scope import current_user_id, ensure_profile

router = APIRouter(prefix="/api", tags=["day"])


def _category_rows(apps: list[dict], total_app_minutes: int) -> list[dict]:
    buckets: dict[str, dict] = {}
    for app in apps:
        category = app["category"] or "Other"
        bucket = buckets.setdefault(
            category,
            {
                "category": category,
                "total_minutes": 0,
                "total_opens": 0,
                "total_reels": 0,
                "apps": [],
            },
        )
        bucket["total_minutes"] += app["minutes"]
        bucket["total_opens"] += app["opens"]
        bucket["total_reels"] += app["reels"]
        bucket["apps"].append(
            {
                "package": app["package"],
                "app_name": app["app_name"],
                "avg_minutes": app["minutes"],
                "focus": app["focus"],
            }
        )

    rows = []
    for bucket in buckets.values():
        rows.append(
            {
                "category": bucket["category"],
                "total_minutes": bucket["total_minutes"],
                "avg_minutes": bucket["total_minutes"],
                "share_pct": round_half_up(
                    bucket["total_minutes"] / max(1, total_app_minutes) * 100
                ),
                "total_opens": bucket["total_opens"],
                "avg_opens": bucket["total_opens"],
                "total_reels": bucket["total_reels"],
                "avg_reels": bucket["total_reels"],
                "apps": sorted(
                    bucket["apps"],
                    key=lambda item: item["avg_minutes"],
                    reverse=True,
                ),
            }
        )
    rows.sort(key=lambda item: item["total_minutes"], reverse=True)
    return rows


@router.get("/day/{day}")
def day_detail(day: date) -> dict:
    if day <= date.min or day >= date.max:
        raise HTTPException(status_code=400, detail="Day is out of range")
    user_id = current_user_id()
    day_start = datetime.combine(day, time.min)
    day_end = day_start + timedelta(days=1)
    previous_day = day - timedelta(days=1)
    manual_rows_stmt = select(FocusSession).where(
        FocusSession.started_at >= day_start - timedelta(days=1),
        FocusSession.started_at < day_end,
    )
    # Every read is independent; run them in parallel instead of making a
    # remote database pay sequential roundtrips for one day detail.
    (
        profile,
        stat,
        apps_rows,
        session_rows,
        spill_rows,
        hour_rows,
        previous_apps,
        manual,
        manual_rows,
    ) = gather(
        lambda session: ensure_profile(session),
        lambda session: session.scalar(
            select(DailyStat).where(DailyStat.day == day)
        ),
        lambda session: session.scalars(
            select(AppUsage)
            .where(AppUsage.day == day)
            .order_by(AppUsage.minutes.desc())
        ).all(),
        lambda session: session.scalars(
            select(AppSession)
            .where(AppSession.day == day)
            .order_by(AppSession.start.desc())
        ).all(),
        # Sessions synced under the previous day can cross midnight into this
        # one; include their after-midnight slices in the hourly chart.
        lambda session: session.scalars(
            select(AppSession).where(
                AppSession.day == previous_day,
                AppSession.end > day_start,
            )
        ).all(),
        lambda session: session.scalars(
            select(HourlyStat)
            .where(HourlyStat.day == day)
            .order_by(HourlyStat.hour)
        ).all(),
        lambda session: session.scalars(
            select(AppUsage).where(AppUsage.day == previous_day)
        ).all(),
        lambda session: manual_focus_minutes(session, day, user_id),
        lambda session: session.scalars(manual_rows_stmt).all(),
    )
    recent_sessions = session_rows[:12]

    allowed = focus_package_set(profile)
    total_app_minutes = sum(app.minutes for app in apps_rows)
    computed_focus = sum(
        app.minutes
        for app in apps_rows
        if is_focus_app(app.package, app.category, allowed)
    )

    raw = stat.raw_screen_minutes if stat else 0
    if not raw:
        raw = (stat.screen_minutes + stat.focus_app_minutes) if stat else 0
    if not raw:
        raw = total_app_minutes

    focus_app = min(1440, stat.focus_app_minutes if stat else computed_focus)
    focus = min(1440, focus_app + manual)
    screen = stat.screen_minutes if stat else max(0, raw - computed_focus)

    apps = [
        {
            "package": app.package,
            "app_name": app.app_name,
            "category": app.category,
            "minutes": app.minutes,
            "opens": app.opens,
            "touches": app.touches,
            "reels": app.reels,
            "share_pct": round_half_up(
                app.minutes / max(1, total_app_minutes) * 100
            ),
            "focus": is_focus_app(app.package, app.category, allowed),
        }
        for app in apps_rows
    ]

    hourly = [
        {
            "hour": row.hour,
            "screen": row.screen_minutes,
            "focus": row.focus_minutes,
        }
        for row in hour_rows
    ]
    by_hour = {row["hour"]: row for row in hourly}
    hourly = [
        by_hour.get(
            hour,
            {"hour": hour, "screen": 0, "focus": 0},
        )
        for hour in range(24)
    ]

    # Spill sessions belong to the previous day's sync, so classify every
    # session with its own day's AppUsage instead of letting today's category
    # overwrite yesterday's for the same package.
    category_by_day = {
        day: {app.package: app.category for app in apps_rows},
        previous_day: {app.package: app.category for app in previous_apps},
    }
    all_sessions = list(session_rows) + list(spill_rows)
    session_hour_focus = [0] * 24
    has_own_sessions = False
    spill_hours: set[int] = set()
    for session in all_sessions:
        category = category_by_day.get(session.day, {}).get(
            session.package, "Other"
        )
        focus_session = is_focus_app(session.package, category, allowed)
        for slice_day, hour, minutes in hour_slices(
            session.start, session.end
        ):
            if slice_day == day:
                if session.day == day:
                    has_own_sessions = True
                elif focus_session:
                    # A non-focus spill must not replace the phone's own hourly
                    # focus for this hour.
                    spill_hours.add(hour)
                if focus_session:
                    session_hour_focus[hour] += minutes
    if has_own_sessions:
        hour_focus = [min(60, value) for value in session_hour_focus]
    else:
        # No app sessions recorded for this day: keep the phone's hourly focus
        # rows on untouched hours, only overlaying any cross-midnight focus
        # spill without discarding a contribution the hour already had.
        hour_focus = []
        for h in range(24):
            phone_focus = next(
                (row.focus_minutes for row in hour_rows if row.hour == h),
                0,
            )
            if h in spill_hours:
                phone_focus = max(phone_focus, min(60, session_hour_focus[h]))
            hour_focus.append(min(60, phone_focus))
    # Manual focus-timer minutes are part of the day's focus total, so they
    # belong in the hourly focus series as well.
    manual_for_day = 0
    for session in manual_rows:
        parts = focus_session_hourly(
            session.started_at, session.minutes, day, day
        )
        if not parts:
            continue
        for (_session_day, hour), minutes in parts.items():
            hour_focus[hour] += minutes
            manual_for_day += minutes
    if has_own_sessions or spill_hours or manual_for_day > 0:
        hourly = [
            {**row, "focus": hour_focus[row["hour"]]} for row in hourly
        ]
    return {
        "date": day.isoformat(),
        "label": day.strftime("%b %d"),
        "weekday": day.strftime("%a"),
        "has_data": bool(
            stat
            or apps_rows
            or session_rows
            or spill_rows
            or manual_for_day > 0
            or any(
                row.screen_minutes > 0 or row.focus_minutes > 0
                for row in hour_rows
            )
        ),
        "summary": {
            "phone_minutes": raw,
            "screen_minutes": screen,
            "focus_minutes": focus,
            "focus_app_minutes": focus_app,
            "manual_focus_minutes": manual,
            "reels": stat.reels if stat else sum(app.reels for app in apps_rows),
            "opens": stat.opens if stat else sum(app.opens for app in apps_rows),
            "touches": stat.touches if stat else sum(app.touches for app in apps_rows),
            "score": stat.score if stat else 0,
        },
        "apps": apps,
        "categories": _category_rows(apps, total_app_minutes),
        "hourly": hourly,
        "sessions": [
            {
                "package": session.package,
                "app_name": session.app_name,
                "start": session.start.isoformat(),
                "end": session.end.isoformat(),
                "minutes": session.minutes,
                "focus": is_focus_app(
                    session.package,
                    next(
                        (
                            app.category
                            for app in apps_rows
                            if app.package == session.package
                        ),
                        "Other",
                    ),
                    allowed,
                ),
            }
            for session in recent_sessions
        ],
    }
