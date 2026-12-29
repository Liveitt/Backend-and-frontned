from calendar import monthrange
from collections import defaultdict
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..rounding import round_half_up
from ..database import SessionLocal, gather
from ..focus_split import (
    focus_package_set,
    focus_session_hourly,
    hour_slices,
    is_focus_app,
)
from ..models import (
    AppSession,
    AppUsage,
    DailyStat,
    FocusSession,
    HourlyStat,
    Profile,
)
from ..scope import ensure_profile
from ..scoring import current_streak, level_for, longest_streak
from ..timeutil import client_today

router = APIRouter(prefix="/api", tags=["activity"])

HOUR_LEVELS = (8, 16, 28, 42, 60)
ALL_DAYS_LEVELS = (75, 125, 175, 225, 275)


def _profile(db: Session) -> Profile:
    return ensure_profile(db)


def _streaks(db: Session, today: date, goal: int) -> tuple[int, int]:
    """Consecutive days that reached the user's focus goal.

    The goal is the same number Settings edits and the "Goal days" stat
    uses; a hardcoded 90-minute floor sat next to it and contradicted it
    (a user with a 45-minute goal could see "30/30 goal days" next to a
    "0 day streak").
    """
    rows = db.execute(
        select(DailyStat.day, DailyStat.focus_minutes).where(
            DailyStat.day <= today
        )
    ).all()
    days = {row[0] for row in rows if row[1] >= goal}
    return current_streak(days, today), longest_streak(days)


def _range_stats(
    db: Session, start: date, end: date, today: date, goal: int
) -> dict:
    rows = db.scalars(
        select(DailyStat).where(DailyStat.day >= start, DailyStat.day <= end)
    ).all()
    focus = sum(row.focus_minutes for row in rows)
    screen = sum(row.screen_minutes for row in rows)
    phone = sum(
        row.raw_screen_minutes
        or (row.screen_minutes + row.focus_app_minutes)
        for row in rows
    )
    focus_app = sum(row.focus_app_minutes for row in rows)
    reels = sum(row.reels for row in rows)
    touches = sum(row.touches for row in rows)
    opens = sum(row.opens for row in rows)
    scored = [row.score for row in rows if row.score]
    peak = max(rows, key=lambda row: row.focus_minutes, default=None)

    # Compare the true last 7 days with the 7 days before them. Reusing
    # the selected range broke down when the range started mid-week: a
    # month view on the 3rd compared 3 days against a full week.
    week_start = today - timedelta(days=6)
    prev_end = today - timedelta(days=7)
    window_rows = db.scalars(
        select(DailyStat).where(
            DailyStat.day >= today - timedelta(days=13),
            DailyStat.day <= today,
        )
    ).all()
    this_week = sum(
        row.focus_minutes for row in window_rows if row.day >= week_start
    )
    prev_week = sum(
        row.focus_minutes for row in window_rows if row.day <= prev_end
    )
    # No previous focus at all means there is nothing to compare against;
    # dividing by max(1, prev) turned one good day into "+90000%".
    if prev_week > 0:
        delta: int | None = round_half_up((this_week - prev_week) / prev_week * 100)
    else:
        delta = 0 if this_week <= 0 else None
    streak, longest = _streaks(db, today, goal)

    return {
        "focus_minutes": focus,
        "focus_hours": round_half_up(focus / 60, 1),
        "focus_app_minutes": focus_app,
        "screen_minutes": screen,
        "screen_hours": round_half_up(screen / 60, 1),
        "phone_minutes": phone,
        "phone_hours": round_half_up(phone / 60, 1),
        "score": round_half_up(sum(scored) / len(scored)) if scored else 0,
        "peak_day": (
            {"date": peak.day.isoformat(), "minutes": peak.focus_minutes}
            if peak and peak.focus_minutes > 0
            else None
        ),
        "current_streak": streak,
        "longest_streak": longest,
        "delta_pct": delta,
        "reels": reels,
        "touches": touches,
        "opens": opens,
        "focus_ratio": round_half_up(
            min(100, focus / max(1, focus + screen) * 100)
        ),
    }


def _today_summary(db: Session, today: date) -> dict:
    """Today's numbers, or zeros until today's first sync lands.

    Falling back to the most recent past row made "Today's balance"
    render yesterday's focus, budget overrun and goal state as if they
    had happened today — every morning before the phone's first sync.
    """
    row = db.scalar(select(DailyStat).where(DailyStat.day == today))
    if row is None:
        return {
            "date": today.isoformat(),
            "focus_minutes": 0,
            "focus_app_minutes": 0,
            "screen_minutes": 0,
            "phone_minutes": 0,
            "score": 0,
            "opens": 0,
            "touches": 0,
            "reels": 0,
            "distractions": 0,
        }
    return {
        "date": row.day.isoformat(),
        "focus_minutes": row.focus_minutes,
        "focus_app_minutes": row.focus_app_minutes,
        "screen_minutes": row.screen_minutes,
        "phone_minutes": row.raw_screen_minutes
        or (row.screen_minutes + row.focus_app_minutes),
        "score": row.score,
        "opens": row.opens,
        "touches": row.touches,
        "reels": row.reels,
        "distractions": row.distractions,
    }


def _day_cell(day: date, stat: DailyStat | None, today: date) -> dict:
    value = stat.focus_minutes if stat else 0
    return {
        "date": day.isoformat(),
        "value": value,
        "screen": stat.screen_minutes if stat else 0,
        "phone": (
            stat.raw_screen_minutes
            or (stat.screen_minutes + stat.focus_app_minutes)
        )
        if stat
        else 0,
        "focus_app": stat.focus_app_minutes if stat else 0,
        "reels": stat.reels if stat else 0,
        "opens": stat.opens if stat else 0,
        "level": level_for(value, ALL_DAYS_LEVELS),
        "future": day > today,
    }


def _year_heatmap(db: Session, today: date) -> dict:
    """A full year of days; the frontend lays these out as 12 month blocks."""
    year = today.year
    begin = date(year, 1, 1)
    end = date(year, 12, 31)
    rows = db.scalars(
        select(DailyStat).where(
            DailyStat.day >= begin, DailyStat.day <= min(end, today)
        )
    ).all()
    by_day = {row.day: row for row in rows}
    days = [
        _day_cell(begin + timedelta(days=offset), by_day.get(begin + timedelta(days=offset)), today)
        for offset in range((end - begin).days + 1)
    ]

    return {
        "mode": "year",
        "label": str(year),
        "unit": "day",
        "days": days,
        "hours": [],
        "total_minutes": sum(row.focus_minutes for row in rows),
        "start": begin.isoformat(),
        "end": end.isoformat(),
    }


def _month_heatmap(db: Session, today: date) -> dict:
    begin = date(today.year, today.month, 1)
    end = date(today.year, today.month, monthrange(today.year, today.month)[1])
    rows = db.scalars(
        select(DailyStat).where(
            DailyStat.day >= begin, DailyStat.day <= min(end, today)
        )
    ).all()
    by_day = {row.day: row for row in rows}
    days = [
        _day_cell(begin + timedelta(days=offset), by_day.get(begin + timedelta(days=offset)), today)
        for offset in range((end - begin).days + 1)
    ]

    return {
        "mode": "month",
        "label": begin.strftime("%B %Y"),
        "unit": "day",
        "days": days,
        "hours": [],
        "total_minutes": sum(row.focus_minutes for row in rows),
        "start": begin.isoformat(),
        "end": end.isoformat(),
    }


def _week_heatmap(db: Session, today: date, allowed: set[str]) -> dict:
    start = today - timedelta(days=6)
    daily_rows = db.scalars(
        select(DailyStat).where(DailyStat.day >= start, DailyStat.day <= today)
    ).all()
    daily_by_day = {row.day: row for row in daily_rows}
    days = [
        _day_cell(start + timedelta(days=offset), daily_by_day.get(start + timedelta(days=offset)), today)
        for offset in range(7)
    ]

    hour_rows = db.scalars(
        select(HourlyStat).where(HourlyStat.day >= start, HourlyStat.day <= today)
    ).all()
    by_key = {(row.day, row.hour): row for row in hour_rows}

    sessions = db.scalars(
        select(AppSession).where(
            AppSession.day >= start - timedelta(days=1),
            AppSession.day <= today,
        )
    ).all()
    category_by_day: dict[date, dict[str, str]] = defaultdict(dict)
    for row in db.scalars(
        select(AppUsage).where(
            AppUsage.day >= start - timedelta(days=1),
            AppUsage.day <= today,
        )
    ).all():
        category_by_day[row.day][row.package] = row.category
    focus_by_day: dict[date, list[int]] = defaultdict(lambda: [0] * 24)
    # Only days with their own session slices reclassify all 24 hours; a day
    # that only received a cross-midnight spillover from the previous day must
    # keep the phone's own hourly focus on untouched hours.
    days_with_own_sessions: set[date] = set()
    spill_hours: set[tuple[date, int]] = set()
    for session in sessions:
        category = category_by_day.get(session.day, {}).get(
            session.package, "Other"
        )
        focus_session = is_focus_app(session.package, category, allowed)
        # Slice by the bucket's own day/hour so midnight-crossing sessions
        # credit the right day and keep every whole minute.
        for slice_day, hour, minutes in hour_slices(session.start, session.end):
            if start <= slice_day <= today:
                if slice_day == session.day:
                    days_with_own_sessions.add(slice_day)
                elif focus_session:
                    # Non-focus spill must not overwrite the phone's own hourly
                    # focus for that hour.
                    spill_hours.add((slice_day, hour))
                if focus_session:
                    focus_by_day[slice_day][hour] += minutes

    # Manual focus-timer minutes are focus time but never phone screen time,
    # so they raise the hourly focus value without lowering the phone total.
    manual_by_day: dict[date, list[int]] = defaultdict(lambda: [0] * 24)
    manual_sessions = db.scalars(
        select(FocusSession).where(
            FocusSession.started_at
            >= datetime.combine(start - timedelta(days=1), time.min),
            FocusSession.started_at
            < datetime.combine(today + timedelta(days=1), time.min),
        )
    ).all()
    for session in manual_sessions:
        for (day_key, hour), minutes in focus_session_hourly(
            session.started_at, session.minutes, start, today
        ).items():
            manual_by_day[day_key][hour] += minutes

    hours = []
    for offset in range(7):
        day = start + timedelta(days=offset)
        for hour in range(24):
            stat = by_key.get((day, hour))
            phone = stat.screen_minutes if stat else 0
            manual = manual_by_day[day][hour]
            if day in days_with_own_sessions:
                session_focus = min(60, focus_by_day[day][hour])
                value = session_focus + manual
                screen = max(0, phone - session_focus)
            else:
                hourly_focus = stat.focus_minutes if stat else 0
                if (day, hour) in spill_hours:
                    hourly_focus = max(
                        hourly_focus, min(60, focus_by_day[day][hour])
                    )
                value = min(60, hourly_focus) + manual
                screen = max(0, phone - min(60, hourly_focus))
            hours.append(
                {
                    "date": day.isoformat(),
                    "hour": hour,
                    "value": value,
                    "screen": screen,
                    "phone": phone,
                    "level": level_for(value, HOUR_LEVELS),
                    "future": False,
                }
            )

    return {
        "mode": "week",
        "label": "Last 7 days",
        "unit": "hour",
        "days": days,
        "hours": hours,
        "total_minutes": sum(row["value"] for row in hours),
        "start": start.isoformat(),
        "end": today.isoformat(),
    }


def _app_rows(db: Session, today: date, allowed: set[str]) -> list[dict]:
    apps = db.scalars(
        select(AppUsage)
        .where(AppUsage.day == today)
        .order_by(AppUsage.minutes.desc())
    ).all()
    if not apps:
        latest = db.scalar(
            select(func.max(AppUsage.day)).where(AppUsage.day <= today)
        )
        if latest:
            apps = db.scalars(
                select(AppUsage)
                .where(AppUsage.day == latest)
                .order_by(AppUsage.minutes.desc())
            ).all()
    return [
        {
            "package": app.package,
            "app_name": app.app_name,
            "category": app.category,
            # The rows come from today when possible but fall back to the
            # most recent synced day; the date lets a consumer tell which.
            "date": app.day.isoformat(),
            "minutes": app.minutes,
            "opens": app.opens,
            "touches": app.touches,
            "reels": app.reels,
            "focus": is_focus_app(app.package, app.category, allowed),
        }
        for app in apps
    ]


def _month_shift(year: int, month: int, delta: int) -> tuple[int, int]:
    index = year * 12 + (month - 1) + delta
    return index // 12, index % 12 + 1


def _four_month_heatmap(db: Session, today: date) -> dict:
    start_year, start_month = _month_shift(today.year, today.month, -3)
    begin = date(start_year, start_month, 1)
    end = date(
        today.year,
        today.month,
        monthrange(today.year, today.month)[1],
    )
    rows = db.scalars(
        select(DailyStat).where(
            DailyStat.day >= begin, DailyStat.day <= min(end, today)
        )
    ).all()
    by_day = {row.day: row for row in rows}
    days = [
        _day_cell(
            begin + timedelta(days=offset),
            by_day.get(begin + timedelta(days=offset)),
            today,
        )
        for offset in range((end - begin).days + 1)
    ]

    end_label = date(today.year, today.month, 1).strftime("%b %Y")
    start_label = (
        begin.strftime("%b")
        if begin.year == today.year
        else begin.strftime("%b %Y")
    )
    return {
        "mode": "four",
        "label": f"{start_label} – {end_label}",
        "unit": "day",
        "days": days,
        "hours": [],
        "total_minutes": sum(row.focus_minutes for row in rows),
        "start": begin.isoformat(),
        "end": end.isoformat(),
    }


@router.get("/activity")
def activity(
    range_: str = Query(
        "four", alias="range", pattern="^(four|year|month|week)$"
    ),
) -> dict:
    today = client_today()
    # Close the profile lookup session before entering gather() so the request
    # never holds a QueuePool connection while waiting for worker threads.
    with SessionLocal() as db:
        profile = _profile(db)
        allowed = focus_package_set(profile)
        goal_minutes = profile.daily_focus_goal
        screen_budget = profile.screen_budget
    if range_ == "week":
        start = today - timedelta(days=6)
        heatmap_reader = lambda session: _week_heatmap(session, today, allowed)
    elif range_ == "month":
        start = date(today.year, today.month, 1)
        heatmap_reader = lambda session: _month_heatmap(session, today)
    elif range_ == "four":
        start = date(*_month_shift(today.year, today.month, -3), 1)
        heatmap_reader = lambda session: _four_month_heatmap(session, today)
    else:
        start = date(today.year, 1, 1)
        heatmap_reader = lambda session: _year_heatmap(session, today)

    today_summary, stats, heatmap, apps = gather(
        lambda session: _today_summary(session, today),
        lambda session: _range_stats(
            session, start, today, today, goal_minutes
        ),
        heatmap_reader,
        lambda session: _app_rows(session, today, allowed),
    )

    return {
        "range": range_,
        "today": today_summary,
        "stats": stats,
        "goal_minutes": goal_minutes,
        "screen_budget": screen_budget,
        "heatmap": heatmap,
        "apps": apps,
        "max_app_minutes": max((app["minutes"] for app in apps), default=0),
    }
