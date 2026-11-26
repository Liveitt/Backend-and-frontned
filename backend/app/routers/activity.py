from calendar import month_name
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import AppUsage, DailyStat, HourlyStat, Profile
from ..scoring import current_streak, level_for, longest_streak

router = APIRouter(prefix="/api", tags=["activity"])

YEAR_LEVELS = (30, 60, 90, 120, 150)
HOUR_LEVELS = (8, 16, 28, 42, 60)
ALL_DAYS_LEVELS = (75, 125, 175, 225, 275)


def _profile(db: Session) -> Profile:
    profile = db.get(Profile, 1)
    if profile is None:
        profile = Profile(id=1)
        db.add(profile)
        db.commit()
        db.refresh(profile)
    return profile


def _streaks(db: Session, today: date) -> tuple[int, int]:
    rows = db.execute(select(DailyStat.day, DailyStat.focus_minutes)).all()
    days = {row[0] for row in rows if row[1] >= 90}
    return current_streak(days, today), longest_streak(days)


def _range_stats(db: Session, start: date, end: date, today: date) -> dict:
    rows = db.scalars(
        select(DailyStat).where(DailyStat.day >= start, DailyStat.day <= end)
    ).all()
    focus = sum(row.focus_minutes for row in rows)
    screen = sum(row.screen_minutes for row in rows)
    reels = sum(row.reels for row in rows)
    touches = sum(row.touches for row in rows)
    opens = sum(row.opens for row in rows)
    scored = [row.score for row in rows if row.score]
    peak = max(rows, key=lambda row: row.focus_minutes, default=None)

    week_start = today - timedelta(days=6)
    prev_start = today - timedelta(days=13)
    prev_end = today - timedelta(days=7)
    this_week = sum(
        row.focus_minutes for row in rows if row.day >= week_start
    ) if start <= week_start else focus
    prev_week = sum(
        row.focus_minutes
        for row in db.scalars(
            select(DailyStat).where(DailyStat.day >= prev_start, DailyStat.day <= prev_end)
        ).all()
    )
    delta = round((this_week - prev_week) / max(1, prev_week) * 100)
    streak, longest = _streaks(db, today)

    return {
        "focus_minutes": focus,
        "focus_hours": round(focus / 60, 1),
        "screen_minutes": screen,
        "screen_hours": round(screen / 60, 1),
        "score": round(sum(scored) / len(scored)) if scored else 0,
        "peak_day": (
            {"date": peak.day.isoformat(), "minutes": peak.focus_minutes} if peak else None
        ),
        "current_streak": streak,
        "longest_streak": longest,
        "delta_pct": delta,
        "reels": reels,
        "touches": touches,
        "opens": opens,
        "focus_ratio": round(min(100, focus / max(1, screen) * 100)),
    }


def _today_summary(db: Session, today: date) -> dict:
    row = db.scalar(select(DailyStat).where(DailyStat.day == today))
    if row is None:
        row = db.scalar(
            select(DailyStat).where(DailyStat.day < today).order_by(DailyStat.day.desc()).limit(1)
        )
    if row is None:
        return {
            "date": today.isoformat(),
            "focus_minutes": 0,
            "screen_minutes": 0,
            "score": 0,
            "opens": 0,
            "touches": 0,
            "reels": 0,
            "distractions": 0,
        }
    return {
        "date": row.day.isoformat(),
        "focus_minutes": row.focus_minutes,
        "screen_minutes": row.screen_minutes,
        "score": row.score,
        "opens": row.opens,
        "touches": row.touches,
        "reels": row.reels,
        "distractions": row.distractions,
    }


def _year_heatmap(db: Session, today: date) -> dict:
    """GitHub / LeetCode-style calendar: weeks on the x-axis, weekdays on y."""
    year = today.year
    begin = date(year, 1, 1)
    end = date(year, 12, 31)
    grid_start = begin - timedelta(days=begin.weekday())
    grid_end = end + timedelta(days=6 - end.weekday())
    weeks = ((grid_end - grid_start).days // 7) + 1

    rows = db.scalars(
        select(DailyStat).where(DailyStat.day >= begin, DailyStat.day <= end)
    ).all()
    by_day = {row.day: row for row in rows}

    row_labels = ["Mon", "", "Wed", "", "Fri", "", ""]
    heat_rows = []
    for weekday in range(7):
        cells = []
        for week in range(weeks):
            day = grid_start + timedelta(days=week * 7 + weekday)
            if day < begin or day > end:
                cells.append(None)
                continue
            stat = by_day.get(day)
            value = stat.focus_minutes if stat else 0
            cells.append(
                {
                    "date": day.isoformat(),
                    "value": value,
                    "screen": stat.screen_minutes if stat else 0,
                    "level": level_for(value, ALL_DAYS_LEVELS),
                    "future": day > today,
                }
            )
        heat_rows.append({"label": row_labels[weekday], "cells": cells})

    col_labels = [""] * weeks
    for month in range(1, 13):
        first = date(year, month, 1)
        index = (first - grid_start).days // 7
        if 0 <= index < weeks and not col_labels[index]:
            col_labels[index] = month_name[month][:3]

    return {
        "mode": "year",
        "rows": heat_rows,
        "col_labels": col_labels,
        "unit": "min",
        "max": max(YEAR_LEVELS),
        "total_minutes": sum(row.focus_minutes for row in rows),
        "start": begin.isoformat(),
        "end": end.isoformat(),
    }


def _week_heatmap(db: Session, today: date) -> dict:
    """Week view: days stay on the y-axis, hours run along the x-axis."""
    start = today - timedelta(days=6)
    hour_rows = db.scalars(
        select(HourlyStat).where(HourlyStat.day >= start, HourlyStat.day <= today)
    ).all()
    by_key = {(row.day, row.hour): row for row in hour_rows}
    heat_rows = []
    for offset in range(7):
        day = start + timedelta(days=offset)
        cells = []
        for hour in range(24):
            stat = by_key.get((day, hour))
            value = stat.focus_minutes if stat else 0
            cells.append(
                {
                    "date": day.isoformat(),
                    "hour": hour,
                    "value": value,
                    "screen": stat.screen_minutes if stat else 0,
                    "level": level_for(value, HOUR_LEVELS),
                    "future": False,
                }
            )
        heat_rows.append({"label": day.strftime("%a"), "cells": cells})

    return {
        "mode": "week",
        "rows": heat_rows,
        "col_labels": [f"{hour:02d}" if hour % 3 == 0 else "" for hour in range(24)],
        "unit": "min",
        "max": max(HOUR_LEVELS),
        "total_minutes": sum(row.focus_minutes for row in hour_rows),
        "start": start.isoformat(),
        "end": today.isoformat(),
    }


def _app_rows(db: Session, today: date) -> list[dict]:
    apps = db.scalars(
        select(AppUsage)
        .where(AppUsage.day == today)
        .order_by(AppUsage.minutes.desc())
    ).all()
    if not apps:
        latest = db.scalar(select(func.max(AppUsage.day)))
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
            "minutes": app.minutes,
            "opens": app.opens,
            "touches": app.touches,
            "reels": app.reels,
        }
        for app in apps
    ]


@router.get("/activity")
def activity(
    range_: str = Query("year", alias="range", pattern="^(year|week)$"),
    db: Session = Depends(get_db),
) -> dict:
    today = date.today()
    if range_ == "week":
        start = today - timedelta(days=6)
        heatmap = _week_heatmap(db, today)
    else:
        start = date(today.year, 1, 1)
        heatmap = _year_heatmap(db, today)

    apps = _app_rows(db, today)
    profile = _profile(db)

    return {
        "range": range_,
        "today": _today_summary(db, today),
        "stats": _range_stats(db, start, today, today),
        "goal_minutes": profile.daily_focus_goal,
        "screen_budget": profile.screen_budget,
        "heatmap": heatmap,
        "apps": apps,
        "max_app_minutes": max((app["minutes"] for app in apps), default=0),
    }
