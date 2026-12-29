import json
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..rounding import round_half_up
from ..core.audit import audit
from ..core.validation import NoNulModel
from ..database import gather, get_db
from ..focus_split import focus_session_daily, focus_session_hourly
from ..models import DailyStat, FocusSession, Profile
from ..scope import (
    ensure_profile,
    resolve_request_user,
    session_user_from_request,
    set_user_scope,
)
from ..scoring import current_streak, longest_streak
from ..timeutil import client_today, utcnow

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

router = APIRouter(prefix="/api", tags=["focus"])


class FocusLockUpdate(NoNulModel):
    active: bool
    # Zero is valid for a stop request (and older extension builds send it).
    minutes: int = Field(default=25, ge=0, le=240)
    label: str = Field(default="Focus", max_length=80)


def _allowed(profile: Profile) -> list[str]:
    try:
        values = json.loads(profile.focus_allowed_packages or "[]")
    except (TypeError, ValueError):
        return []
    if not isinstance(values, list):
        return []
    return [value for value in values if isinstance(value, str)]


def _allowed_domains(profile: Profile) -> list[str]:
    try:
        values = json.loads(profile.focus_allowed_domains or "[]")
    except (TypeError, ValueError):
        return []
    if not isinstance(values, list):
        return []
    return [value for value in values if isinstance(value, str)]


def _payload(profile: Profile) -> dict:
    now = utcnow()
    until = profile.focus_lock_until
    active = until is not None and until > now
    remaining = int((until - now).total_seconds()) if active else 0
    epoch_ms = (
        int(until.replace(tzinfo=timezone.utc).timestamp() * 1000) if until else None
    )
    return {
        "active": active,
        "ends_at": until.replace(tzinfo=timezone.utc).isoformat() if until else None,
        "ends_at_epoch_ms": epoch_ms,
        "remaining_seconds": max(0, remaining),
        "label": profile.focus_lock_label or "Focus",
        "allowed": _allowed(profile),
        "allowed_domains": _allowed_domains(profile),
    }


@router.get("/focus/lock")
def get_focus_lock(request: Request, db: Session = Depends(get_db)) -> dict:
    """The phone polls this to know whether to block apps right now."""
    user = resolve_request_user(request, db)
    set_user_scope(user.id)
    return _payload(ensure_profile(db))


@router.put("/focus/lock")
def set_focus_lock(
    payload: FocusLockUpdate,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    # Accept both the dashboard's session cookie and the paired device token
    # used by the extension popup's emergency stop button. A device token may
    # only *stop* a lock; starting one needs a signed-in browser session, so a
    # stolen extension token cannot trap the user in a focus block.
    session_user = session_user_from_request(request, db)
    user = session_user or resolve_request_user(request, db)
    if payload.active and session_user is None:
        raise HTTPException(
            status_code=403,
            detail="Device tokens can only stop focus mode.",
        )
    set_user_scope(user.id)
    profile = ensure_profile(db)
    if payload.active:
        profile.focus_lock_until = utcnow() + timedelta(
            minutes=max(1, payload.minutes)
        )
        profile.focus_lock_label = payload.label.strip() or "Focus"
    else:
        profile.focus_lock_until = None
        profile.focus_lock_label = ""
    db.commit()
    db.refresh(profile)
    audit(
        "focus.lock.start" if payload.active else "focus.lock.stop",
        actor="workspace",
        minutes=payload.minutes if payload.active else 0,
        label=payload.label if payload.active else None,
        allowed=len(_allowed(profile)),
        client=request.client.host if request.client else None,
    )
    return _payload(profile)


@router.get("/focus/stats")
def focus_stats(days: int = Query(30, ge=7, le=365)) -> dict:
    today = client_today()
    start = today - timedelta(days=days - 1)
    day_start = datetime.combine(start, time.min)
    day_end = datetime.combine(today + timedelta(days=1), time.min)

    # Pull sessions that could overlap the window: a block started the day
    # before `start` can still cross midnight into it, and a block started
    # today can spill past `today`. Slices outside [start, today] are clipped
    # below so totals, the daily series, hourly buckets and weekdays all
    # describe the requested window (and never count tomorrow's minutes).
    sessions_stmt = (
        select(FocusSession)
        .where(
            FocusSession.started_at >= day_start - timedelta(days=1),
            FocusSession.started_at < day_end,
        )
        .order_by(FocusSession.started_at)
    )
    stats_stmt = select(DailyStat).where(
        DailyStat.day >= start, DailyStat.day <= today
    )
    focus_days_stmt = select(DailyStat.day, DailyStat.focus_minutes).where(
        DailyStat.day <= today
    )
    sessions, stats, profile, focus_day_rows = gather(
        lambda session: session.scalars(sessions_stmt).all(),
        lambda session: session.scalars(stats_stmt).all(),
        lambda session: ensure_profile(session),
        lambda session: session.execute(focus_days_stmt).all(),
    )
    goal = profile.daily_focus_goal or 150

    by_day: dict[date, dict] = defaultdict(lambda: {"minutes": 0, "sessions": 0})
    by_technique: dict[str, dict] = defaultdict(
        lambda: {"sessions": 0, "minutes": 0}
    )
    by_hour = [0] * 24
    by_weekday = [0] * 7
    visible_sessions: list[FocusSession] = []
    total_minutes = 0
    for session in sessions:
        daily_parts = {
            day_key: minutes
            for day_key, minutes in focus_session_daily(
                session.started_at, session.minutes
            ).items()
            if start <= day_key <= today
        }
        hourly_parts = focus_session_hourly(
            session.started_at, session.minutes, start, today
        )
        if not daily_parts:
            continue
        visible_sessions.append(session)
        session_minutes = sum(daily_parts.values())
        total_minutes += session_minutes
        label = session.label or "Focus"
        by_technique[label]["sessions"] += 1
        by_technique[label]["minutes"] += session_minutes
        # Count the block on the day it started when that day actually has
        # minutes in the window; a tiny block whose whole rounded minute lands
        # after midnight belongs to the day with the minutes, not a zero-minute
        # start day (which otherwise inflated active_days).
        session_day = session.started_at.date()
        if session_day not in daily_parts:
            session_day = min(daily_parts)
        by_day[session_day]["sessions"] += 1
        for day_key, minutes in daily_parts.items():
            by_day[day_key]["minutes"] += minutes
        for (day_key, hour), minutes in hourly_parts.items():
            by_hour[hour] += minutes
            by_weekday[day_key.weekday()] += minutes

    active_days = len(by_day)
    best_day = max(by_day.items(), key=lambda item: item[1]["minutes"], default=None)
    recent = list(reversed(visible_sessions[-10:]))

    daily = [
        {
            "date": (start + timedelta(days=offset)).isoformat(),
            "label": (start + timedelta(days=offset)).strftime("%b %d"),
            "minutes": by_day.get(start + timedelta(days=offset), {}).get(
                "minutes", 0
            ),
            "sessions": by_day.get(start + timedelta(days=offset), {}).get(
                "sessions", 0
            ),
        }
        for offset in range(days)
    ]

    goal_days = {stat.day for stat in stats if stat.focus_minutes >= goal}
    # Streaks describe the habit beyond the selected window (and follow
    # the user's goal, not a separate 90-minute rule), so they are built
    # from the full history fetched in parallel above.
    focus_days = {row[0] for row in focus_day_rows if row[1] >= goal}

    return {
        "days": days,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "has_data": bool(visible_sessions or stats),
        "summary": {
            "total_minutes": total_minutes,
            "sessions": len(visible_sessions),
            "active_days": active_days,
            "avg_session_minutes": round_half_up(total_minutes / len(visible_sessions))
            if visible_sessions
            else 0,
            "avg_daily_minutes": round_half_up(total_minutes / days) if days else 0,
            "avg_active_day_minutes": round_half_up(total_minutes / active_days)
            if active_days
            else 0,
            "longest_session_minutes": max(
                (session.minutes for session in visible_sessions), default=0
            ),
            "best_day": {
                "date": best_day[0].isoformat(),
                "label": best_day[0].strftime("%b %d"),
                "minutes": best_day[1]["minutes"],
            }
            if best_day
            else None,
            "current_streak": current_streak(focus_days, today),
            "longest_streak": longest_streak(focus_days),
            "goal_minutes": goal,
            "goal_days": len(goal_days),
            "goal_completion_pct": round_half_up(len(goal_days) / days * 100)
            if days
            else 0,
        },
        "daily": daily,
        "techniques": [
            {
                "label": label,
                "sessions": value["sessions"],
                "minutes": value["minutes"],
                "share_pct": round_half_up(
                    value["minutes"] / max(1, total_minutes) * 100
                ),
            }
            for label, value in sorted(
                by_technique.items(),
                key=lambda item: item[1]["minutes"],
                reverse=True,
            )
        ],
        "hours": [{"hour": hour, "minutes": by_hour[hour]} for hour in range(24)],
        "weekdays": [
            {"day": WEEKDAYS[index], "minutes": by_weekday[index]}
            for index in range(7)
        ],
        "recent": [
            {
                "label": session.label,
                "minutes": session.minutes,
                "started_at": session.started_at.isoformat(),
            }
            for session in recent
        ],
    }
