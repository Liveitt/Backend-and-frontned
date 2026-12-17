import json
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..rounding import round_half_up
from ..core.audit import audit
from ..database import get_db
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


class FocusLockUpdate(BaseModel):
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
    if payload.active and session_user is None:
        raise HTTPException(
            status_code=403,
            detail="Device tokens can only stop focus mode.",
        )
    user = session_user or resolve_request_user(request, db)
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
def focus_stats(
    days: int = Query(30, ge=7, le=365),
    db: Session = Depends(get_db),
) -> dict:
    today = client_today()
    start = today - timedelta(days=days - 1)
    day_start = datetime.combine(start, time.min)
    day_end = datetime.combine(today + timedelta(days=1), time.min)

    sessions = db.scalars(
        select(FocusSession)
        .where(FocusSession.started_at >= day_start, FocusSession.started_at < day_end)
        .order_by(FocusSession.started_at)
    ).all()
    stats = db.scalars(
        select(DailyStat).where(DailyStat.day >= start, DailyStat.day <= today)
    ).all()
    profile = ensure_profile(db)
    goal = profile.daily_focus_goal or 150

    by_day: dict[date, dict] = defaultdict(lambda: {"minutes": 0, "sessions": 0})
    by_technique: dict[str, dict] = defaultdict(
        lambda: {"sessions": 0, "minutes": 0}
    )
    by_hour = [0] * 24
    by_weekday = [0] * 7
    for session in sessions:
        day = session.started_at.date()
        by_day[day]["sessions"] += 1
        label = session.label or "Focus"
        by_technique[label]["sessions"] += 1
        by_technique[label]["minutes"] += session.minutes
        # Slice the block across the hours (and week days) it actually
        # spanned: crediting the whole thing to the start hour made a
        # 120-minute block started at 13:59 read as a 13:00-only hour.
        cursor = session.started_at
        block_end = cursor + timedelta(minutes=session.minutes)
        per_day_seconds: dict[date, float] = defaultdict(float)
        while cursor < block_end:
            boundary = (
                cursor.replace(minute=0, second=0, microsecond=0)
                + timedelta(hours=1)
            )
            slice_end = min(block_end, boundary)
            seconds = (slice_end - cursor).total_seconds()
            spanned = int(seconds // 60)
            per_day_seconds[cursor.date()] += seconds
            by_hour[cursor.hour] += spanned
            by_weekday[cursor.date().weekday()] += spanned
            cursor = slice_end
        # Split the session's rounded minutes across the days it touched,
        # keeping sum(daily) equal to total_minutes.
        parts = {
            day_key: int(seconds // 60)
            for day_key, seconds in per_day_seconds.items()
        }
        diff = session.minutes - sum(parts.values())
        if diff and parts:
            last_key = max(parts)
            parts[last_key] += diff
        for day_key, minutes in parts.items():
            by_day[day_key]["minutes"] += minutes

    total_minutes = sum(session.minutes for session in sessions)
    active_days = len(by_day)
    best_day = max(by_day.items(), key=lambda item: item[1]["minutes"], default=None)
    recent = list(reversed(sessions[-10:]))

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
    # from the full history instead of the rows inside `days`.
    focus_days = {
        row[0]
        for row in db.execute(
            select(DailyStat.day, DailyStat.focus_minutes).where(
                DailyStat.day <= today
            )
        ).all()
        if row[1] >= goal
    }

    return {
        "days": days,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "has_data": bool(sessions or stats),
        "summary": {
            "total_minutes": total_minutes,
            "sessions": len(sessions),
            "active_days": active_days,
            "avg_session_minutes": round_half_up(total_minutes / len(sessions))
            if sessions
            else 0,
            "avg_daily_minutes": round_half_up(total_minutes / days) if days else 0,
            "avg_active_day_minutes": round_half_up(total_minutes / active_days)
            if active_days
            else 0,
            "longest_session_minutes": max(
                (session.minutes for session in sessions), default=0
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
