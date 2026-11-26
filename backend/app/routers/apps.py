from collections import defaultdict
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..focus_split import focus_package_set, is_focus_app
from ..models import AppSession, AppUsage, Profile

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
        "avg_session_minutes": round(sum(minutes) / len(minutes)),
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
    summary = _session_summary(sessions.get(package, []))
    return {
        "package": package,
        "app_name": source.app_name,
        "category": source.category,
        "minutes": minutes,
        "share": round(minutes / max(1, total) * 100),
        "avg_session_minutes": summary["avg_session_minutes"],
        "opens": sum(
            row.opens for row in usage if row.package == package and row.day >= cutoff
        ),
    }


@router.get("/apps")
def apps_overview(
    days: int = Query(30, ge=1, le=365),
    db: Session = Depends(get_db),
) -> dict:
    today = date.today()
    start = today - timedelta(days=days - 1)
    profile = db.get(Profile, 1)
    allowed = focus_package_set(profile)

    usage = db.scalars(
        select(AppUsage).where(AppUsage.day >= start, AppUsage.day <= today)
    ).all()
    session_rows = db.scalars(
        select(AppSession).where(AppSession.day >= start, AppSession.day <= today)
    ).all()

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
        bucket["daily_avg_minutes"] = round(bucket["minutes"] / days)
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
            "week": _popular(usage, sessions_by_package, today, 7),
            "month": _popular(usage, sessions_by_package, today, 30),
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
    db: Session,
    days: int,
    package: str | None = None,
) -> dict:
    today = date.today()
    start = today - timedelta(days=days - 1)

    usage_stmt = select(AppUsage).where(
        AppUsage.day >= start, AppUsage.day <= today
    )
    session_stmt = select(AppSession).where(
        AppSession.day >= start, AppSession.day <= today
    )
    if package:
        usage_stmt = usage_stmt.where(AppUsage.package == package)
        session_stmt = session_stmt.where(AppSession.package == package)

    usage = db.scalars(usage_stmt).all()
    sessions = db.scalars(session_stmt).all()

    if package and not usage and not sessions:
        raise HTTPException(status_code=404, detail="No usage recorded for this app")

    daily_by_day: dict[date, dict] = {}
    for row in usage:
        bucket = daily_by_day.setdefault(row.day, {"minutes": 0, "opens": 0})
        bucket["minutes"] += row.minutes
        bucket["opens"] += row.opens

    daily = []
    for offset in range(days):
        day = start + timedelta(days=offset)
        row = daily_by_day.get(day)
        daily.append(
            {
                "date": day.isoformat(),
                "label": day.strftime("%b %d"),
                "minutes": row["minutes"] if row else 0,
                "opens": row["opens"] if row else 0,
            }
        )

    hourly_minutes = [0] * 24
    hourly_opens = [0] * 24
    for session in sessions:
        hourly_opens[session.start.hour] += 1
        cursor = session.start
        while cursor < session.end:
            boundary = cursor.replace(minute=0, second=0, microsecond=0) + timedelta(
                hours=1
            )
            slice_end = min(session.end, boundary)
            hourly_minutes[cursor.hour] += int(
                (slice_end - cursor).total_seconds() // 60
            )
            cursor = slice_end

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
        max(range(24), key=lambda hour: hourly_minutes[hour]) if sessions else 0
    )
    last_closed = max((session.end for session in sessions), default=None)
    first_opened = min((session.start for session in sessions), default=None)
    recent = sorted(sessions, key=lambda session: session.start, reverse=True)[:12]
    source = usage[0] if usage else (sessions[0] if sessions else None)
    app_count = len({row.package for row in usage})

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
            "daily_avg_minutes": round(total_minutes / days),
            "opens": sum(row.opens for row in usage),
            "touches": sum(row.touches for row in usage),
            "reels": sum(row.reels for row in usage),
            "avg_session_minutes": round(sum(session_minutes) / len(session_minutes))
            if session_minutes
            else 0,
            "longest_session_minutes": max(session_minutes) if session_minutes else 0,
            "session_count": len(sessions),
            "last_closed": last_closed.isoformat() if last_closed else None,
            "first_opened": first_opened.isoformat() if first_opened else None,
            "peak_hour": peak_hour,
            "apps": app_count if package is None else (1 if usage or sessions else 0),
        },
        "daily": daily,
        "hourly": hourly,
        "weekdays": weekdays,
        "durations": durations,
        "sessions": [
            {
                "start": session.start.isoformat(),
                "end": session.end.isoformat(),
                "minutes": session.minutes,
                "app_name": session.app_name,
            }
            for session in recent
        ],
    }


@router.get("/usage/analysis")
def usage_analysis(
    days: int = Query(30, ge=1, le=365),
    db: Session = Depends(get_db),
) -> dict:
    """Aggregate analysis across every app for the Activity overview."""
    return _build_analysis(db, days)


@router.get("/apps/{package}/analysis")
def app_analysis(
    package: str,
    days: int = Query(30, ge=1, le=365),
    db: Session = Depends(get_db),
) -> dict:
    return _build_analysis(db, days, package)
