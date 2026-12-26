from collections import defaultdict
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..rounding import round_half_up
from ..database import gather, get_db
from ..focus_split import (
    focus_package_set,
    focus_session_hourly,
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
from ..patterns import build_patterns
from ..timeutil import client_today

router = APIRouter(prefix="/api", tags=["report"])

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MINUTES_PER_DAY = 24 * 60


def _phone_minutes(stat: DailyStat) -> int:
    return stat.raw_screen_minutes or (stat.screen_minutes + stat.focus_app_minutes)


def _day_payload(day: date, stat: DailyStat | None) -> dict:
    return {
        "date": day.isoformat(),
        "label": day.strftime("%b %d"),
        "weekday": day.strftime("%a"),
        "phone": _phone_minutes(stat) if stat else 0,
        "screen": stat.screen_minutes if stat else 0,
        "focus": stat.focus_minutes if stat else 0,
        "reels": stat.reels if stat else 0,
        "opens": stat.opens if stat else 0,
    }


def _app_summary(app: dict | None, key: str) -> dict | None:
    if app is None:
        return None
    return {
        "package": app["package"],
        "app_name": app["app_name"],
        "category": app["category"],
        "value": app[key],
    }


@router.get("/report")
def daily_report(
    days: int = Query(30, ge=1, le=365),
    exclude_today: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> dict:
    """A plain-language report of what an average day looks like."""
    actual_today = client_today()
    today = actual_today - timedelta(days=1) if exclude_today else actual_today
    start = today - timedelta(days=days - 1)
    stats_stmt = select(DailyStat).where(
        DailyStat.day >= start, DailyStat.day <= today
    )
    usage_stmt = (
        select(AppUsage)
        .where(AppUsage.day >= start, AppUsage.day <= today)
        .order_by(AppUsage.day.desc())
    )
    sessions_stmt = select(AppSession).where(
        AppSession.day >= start, AppSession.day <= today
    )
    hourly_stmt = select(HourlyStat).where(
        HourlyStat.day >= start, HourlyStat.day <= today
    )

    profile, stats, usage, sessions, hourly, history = gather(
        lambda session: ensure_profile(session),
        lambda session: session.scalars(stats_stmt).all(),
        lambda session: session.scalars(usage_stmt).all(),
        lambda session: session.scalars(sessions_stmt).all(),
        lambda session: session.scalars(hourly_stmt).all(),
        # Streaks must describe the whole habit, not the selected window:
        # a 1-day "Today" report would otherwise report a maximum streak
        # of one day.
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
    allowed = focus_package_set(profile)
    all_active_days = {
        row[0]
        for row in history
        if (row[1] or (row[2] + row[3]) or (row[4] or 0) > 0)
    }

    by_day = {stat.day: stat for stat in stats}
    phone_days = {stat.day for stat in stats if _phone_minutes(stat) > 0}
    phone_days.update(row.day for row in usage if row.minutes > 0)
    focus_days = {stat.day for stat in stats if stat.focus_minutes > 0}
    tracked_days = len(phone_days | focus_days)
    # One denominator for the whole "average day" block, and it must count
    # every tracked day: a focus-timer-only user has phone_days = 0, and
    # max(1, 0) divided no total at all — reporting 30 days of focus as a
    # single average day.
    day_denom = max(1, tracked_days)

    total_phone = sum(_phone_minutes(stat) for stat in stats)
    total_screen = sum(stat.screen_minutes for stat in stats)
    total_focus = sum(stat.focus_minutes for stat in stats)
    total_focus_app = sum(stat.focus_app_minutes for stat in stats)
    total_reels = sum(row.reels for row in usage) or sum(stat.reels for stat in stats)
    total_opens = sum(row.opens for row in usage) or sum(stat.opens for stat in stats)
    total_touches = sum(row.touches for row in usage) or sum(
        stat.touches for stat in stats
    )
    total_app_minutes = sum(row.minutes for row in usage)

    avg_phone = round_half_up(total_phone / day_denom)
    avg_screen = round_half_up(total_screen / day_denom)
    # One denominator for the whole "average day" block: focus divided by
    # days-with-focus sat next to focus-app divided by days-with-phone, so
    # the Day page could claim "100m focus including 6m in focus apps".
    avg_focus = round_half_up(total_focus / day_denom)
    avg_focus_app = round_half_up(total_focus_app / day_denom)
    avg_reels = round_half_up(total_reels / day_denom)
    avg_opens = round_half_up(total_opens / day_denom)
    avg_touches = round_half_up(total_touches / day_denom)

    app_buckets: dict[str, dict] = {}
    for row in usage:
        bucket = app_buckets.setdefault(
            row.package,
            {
                "package": row.package,
                "app_name": row.app_name,
                "category": row.category,
                "minutes": 0,
                "opens": 0,
                "touches": 0,
                "reels": 0,
                "days": set(),
                "focus": is_focus_app(row.package, row.category, allowed),
            },
        )
        bucket["minutes"] += row.minutes
        bucket["opens"] += row.opens
        bucket["touches"] += row.touches
        bucket["reels"] += row.reels
        bucket["days"].add(row.day)

    sessions_by_package: dict[str, list[int]] = defaultdict(list)
    for session in sessions:
        sessions_by_package[session.package].append(session.minutes)

    apps = []
    for bucket in app_buckets.values():
        package_sessions = sessions_by_package.get(bucket["package"], [])
        apps.append(
            {
                "package": bucket["package"],
                "app_name": bucket["app_name"],
                "category": bucket["category"],
                "total_minutes": bucket["minutes"],
                "avg_minutes": round_half_up(bucket["minutes"] / day_denom),
                "share_pct": round_half_up(
                    bucket["minutes"] / max(1, total_app_minutes) * 100
                ),
                "total_opens": bucket["opens"],
                "avg_opens": round_half_up(bucket["opens"] / day_denom),
                "total_reels": bucket["reels"],
                "avg_reels": round_half_up(bucket["reels"] / day_denom),
                "total_touches": bucket["touches"],
                "active_days": len(bucket["days"]),
                "avg_session_minutes": round_half_up(
                    sum(package_sessions) / len(package_sessions)
                )
                if package_sessions
                else 0,
                "longest_session_minutes": max(package_sessions)
                if package_sessions
                else 0,
                "focus": bucket["focus"],
            }
        )
    apps.sort(key=lambda item: item["total_minutes"], reverse=True)

    category_buckets: dict[str, dict] = {}
    for app in apps:
        category = app["category"] or "Other"
        bucket = category_buckets.setdefault(
            category,
            {
                "category": category,
                "total_minutes": 0,
                "total_opens": 0,
                "total_reels": 0,
                "apps": [],
            },
        )
        bucket["total_minutes"] += app["total_minutes"]
        bucket["total_opens"] += app["total_opens"]
        bucket["total_reels"] += app["total_reels"]
        bucket["apps"].append(
            {
                "package": app["package"],
                "app_name": app["app_name"],
                "avg_minutes": app["avg_minutes"],
                "focus": app["focus"],
            }
        )
    categories = []
    for bucket in category_buckets.values():
        categories.append(
            {
                "category": bucket["category"],
                "total_minutes": bucket["total_minutes"],
                "avg_minutes": round_half_up(bucket["total_minutes"] / day_denom),
                "share_pct": round_half_up(
                    bucket["total_minutes"] / max(1, total_app_minutes) * 100
                ),
                "total_opens": bucket["total_opens"],
                "avg_opens": round_half_up(bucket["total_opens"] / day_denom),
                "total_reels": bucket["total_reels"],
                "avg_reels": round_half_up(bucket["total_reels"] / day_denom),
                "apps": sorted(
                    bucket["apps"],
                    key=lambda item: item["avg_minutes"],
                    reverse=True,
                ),
            }
        )
    categories.sort(key=lambda item: item["total_minutes"], reverse=True)

    weekday_phone: dict[int, list[int]] = defaultdict(list)
    weekday_screen: dict[int, list[int]] = defaultdict(list)
    weekday_focus: dict[int, list[int]] = defaultdict(list)
    for stat in stats:
        phone = _phone_minutes(stat)
        if phone > 0:
            weekday_phone[stat.day.weekday()].append(phone)
        if stat.screen_minutes > 0:
            weekday_screen[stat.day.weekday()].append(stat.screen_minutes)
        if stat.focus_minutes > 0:
            weekday_focus[stat.day.weekday()].append(stat.focus_minutes)

    weekdays = []
    for index, label in enumerate(WEEKDAYS):
        phones = weekday_phone[index]
        screens = weekday_screen[index]
        focuses = weekday_focus[index]
        weekdays.append(
            {
                "day": label,
                "avg_phone": round_half_up(sum(phones) / len(phones)) if phones else 0,
                "avg_screen": round_half_up(sum(screens) / len(screens)) if screens else 0,
                "avg_focus": round_half_up(sum(focuses) / len(focuses)) if focuses else 0,
            }
        )

    with_phone = [row for row in weekdays if row["avg_phone"] > 0]
    heaviest = max(with_phone, key=lambda row: row["avg_phone"]) if with_phone else None
    lightest = min(with_phone, key=lambda row: row["avg_phone"]) if with_phone else None

    hour_screen = [0] * 24
    hour_focus = [0] * 24
    hour_other = [0] * 24
    for bucket in hourly:
        hour_screen[bucket.hour] += bucket.screen_minutes
        # Focus minutes can legitimately exceed that hour's phone-screen
        # bucket: ingest carries a cross-midnight focus session into the next
        # day's hour with screen_minutes=0. Clamping it to screen_minutes
        # silently dropped those minutes from the hourly focus series.
        focus_minutes = max(0, bucket.focus_minutes)
        hour_focus[bucket.hour] += focus_minutes
        hour_other[bucket.hour] += max(
            0, bucket.screen_minutes - min(focus_minutes, bucket.screen_minutes)
        )
    # Manual focus-timer minutes are part of the focus total but never phone
    # screen time, so they lift the hourly focus series without touching the
    # phone/other split. Include a session that started the day before the
    # range and crossed midnight into it, and preserve whole-minute totals
    # when a block crosses hour boundaries on a non-zero second offset.
    hour_manual = [0] * 24
    manual_sessions = db.scalars(
        select(FocusSession).where(
            FocusSession.started_at >= datetime.combine(start, time.min) - timedelta(days=1),
            FocusSession.started_at
            < datetime.combine(today + timedelta(days=1), time.min),
        )
    ).all()
    for session in manual_sessions:
        for (session_day, hour), minutes in focus_session_hourly(
            session.started_at, session.minutes, start, today
        ).items():
            if start <= session_day <= today:
                hour_manual[hour] += minutes
    hours = [
        {
            "hour": hour,
            "avg_minutes": round_half_up(hour_screen[hour] / day_denom),
            "avg_focus": round_half_up(
                (hour_focus[hour] + hour_manual[hour]) / day_denom
            ),
            "avg_other": round_half_up(hour_other[hour] / day_denom),
            "total_minutes": hour_screen[hour],
        }
        for hour in range(24)
    ]
    peak_hour = (
        max(range(24), key=lambda hour: hour_screen[hour])
        if any(hour_screen)
        else None
    )
    peak_minutes = (
        round_half_up(hour_screen[peak_hour] / day_denom) if peak_hour is not None else 0
    )

    daily = [
        _day_payload(
            start + timedelta(days=offset),
            by_day.get(start + timedelta(days=offset)),
        )
        for offset in range(days)
    ]

    patterns = build_patterns(
        start=start,
        today=today,
        days=days,
        daily_minutes={stat.day: _phone_minutes(stat) for stat in stats},
        daily_focus={stat.day: stat.focus_minutes for stat in stats},
        hourly_minutes={(row.day, row.hour): row.screen_minutes for row in hourly},
        sessions=[
            (session.day, session.start, session.end, session.minutes)
            for session in sessions
        ],
        budget_minutes=profile.screen_budget if profile else 240,
        focus_goal_minutes=profile.daily_focus_goal if profile else 150,
        late_start=profile.late_night_start if profile else 22,
        late_end=profile.late_night_end if profile else 6,
        week_start=profile.week_start if profile else 0,
        all_active_days=all_active_days,
    )

    session_minutes = [session.minutes for session in sessions]
    max_reels = max(stats, key=lambda stat: stat.reels, default=None) if total_reels > 0 else None
    max_phone = max(stats, key=lambda stat: _phone_minutes(stat), default=None) if total_phone > 0 else None

    sessions_by_day: dict[date, list[AppSession]] = defaultdict(list)
    for session in sessions:
        sessions_by_day[session.day].append(session)

    def clock(minutes: int) -> str:
        minutes = max(0, min(1439, minutes))
        return f"{minutes // 60:02d}:{minutes % 60:02d}"

    first_open_minutes = [
        min(
            0
            if item.start.date() < day
            else item.start.hour * 60 + item.start.minute
            for item in rows
        )
        for day, rows in sessions_by_day.items()
        if rows
    ]
    last_close_minutes = [
        max(
            1440
            if item.end.date() > day
            else item.end.hour * 60 + item.end.minute
            for item in rows
        )
        for day, rows in sessions_by_day.items()
        if rows
    ]
    avg_first_open_minute = (
        round_half_up(sum(first_open_minutes) / len(first_open_minutes))
        if first_open_minutes
        else None
    )
    avg_last_close_minute = (
        round_half_up(sum(last_close_minutes) / len(last_close_minutes))
        if last_close_minutes
        else None
    )
    avg_sessions = round_half_up(len(sessions) / day_denom)

    packages_by_day: dict[date, set[str]] = defaultdict(set)
    for row in usage:
        packages_by_day[row.day].add(row.package)
    avg_apps_per_day = round_half_up(
        sum(len(packages) for packages in packages_by_day.values()) / day_denom
    )

    top_app = apps[0] if apps else None
    top_reel_app = (
        max(apps, key=lambda item: item["total_reels"])
        if total_reels > 0 and apps
        else None
    )
    top_open_app = (
        max(apps, key=lambda item: item["total_opens"])
        if total_opens > 0 and apps
        else None
    )
    top_category = categories[0] if categories else None

    summary = {
        "avg_phone_minutes": avg_phone,
        "total_phone_minutes": total_phone,
        "phone_share_pct": min(
            100, round_half_up(avg_phone / MINUTES_PER_DAY * 100)
        ),
        "avg_screen_minutes": avg_screen,
        "total_screen_minutes": total_screen,
        "avg_focus_minutes": avg_focus,
        "total_focus_minutes": total_focus,
        "avg_focus_app_minutes": avg_focus_app,
        "total_focus_app_minutes": total_focus_app,
        "avg_off_screen_minutes": max(0, MINUTES_PER_DAY - avg_phone),
        "avg_reels": avg_reels,
        "total_reels": total_reels,
        "avg_opens": avg_opens,
        "total_opens": total_opens,
        "avg_touches": avg_touches,
        "total_touches": total_touches,
        "avg_session_minutes": round_half_up(sum(session_minutes) / len(session_minutes))
        if session_minutes
        else 0,
        "longest_session_minutes": max(session_minutes) if session_minutes else 0,
        "total_sessions": len(session_minutes),
        "avg_sessions": avg_sessions,
        "sessions_per_day": avg_sessions,
        "avg_apps_per_day": avg_apps_per_day,
        "active_apps": len({row.package for row in usage}),
        "avg_first_open": clock(avg_first_open_minute)
        if avg_first_open_minute is not None
        else None,
        "avg_last_close": clock(avg_last_close_minute)
        if avg_last_close_minute is not None
        else None,
        "avg_first_open_minute": avg_first_open_minute,
        "avg_last_close_minute": avg_last_close_minute,
        "tracked_days": tracked_days,
        "period_days": days,
        "peak_hour": peak_hour,
        "peak_hour_minutes": peak_minutes,
        "heaviest_weekday": {
            "day": heaviest["day"],
            "avg_minutes": heaviest["avg_phone"],
        }
        if heaviest
        else None,
        "lightest_weekday": {
            "day": lightest["day"],
            "avg_minutes": lightest["avg_phone"],
        }
        if lightest
        else None,
        "top_app": _app_summary(top_app, "avg_minutes"),
        "top_reel_app": _app_summary(top_reel_app, "avg_reels"),
        "top_open_app": _app_summary(top_open_app, "avg_opens"),
        "top_category": {
            "category": top_category["category"],
            "avg_minutes": top_category["avg_minutes"],
            "share_pct": top_category["share_pct"],
        }
        if top_category
        else None,
        "max_reels_day": {
            "date": max_reels.day.isoformat(),
            "label": max_reels.day.strftime("%b %d"),
            "reels": max_reels.reels,
        }
        if max_reels
        else None,
        "max_phone_day": {
            "date": max_phone.day.isoformat(),
            "label": max_phone.day.strftime("%b %d"),
            "minutes": _phone_minutes(max_phone),
        }
        if max_phone
        else None,
    }

    return {
        "days": days,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "today": actual_today.isoformat(),
        "has_data": bool(
            usage
            or sessions
            or any(
                _phone_minutes(stat) > 0 or (stat.focus_minutes or 0) > 0
                for stat in stats
            )
        ),
        "tracked_days": tracked_days,
        "summary": summary,
        "patterns": patterns,
        "apps": apps,
        "categories": categories,
        "daily": daily,
        "hours": hours,
        "weekdays": weekdays,
    }
