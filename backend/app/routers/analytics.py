from collections import defaultdict
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..rounding import round_half_up
from ..database import gather, get_db
from ..focus_split import focus_session_hourly
from ..models import AppUsage, DailyStat, FocusSession, HourlyStat
from ..timeutil import client_today

router = APIRouter(prefix="/api", tags=["analytics"])


@router.get("/analytics")
def analytics(days: int = Query(30, ge=1, le=365), db: Session = Depends(get_db)) -> dict:
    today = client_today()
    start = today - timedelta(days=days - 1)
    previous_start = start - timedelta(days=days)
    previous_end = start - timedelta(days=1)

    daily_stmt = select(DailyStat).where(
        DailyStat.day >= start, DailyStat.day <= today
    )
    previous_stmt = select(DailyStat).where(
        DailyStat.day >= previous_start, DailyStat.day <= previous_end
    )
    app_stmt = (
        select(AppUsage)
        .where(AppUsage.day >= start, AppUsage.day <= today)
        .order_by(AppUsage.day.desc())
    )
    hour_stmt = select(HourlyStat).where(
        HourlyStat.day >= start, HourlyStat.day <= today
    )
    focus_stmt = select(FocusSession).where(
        FocusSession.started_at >= datetime.combine(start, time.min) - timedelta(days=1),
        FocusSession.started_at
        < datetime.combine(today + timedelta(days=1), time.min),
    )

    rows, previous, app_usage, hourly, focus_sessions = gather(
        lambda session: session.scalars(daily_stmt).all(),
        lambda session: session.scalars(previous_stmt).all(),
        lambda session: session.scalars(app_stmt).all(),
        lambda session: session.scalars(hour_stmt).all(),
        lambda session: session.scalars(focus_stmt).all(),
    )

    by_day = {row.day: row for row in rows}

    series = []
    for offset in range(days):
        day = start + timedelta(days=offset)
        stat = by_day.get(day)
        series.append(
            {
                "date": day.isoformat(),
                "label": day.strftime("%b %d"),
                "weekday": day.strftime("%a"),
                "focus": stat.focus_minutes if stat else 0,
                "screen": stat.screen_minutes if stat else 0,
                "score": stat.score if stat else 0,
                "reels": stat.reels if stat else 0,
            }
        )

    total_focus = sum(row.focus_minutes for row in rows)
    total_screen = sum(row.screen_minutes for row in rows)
    avg_focus = round_half_up(total_focus / days)
    # Same denominator as avg_focus: scoring only rows that had data made a
    # 30-day summary report one recorded day as the period average.
    avg_score = round_half_up(sum(row.score for row in rows) / max(1, days))
    prev_focus = sum(row.focus_minutes for row in previous)
    # Same rule as insights._pct: compare exact totals (same `days` denominator)
    # so rounding `avg_focus` to 0 on small totals does not turn equal periods
    # into -100%, and no previous focus returns None instead of +90000%.
    if prev_focus > 0:
        focus_delta: int | None = round_half_up(
            (total_focus - prev_focus) / prev_focus * 100
        )
    else:
        focus_delta = 0 if total_focus <= 0 else None

    best = max(rows, key=lambda row: row.focus_minutes, default=None)
    best_day = (
        {
            "date": best.day.isoformat(),
            "label": best.day.strftime("%b %d"),
            "minutes": best.focus_minutes,
        }
        if best and best.focus_minutes > 0
        else None
    )

    app_totals: dict[str, dict] = {}
    for app in app_usage:
        bucket = app_totals.setdefault(
            app.package,
            {
                "package": app.package,
                "app_name": app.app_name,
                "category": app.category,
                "minutes": 0,
                "opens": 0,
                "touches": 0,
                "reels": 0,
            },
        )
        bucket["minutes"] += app.minutes
        bucket["opens"] += app.opens
        bucket["touches"] += app.touches
        bucket["reels"] += app.reels
    apps = sorted(app_totals.values(), key=lambda item: item["minutes"], reverse=True)
    for app in apps:
        # `minutes` stays the period total (so a sum over the list is
        # still correct); the per-day figure is exposed alongside it
        # instead of silently replacing the total.
        app["daily_avg_minutes"] = round_half_up(app["minutes"] / days)

    weekday_focus: dict[int, list[int]] = defaultdict(list)
    weekday_screen: dict[int, list[int]] = defaultdict(list)
    for row in rows:
        weekday_focus[row.day.weekday()].append(row.focus_minutes)
        weekday_screen[row.day.weekday()].append(row.screen_minutes)
    weekdays = [
        {
            "day": (date(2024, 1, 1) + timedelta(days=index)).strftime("%a"),
            "focus": round_half_up(sum(weekday_focus[index]) / max(1, len(weekday_focus[index]))),
            "screen": round_half_up(sum(weekday_screen[index]) / max(1, len(weekday_screen[index]))),
        }
        for index in range(7)
    ]

    hour_focus: dict[int, list[int]] = defaultdict(list)
    for row in hourly:
        hour_focus[row.hour].append(row.focus_minutes)
    # Manual focus-timer sessions are not in HourlyStat; slice them into the
    # same hourly buckets so this endpoint agrees with /report and /day.
    manual_hour = [0] * 24
    for session in focus_sessions:
        for (session_day, hour), minutes in focus_session_hourly(
            session.started_at, session.minutes, start, today
        ).items():
            if start <= session_day <= today:
                manual_hour[hour] += minutes
    hours = [
        {
            "hour": hour,
            "focus": round_half_up(
                (sum(hour_focus[hour]) + manual_hour[hour]) / days
            ),
        }
        for hour in range(24)
    ]

    peak_hour = max(hours, key=lambda item: item["focus"])
    best_weekday = max(weekdays, key=lambda item: item["focus"])
    reels = sum(row.reels for row in rows)
    if focus_delta is None:
        delta_line = (
            f"All of this period's focus is new — the previous {days} "
            "days had none to compare against."
        )
    else:
        delta_line = (
            f"{focus_delta:+d}% focus compared with the previous {days} days."
        )
    takeaways = [
        (
            f"{best_weekday['day']} is your strongest day — "
            f"{best_weekday['focus']} minutes of focus on average."
            if best_weekday["focus"] > 0
            else "No focus recorded yet — your strongest weekday appears "
            "once the tracker has a few days of data."
        ),
        f"Your sharpest hour is {peak_hour['hour']:02d}:00. Protect it from meetings and notifications."
        if peak_hour["focus"] > 0
        else "No hourly signal yet. Keep the browser extension running for a few days to see your rhythm.",
        delta_line,
    ]

    return {
        "days": days,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "series": series,
        "apps": apps,
        "weekdays": weekdays,
        "hours": hours,
        "summary": {
            "total_focus_minutes": total_focus,
            "avg_focus_minutes": avg_focus,
            "avg_score": avg_score,
            "focus_delta_pct": focus_delta,
            "total_screen_minutes": total_screen,
            "total_reels": reels,
            "focus_ratio": round_half_up(
                min(
                    100,
                    total_focus
                    / max(1, total_focus + total_screen)
                    * 100,
                )
            ),
            "best_day": best_day,
        },
        "takeaways": takeaways,
    }
