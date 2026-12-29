from collections import defaultdict
from datetime import date, datetime, timedelta

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from ..rounding import round_half_up
from ..database import gather
from ..focus_split import focus_package_set, hour_slices, is_focus_app
from ..models import AppSession, AppUsage, Profile
from ..scope import ensure_profile
from ..patterns import build_patterns
from ..timeutil import client_today

router = APIRouter(prefix="/api", tags=["apps"])

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
DURATION_LABELS = ["<1m", "1–5m", "5–15m", "15–30m", "30–60m", "60m+"]


def _session_summary(sessions: list[AppSession]) -> dict:
    if not sessions:
        return {
            "avg_session_minutes": 0,
            "longest_session_minutes": 0,
            "session_count": 0,
            "last_closed": None,
        }
    minutes = [session.minutes for session in sessions]
    return {
        "avg_session_minutes": round_half_up(sum(minutes) / len(minutes)),
        "longest_session_minutes": max(minutes),
        "session_count": len(minutes),
        "last_closed": max(session.end for session in sessions).isoformat(),
    }


def _popular(
    usage: list[AppUsage],
    sessions: dict[str, list[AppSession]],
    today: date,
    window: int,
) -> dict | None:
    cutoff = today - timedelta(days=window - 1)
    totals: dict[str, int] = defaultdict(int)
    meta: dict[str, AppUsage] = {}
    for row in usage:
        if row.day >= cutoff:
            totals[row.package] += row.minutes
            meta.setdefault(row.package, row)
    if not totals:
        return None
    package, minutes = max(totals.items(), key=lambda item: item[1])
    total = sum(totals.values())
    source = meta[package]
    # Average session length must use only the sessions inside this window;
    # the dict was built over the full requested range.
    package_sessions = [
        item for item in sessions.get(package, []) if item.day >= cutoff
    ]
    summary = _session_summary(package_sessions)
    return {
        "package": package,
        "app_name": source.app_name,
        "category": source.category,
        "minutes": minutes,
        "share": round_half_up(minutes / max(1, total) * 100),
        "avg_session_minutes": summary["avg_session_minutes"],
        "opens": sum(
            row.opens for row in usage if row.package == package and row.day >= cutoff
        ),
    }


@router.get("/apps")
def apps_overview(days: int = Query(30, ge=1, le=365)) -> dict:
    today = client_today()
    start = today - timedelta(days=days - 1)
    # `_popular` reports 7-day and 30-day leaders regardless of the selected
    # range, so fetch at least 30 days once and slice `start..today` in memory.
    popular_start = min(start, today - timedelta(days=29))
    usage_query = (
        select(AppUsage)
        .where(AppUsage.day >= popular_start, AppUsage.day <= today)
        .order_by(AppUsage.day.desc())
    )
    session_query = select(AppSession).where(
        AppSession.day >= popular_start, AppSession.day <= today
    )
    profile, all_usage, all_session_rows = gather(
        lambda session: ensure_profile(session),
        lambda session: session.scalars(usage_query).all(),
        lambda session: session.scalars(session_query).all(),
    )
    allowed = focus_package_set(profile)

    usage = [row for row in all_usage if row.day >= start]
    session_rows = [row for row in all_session_rows if row.day >= start]

    all_sessions_by_package: dict[str, list[AppSession]] = defaultdict(list)
    for session in all_session_rows:
        all_sessions_by_package[session.package].append(session)

    sessions_by_package: dict[str, list[AppSession]] = defaultdict(list)
    for session in session_rows:
        sessions_by_package[session.package].append(session)

    today_sessions: dict[str, list[AppSession]] = defaultdict(list)
    for session in session_rows:
        if session.day == today:
            today_sessions[session.package].append(session)

    today_rows = []
    for row in usage:
        if row.day != today:
            continue
        sessions = today_sessions.get(row.package, [])
        summary = _session_summary(sessions)
        today_rows.append(
            {
                "package": row.package,
                "app_name": row.app_name,
                "category": row.category,
                "minutes": row.minutes,
                "opens": row.opens,
                "touches": row.touches,
                "reels": row.reels,
                "avg_session_minutes": summary["avg_session_minutes"],
                "last_closed": summary["last_closed"],
                "session_count": summary["session_count"],
                "focus": is_focus_app(row.package, row.category, allowed),
            }
        )
    today_rows.sort(key=lambda item: item["minutes"], reverse=True)

    aggregate: dict[str, dict] = {}
    for row in usage:
        bucket = aggregate.setdefault(
            row.package,
            {
                "package": row.package,
                "app_name": row.app_name,
                "category": row.category,
                "minutes": 0,
                "opens": 0,
                "touches": 0,
                "reels": 0,
                "days_used": 0,
                "focus": is_focus_app(row.package, row.category, allowed),
            },
        )
        bucket["minutes"] += row.minutes
        bucket["opens"] += row.opens
        bucket["touches"] += row.touches
        bucket["reels"] += row.reels
        bucket["days_used"] += 1

    for package, bucket in aggregate.items():
        summary = _session_summary(sessions_by_package.get(package, []))
        bucket["avg_session_minutes"] = summary["avg_session_minutes"]
        bucket["last_closed"] = summary["last_closed"]
        bucket["session_count"] = summary["session_count"]
        bucket["daily_avg_minutes"] = round_half_up(bucket["minutes"] / days)
        bucket["active_days"] = bucket["days_used"]

    range_rows = sorted(
        aggregate.values(), key=lambda item: item["minutes"], reverse=True
    )
    total_minutes = sum(row.minutes for row in usage)

    return {
        "days": days,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "today": today_rows,
        "range": range_rows,
        "popular": {
            "week": _popular(all_usage, all_sessions_by_package, today, 7),
            "month": _popular(all_usage, all_sessions_by_package, today, 30),
        },
        "totals": {
            "minutes": total_minutes,
            "opens": sum(row.opens for row in usage),
            "touches": sum(row.touches for row in usage),
            "reels": sum(row.reels for row in usage),
            "apps": len(aggregate),
        },
    }


def _build_analysis(
    days: int,
    package: str | None = None,
) -> dict:
    today = client_today()
    start = today - timedelta(days=days - 1)

    usage_stmt = (
        select(AppUsage)
        .where(AppUsage.day >= start, AppUsage.day <= today)
        .order_by(AppUsage.day.desc())
    )
    session_stmt = select(AppSession).where(
        AppSession.day >= start, AppSession.day <= today
    )
    if package:
        usage_stmt = usage_stmt.where(AppUsage.package == package)
        session_stmt = session_stmt.where(AppSession.package == package)

    previous_start = start - timedelta(days=days)
    previous_end = start - timedelta(days=1)
    previous_stmt = select(AppUsage).where(
        AppUsage.day >= previous_start, AppUsage.day <= previous_end
    )
    if package:
        previous_stmt = previous_stmt.where(AppUsage.package == package)
    screen_stmt = select(AppUsage).where(
        AppUsage.day >= start, AppUsage.day <= today
    )
    active_stmt = select(AppUsage.day).where(
        AppUsage.minutes > 0, AppUsage.day <= today
    )
    if package:
        active_stmt = active_stmt.where(AppUsage.package == package)

    (
        profile,
        usage,
        sessions,
        previous_usage,
        period_screen_minutes,
        all_active_days,
    ) = gather(
        lambda session: ensure_profile(session),
        lambda session: session.scalars(usage_stmt).all(),
        lambda session: session.scalars(session_stmt).all(),
        lambda session: session.scalars(previous_stmt).all(),
        lambda session: (
            sum(row.minutes for row in session.scalars(screen_stmt).all())
            if package
            else 0
        ),
        lambda session: set(session.scalars(active_stmt).all()),
    )

    if package and not usage and not sessions:
        raise HTTPException(status_code=404, detail="No usage recorded for this app")

    if not package:
        period_screen_minutes = sum(row.minutes for row in usage)

    daily_by_day: dict[date, dict] = {}
    for row in usage:
        bucket = daily_by_day.setdefault(row.day, {"minutes": 0, "opens": 0})
        bucket["minutes"] += row.minutes
        bucket["opens"] += row.opens

    sessions_by_day: dict[date, list[AppSession]] = defaultdict(list)
    for session in sessions:
        sessions_by_day[session.day].append(session)

    def minute_of_day(value: datetime, day: date) -> int:
        if value.date() < day:
            return 0
        if value.date() > day:
            return 1440
        return min(1440, max(0, value.hour * 60 + value.minute))

    daily = []
    for offset in range(days):
        day = start + timedelta(days=offset)
        row = daily_by_day.get(day)
        day_sessions = sessions_by_day.get(day, [])
        first_open = min((item.start for item in day_sessions), default=None)
        last_close = max((item.end for item in day_sessions), default=None)
        daily.append(
            {
                "date": day.isoformat(),
                "label": day.strftime("%b %d"),
                "minutes": row["minutes"] if row else 0,
                "opens": row["opens"] if row else 0,
                "first_open": first_open.isoformat() if first_open else None,
                "last_close": last_close.isoformat() if last_close else None,
                "first_open_minute": (
                    minute_of_day(first_open, day) if first_open else None
                ),
                "last_close_minute": (
                    minute_of_day(last_close, day)
                    if last_close
                    else None
                ),
            }
        )

    hourly_minutes = [0] * 24
    hourly_opens = [0] * 24
    for session in sessions:
        open_minute = minute_of_day(session.start, session.day)
        hourly_opens[min(23, open_minute // 60)] += 1
        for slice_day, hour, minutes in hour_slices(
            session.start, session.end
        ):
            # A session near midnight spills into the next day; that slice is
            # outside the requested window and must not leak into its hours.
            if start <= slice_day <= today:
                hourly_minutes[hour] += minutes

    hourly = [
        {"hour": hour, "minutes": hourly_minutes[hour], "opens": hourly_opens[hour]}
        for hour in range(24)
    ]

    weekday_minutes = [0] * 7
    weekday_opens = [0] * 7
    for row in usage:
        weekday_minutes[row.day.weekday()] += row.minutes
        weekday_opens[row.day.weekday()] += row.opens

    weekdays = [
        {
            "day": WEEKDAYS[index],
            "minutes": weekday_minutes[index],
            "opens": weekday_opens[index],
        }
        for index in range(7)
    ]

    buckets = [0] * len(DURATION_LABELS)
    for session in sessions:
        minutes = session.minutes
        if minutes < 1:
            index = 0
        elif minutes <= 5:
            index = 1
        elif minutes <= 15:
            index = 2
        elif minutes <= 30:
            index = 3
        elif minutes <= 60:
            index = 4
        else:
            index = 5
        buckets[index] += 1

    durations = [
        {"label": label, "count": buckets[index]}
        for index, label in enumerate(DURATION_LABELS)
    ]

    session_minutes = [session.minutes for session in sessions]
    total_minutes = sum(row.minutes for row in usage)
    peak_hour = (
        max(range(24), key=lambda hour: hourly_minutes[hour])
        if sessions and max(hourly_minutes) > 0
        else None
    )
    last_closed = max((session.end for session in sessions), default=None)
    first_opened = min((session.start for session in sessions), default=None)
    recent = sorted(sessions, key=lambda session: session.start, reverse=True)[:12]
    source = usage[0] if usage else (sessions[0] if sessions else None)
    app_count = len({row.package for row in usage})

    previous_total = sum(row.minutes for row in previous_usage)
    current_daily_avg = total_minutes / days if days else 0
    previous_daily_avg = previous_total / days if days else 0
    change_pct = (
        round_half_up((current_daily_avg - previous_daily_avg) / previous_daily_avg * 100)
        if previous_daily_avg > 0
        else None
    )
    share_of_screen_pct = (
        100
        if package is None
        else round_half_up(total_minutes / max(1, period_screen_minutes) * 100)
    )
    best_day = max(daily, key=lambda item: item["minutes"], default=None)
    if best_day is not None and best_day["minutes"] <= 0:
        best_day = None

    def clock(minutes: int) -> str:
        minutes = max(0, min(1439, minutes))
        return f"{minutes // 60:02d}:{minutes % 60:02d}"

    active_days = len({row.day for row in usage} | {item.day for item in sessions})
    day_first_opens = [
        min(minute_of_day(item.start, day) for item in rows)
        for day, rows in sessions_by_day.items()
        if rows
    ]
    day_last_closes = [
        max(minute_of_day(item.end, day) for item in rows)
        for day, rows in sessions_by_day.items()
        if rows
    ]
    avg_first_open = (
        round_half_up(sum(day_first_opens) / len(day_first_opens))
        if day_first_opens
        else None
    )
    avg_last_close = (
        round_half_up(sum(day_last_closes) / len(day_last_closes))
        if day_last_closes
        else None
    )

    timeline_days = min(14, days)
    timeline_start = max(start, today - timedelta(days=timeline_days - 1))
    timeline = []
    cursor = today
    while cursor >= timeline_start:
        day_sessions = sorted(
            sessions_by_day.get(cursor, []), key=lambda item: item.start
        )
        timeline.append(
            {
                "date": cursor.isoformat(),
                "label": cursor.strftime("%b %d"),
                "weekday": cursor.strftime("%a"),
                "total_minutes": sum(item.minutes for item in day_sessions),
                "sessions": [
                    {
                        "start": item.start.isoformat(),
                        "end": item.end.isoformat(),
                        "minutes": item.minutes,
                        "app_name": item.app_name,
                        "package": item.package,
                        "start_minute": minute_of_day(item.start, cursor),
                        "end_minute": min(
                            1440,
                            max(
                                minute_of_day(item.start, cursor) + 1,
                                minute_of_day(item.end, cursor),
                            ),
                        ),
                    }
                    for item in day_sessions
                ],
            }
        )
        cursor -= timedelta(days=1)

    patterns = build_patterns(
        start=start,
        today=today,
        days=days,
        daily_minutes={
            day: bucket["minutes"] for day, bucket in daily_by_day.items()
        },
        daily_focus={},
        sessions=[
            (session.day, session.start, session.end, session.minutes)
            for session in sessions
        ],
        budget_minutes=(
            profile.screen_budget if profile and package is None else 0
        ),
        focus_goal_minutes=(
            profile.daily_focus_goal if profile and package is None else 0
        ),
        late_start=profile.late_night_start if profile else 22,
        late_end=profile.late_night_end if profile else 6,
        week_start=profile.week_start if profile else 0,
        all_active_days=all_active_days,
    )

    return {
        "package": package or "all",
        "app_name": "All apps" if package is None else (
            source.app_name if source else package
        ),
        "category": "Everything" if package is None else (
            usage[0].category if usage else "Other"
        ),
        "days": days,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "summary": {
            "total_minutes": total_minutes,
            "daily_avg_minutes": round_half_up(total_minutes / days),
            "active_daily_avg_minutes": round_half_up(total_minutes / active_days)
            if active_days
            else 0,
            "share_of_screen_pct": share_of_screen_pct,
            "previous_total_minutes": previous_total,
            "previous_daily_avg_minutes": round_half_up(previous_daily_avg),
            "change_pct": change_pct,
            "best_day": {
                "date": best_day["date"],
                "label": best_day["label"],
                "minutes": best_day["minutes"],
            }
            if best_day
            else None,
            "opens": sum(row.opens for row in usage),
            "touches": sum(row.touches for row in usage),
            "reels": sum(row.reels for row in usage),
            "avg_session_minutes": round_half_up(sum(session_minutes) / len(session_minutes))
            if session_minutes
            else 0,
            "longest_session_minutes": max(session_minutes) if session_minutes else 0,
            "session_count": len(sessions),
            "last_closed": last_closed.isoformat() if last_closed else None,
            "first_opened": first_opened.isoformat() if first_opened else None,
            "active_days": active_days,
            "sessions_per_day": round_half_up(len(sessions) / active_days, 1)
            if active_days
            else 0,
            "avg_first_open": clock(avg_first_open)
            if avg_first_open is not None
            else None,
            "avg_last_close": clock(avg_last_close)
            if avg_last_close is not None
            else None,
            "avg_first_open_minute": avg_first_open,
            "avg_last_close_minute": avg_last_close,
            "peak_hour": peak_hour,
            "apps": app_count if package is None else (1 if usage or sessions else 0),
        },
        "daily": daily,
        "hourly": hourly,
        "weekdays": weekdays,
        "durations": durations,
        "patterns": patterns,
        "sessions": [
            {
                "start": session.start.isoformat(),
                "end": session.end.isoformat(),
                "minutes": session.minutes,
                "app_name": session.app_name,
            }
            for session in recent
        ],
        "timeline": timeline,
        "timeline_days": timeline_days,
    }


@router.get("/usage/analysis")
def usage_analysis(days: int = Query(30, ge=1, le=365)) -> dict:
    """Aggregate analysis across every app for the Activity overview."""
    return _build_analysis(days)


@router.get("/apps/{package}/analysis")
def app_analysis(
    package: str,
    days: int = Query(30, ge=1, le=365),
) -> dict:
    if "\x00" in package:
        raise HTTPException(
            status_code=422, detail="Package cannot contain NUL bytes"
        )
    return _build_analysis(days, package)
