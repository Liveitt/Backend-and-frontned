from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import gather, get_db
from ..models import AppSession, DailyStat, HourlyStat, Profile
from ..scope import ensure_profile
from ..patterns import build_patterns
from ..timeutil import client_today

router = APIRouter(prefix="/api", tags=["patterns"])


def _phone_minutes(stat: DailyStat) -> int:
    return stat.raw_screen_minutes or (stat.screen_minutes + stat.focus_app_minutes)


@router.get("/patterns")
def patterns(
    days: int = Query(30, ge=7, le=365),
    db: Session = Depends(get_db),
) -> dict:
    today = client_today()
    start = today - timedelta(days=days - 1)

    stats_stmt = select(DailyStat).where(
        DailyStat.day >= start, DailyStat.day <= today
    )
    hourly_stmt = select(HourlyStat).where(
        HourlyStat.day >= start, HourlyStat.day <= today
    )
    session_stmt = select(AppSession).where(
        AppSession.day >= start, AppSession.day <= today
    )

    profile, stats, hourly, sessions, history = gather(
        lambda session: ensure_profile(session),
        lambda session: session.scalars(stats_stmt).all(),
        lambda session: session.scalars(hourly_stmt).all(),
        lambda session: session.scalars(session_stmt).all(),
        # Streaks must not be capped by the selected range: a 7-day view
        # could never show a streak longer than 7 days before this.
        lambda session: session.execute(
            select(
                DailyStat.day,
                DailyStat.raw_screen_minutes,
                DailyStat.screen_minutes,
                DailyStat.focus_app_minutes,
                DailyStat.focus_minutes,
            ).where(DailyStat.day <= today)
        ).all(),
    )

    daily_minutes = {row.day: _phone_minutes(row) for row in stats}
    daily_focus = {row.day: row.focus_minutes for row in stats}
    all_active_days = {
        row[0]
        for row in history
        if (row[1] or (row[2] + row[3]) or (row[4] or 0) > 0)
    }
    hourly_minutes = {
        (row.day, row.hour): row.screen_minutes for row in hourly
    }
    session_rows = [
        (row.day, row.start, row.end, row.minutes) for row in sessions
    ]

    payload = build_patterns(
        start=start,
        today=today,
        days=days,
        daily_minutes=daily_minutes,
        daily_focus=daily_focus,
        hourly_minutes=hourly_minutes,
        sessions=session_rows,
        budget_minutes=profile.screen_budget if profile else 240,
        focus_goal_minutes=profile.daily_focus_goal if profile else 150,
        late_start=profile.late_night_start if profile else 22,
        late_end=profile.late_night_end if profile else 6,
        week_start=profile.week_start if profile else 0,
        all_active_days=all_active_days,
    )
    return {
        "days": days,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "has_data": bool(stats or hourly or sessions),
        "patterns": payload,
    }
