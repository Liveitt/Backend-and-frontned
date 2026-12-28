from collections import defaultdict
from datetime import date, timedelta

from fastapi import APIRouter, Query
from sqlalchemy import select

from ..rounding import round_half_up
from ..database import gather
from ..focus_split import focus_package_set, hour_slices, is_focus_app
from ..models import AppSession, AppUsage, DailyStat, HourlyStat, Profile
from ..scope import ensure_profile
from ..patterns import build_patterns, late_hours
from ..scoring import current_streak, longest_streak
from ..timeutil import client_today

router = APIRouter(prefix="/api", tags=["insights"])


def _phone_minutes(stat: DailyStat) -> int:
    return stat.raw_screen_minutes or (stat.screen_minutes + stat.focus_app_minutes)


def _pct(current: int, previous: int) -> int | None:
    if previous <= 0:
        return 0 if current <= 0 else None
    return round_half_up((current - previous) / previous * 100)


def _delta(current: int, previous: int) -> int:
    return current - previous


def _clock(minutes: int) -> str:
    value = max(0, min(1439, minutes))
    return f"{value // 60:02d}:{value % 60:02d}"


def _duration(minutes: int) -> str:
    value = max(0, round_half_up(minutes))
    hours, rest = divmod(value, 60)
    if hours == 0:
        return f"{rest}m"
    return f"{hours}h {rest}m" if rest else f"{hours}h"


def _late_session_minutes(session: AppSession, late_set: set[int]) -> int:
    """Minutes of one session that fall inside the configured late window."""
    total = 0
    for _slice_day, hour, minutes in hour_slices(session.start, session.end):
        if hour in late_set:
            total += minutes
    return total


def _first_last_open(sessions: list[AppSession]) -> tuple[int | None, int | None]:
    by_day: dict[date, list[AppSession]] = defaultdict(list)
    for session in sessions:
        by_day[session.day].append(session)
    firsts = [
        min(
            0
            if item.start.date() < day
            else item.start.hour * 60 + item.start.minute
            for item in rows
        )
        for day, rows in by_day.items()
    ]
    lasts = [
        max(
            1440
            if item.end.date() > day
            else item.end.hour * 60 + item.end.minute
            for item in rows
        )
        for day, rows in by_day.items()
    ]
    avg_first = round_half_up(sum(firsts) / len(firsts)) if firsts else None
    avg_last = round_half_up(sum(lasts) / len(lasts)) if lasts else None
    return avg_first, avg_last


def _app_buckets(usage: list[AppUsage]) -> dict[str, dict]:
    buckets: dict[str, dict] = {}
    for row in usage:
        bucket = buckets.setdefault(
            row.package,
            {
                "package": row.package,
                "app_name": row.app_name,
                "category": row.category,
                "minutes": 0,
                "opens": 0,
                "reels": 0,
                "days": set(),
            },
        )
        bucket["minutes"] += row.minutes
        bucket["opens"] += row.opens
        bucket["reels"] += row.reels
        bucket["days"].add(row.day)
    return buckets


def _late_apps(
    sessions: list[AppSession],
    late_set: set[int],
    late_start: int = 22,
    late_end: int = 6,
    *,
    start: date | None = None,
) -> list[dict]:
    buckets: dict[str, dict] = {}
    wraps = late_end <= late_start
    for session in sessions:
        minutes = _late_session_minutes(session, late_set)
        if minutes <= 0:
            continue
        bucket = buckets.setdefault(
            session.package,
            {
                "package": session.package,
                "app_name": session.app_name,
                "minutes": 0,
                "nights": set(),
            },
        )
        bucket["minutes"] += minutes
        # Attribute the session to the night of its first late minute.
        night_day = None
        cursor = session.start
        while cursor < session.end:
            boundary = (
                cursor.replace(minute=0, second=0, microsecond=0)
                + timedelta(hours=1)
            )
            slice_end = min(session.end, boundary)
            if cursor.hour in late_set:
                night_day = (
                    cursor.date() - timedelta(days=1)
                    if wraps and cursor.hour < late_end
                    else cursor.date()
                )
                break
            cursor = slice_end
        resolved = night_day or session.day
        if start is None or resolved >= start:
            bucket["nights"].add(resolved)
    rows = [
        {
            "package": bucket["package"],
            "app_name": bucket["app_name"],
            "minutes": bucket["minutes"],
            "nights": len(bucket["nights"]),
        }
        for bucket in buckets.values()
    ]
    rows.sort(key=lambda item: item["minutes"], reverse=True)
    return rows[:5]


@router.get("/insights")
def insights(
    days: int = Query(7, ge=7, le=90),
) -> dict:
    today = client_today()
    start = today - timedelta(days=days - 1)
    previous_end = start - timedelta(days=1)
    previous_start = previous_end - timedelta(days=days - 1)

    daily_stmt = select(DailyStat).where(
        DailyStat.day >= start, DailyStat.day <= today
    )
    previous_daily_stmt = select(DailyStat).where(
        DailyStat.day >= previous_start, DailyStat.day <= previous_end
    )
    usage_stmt = (
        select(AppUsage)
        .where(AppUsage.day >= start, AppUsage.day <= today)
        .order_by(AppUsage.day.desc())
    )
    previous_usage_stmt = (
        select(AppUsage)
        .where(
            AppUsage.day >= previous_start, AppUsage.day <= previous_end
        )
        .order_by(AppUsage.day.desc())
    )
    session_stmt = select(AppSession).where(
        AppSession.day >= start, AppSession.day <= today
    )
    hourly_stmt = select(HourlyStat).where(
        HourlyStat.day >= start, HourlyStat.day <= today
    )
    previous_hourly_stmt = select(HourlyStat).where(
        HourlyStat.day >= previous_start, HourlyStat.day <= previous_end
    )
    all_days_stmt = select(
        DailyStat.day,
        DailyStat.focus_minutes,
        DailyStat.screen_minutes,
        DailyStat.focus_app_minutes,
        DailyStat.raw_screen_minutes,
    ).where(DailyStat.day <= today)

    (
        profile,
        stats,
        previous_stats,
        usage,
        previous_usage,
        sessions,
        hourly,
        previous_hourly,
        all_days,
    ) = gather(
        lambda session: ensure_profile(session),
        lambda session: session.scalars(daily_stmt).all(),
        lambda session: session.scalars(previous_daily_stmt).all(),
        lambda session: session.scalars(usage_stmt).all(),
        lambda session: session.scalars(previous_usage_stmt).all(),
        lambda session: session.scalars(session_stmt).all(),
        lambda session: session.scalars(hourly_stmt).all(),
        lambda session: session.scalars(previous_hourly_stmt).all(),
        lambda session: session.execute(all_days_stmt).all(),
    )
    allowed = focus_package_set(profile)
    budget = profile.screen_budget if profile else 240
    goal = profile.daily_focus_goal if profile else 150
    late_start = profile.late_night_start if profile else 22
    late_end = profile.late_night_end if profile else 6
    late_order = late_hours(late_start, late_end)
    late_set = set(late_order)
    late_label = f"{late_start:02d}:00–{late_end:02d}:00"

    stats_by_day = {row.day: row for row in stats}
    previous_stats_by_day = {row.day: row for row in previous_stats}
    # The streak tracks the user's own focus goal — the same number the
    # "Goal days" stat uses — instead of a separate hardcoded 90 minutes
    # that could contradict it on the same card.
    focus_days = {row.day for row in all_days if row.focus_minutes >= goal}
    budget_days = {
        row.day
        for row in all_days
        if 0
        < (row.raw_screen_minutes or (row.screen_minutes + row.focus_app_minutes))
        <= budget
    }

    # Hourly buckets are reported in local clock hours. Keep the configured
    # window order so a chart reads like a night rather than a split day.
    hour_minutes = {hour: 0 for hour in late_order}
    previous_hour_minutes = {hour: 0 for hour in late_order}
    late_night_days: set[date] = set()
    previous_late_night_days: set[date] = set()
    wraps = late_end <= late_start
    for row in hourly:
        if row.hour in hour_minutes:
            hour_minutes[row.hour] += row.screen_minutes
            if row.screen_minutes > 0:
                night_day = (
                    row.day - timedelta(days=1)
                    if wraps and row.hour < late_end
                    else row.day
                )
                if night_day >= start:
                    late_night_days.add(night_day)
    for row in previous_hourly:
        if row.hour in previous_hour_minutes:
            previous_hour_minutes[row.hour] += row.screen_minutes
            if row.screen_minutes > 0:
                night_day = (
                    row.day - timedelta(days=1)
                    if wraps and row.hour < late_end
                    else row.day
                )
                if night_day >= previous_start:
                    previous_late_night_days.add(night_day)

    late_total = sum(hour_minutes.values())
    previous_late_total = sum(previous_hour_minutes.values())

    current_buckets = _app_buckets(usage)
    previous_buckets = _app_buckets(previous_usage)
    sessions_by_package: dict[str, list[AppSession]] = defaultdict(list)
    for session in sessions:
        sessions_by_package[session.package].append(session)

    current_total = sum(bucket["minutes"] for bucket in current_buckets.values())
    apps = []
    for package in set(current_buckets) | set(previous_buckets):
        current = current_buckets.get(package)
        previous = previous_buckets.get(package)
        source = current or previous
        if source is None:
            continue
        current_minutes = current["minutes"] if current else 0
        previous_minutes = previous["minutes"] if previous else 0
        package_sessions = sessions_by_package.get(package, [])
        package_minutes = [item.minutes for item in package_sessions]
        apps.append(
            {
                "package": package,
                "app_name": source["app_name"],
                "category": source["category"],
                "focus": is_focus_app(package, source["category"], allowed),
                "minutes": current_minutes,
                "previous_minutes": previous_minutes,
                "delta_minutes": _delta(current_minutes, previous_minutes),
                "delta_pct": _pct(current_minutes, previous_minutes),
                "daily_avg_minutes": round_half_up(current_minutes / days),
                "previous_daily_avg_minutes": round_half_up(previous_minutes / days),
                "opens": current["opens"] if current else 0,
                "previous_opens": previous["opens"] if previous else 0,
                "reels": current["reels"] if current else 0,
                "previous_reels": previous["reels"] if previous else 0,
                "active_days": len(current["days"]) if current else 0,
                "share_pct": round_half_up(
                    current_minutes / max(1, current_total) * 100
                ),
                "avg_session_minutes": round_half_up(
                    sum(package_minutes) / len(package_minutes)
                )
                if package_minutes
                else 0,
                "longest_session_minutes": max(package_minutes)
                if package_minutes
                else 0,
            }
        )
    apps.sort(key=lambda item: abs(item["delta_minutes"]), reverse=True)

    category_totals: dict[str, dict] = {}
    for app in apps:
        category = app["category"] or "Other"
        bucket = category_totals.setdefault(
            category,
            {"category": category, "minutes": 0, "previous_minutes": 0},
        )
        bucket["minutes"] += app["minutes"]
        bucket["previous_minutes"] += app["previous_minutes"]
    categories = []
    for bucket in category_totals.values():
        categories.append(
            {
                "category": bucket["category"],
                "minutes": bucket["minutes"],
                "previous_minutes": bucket["previous_minutes"],
                "delta_minutes": _delta(
                    bucket["minutes"], bucket["previous_minutes"]
                ),
                "delta_pct": _pct(bucket["minutes"], bucket["previous_minutes"]),
                "share_pct": round_half_up(
                    bucket["minutes"] / max(1, current_total) * 100
                ),
            }
        )
    categories.sort(key=lambda item: abs(item["delta_minutes"]), reverse=True)

    daily = []
    for offset in range(days):
        day = start + timedelta(days=offset)
        previous_day = previous_start + timedelta(days=offset)
        stat = stats_by_day.get(day)
        previous_stat = previous_stats_by_day.get(previous_day)
        daily.append(
            {
                "date": day.isoformat(),
                "previous_date": previous_day.isoformat(),
                "label": day.strftime("%b %d"),
                "previous_label": previous_day.strftime("%b %d"),
                "phone": _phone_minutes(stat) if stat else 0,
                "previous_phone": _phone_minutes(previous_stat)
                if previous_stat
                else 0,
                "focus": stat.focus_minutes if stat else 0,
                "previous_focus": previous_stat.focus_minutes
                if previous_stat
                else 0,
                "reels": stat.reels if stat else 0,
                "previous_reels": previous_stat.reels if previous_stat else 0,
                "opens": stat.opens if stat else 0,
                "previous_opens": previous_stat.opens if previous_stat else 0,
                "late_night": sum(
                    row.screen_minutes
                    for row in hourly
                    if row.day == day and row.hour in late_set
                ),
            }
        )

    phone = sum(_phone_minutes(stat) for stat in stats)
    previous_phone = sum(_phone_minutes(stat) for stat in previous_stats)
    focus = sum(stat.focus_minutes for stat in stats)
    previous_focus = sum(stat.focus_minutes for stat in previous_stats)
    screen = sum(stat.screen_minutes for stat in stats)
    previous_screen = sum(stat.screen_minutes for stat in previous_stats)
    reels = sum(stat.reels for stat in stats)
    previous_reels = sum(stat.reels for stat in previous_stats)
    opens = sum(stat.opens for stat in stats)
    previous_opens = sum(stat.opens for stat in previous_stats)
    scores = [stat.score for stat in stats if stat.score > 0]
    previous_scores = [stat.score for stat in previous_stats if stat.score > 0]
    score = round_half_up(sum(scores) / len(scores)) if scores else 0
    previous_score = (
        round_half_up(sum(previous_scores) / len(previous_scores))
        if previous_scores
        else 0
    )

    longest_session = max(sessions, key=lambda item: item.minutes, default=None)
    avg_first, avg_last = _first_last_open(sessions)
    under_budget_days = sum(
        1
        for stat in stats
        if 0 < _phone_minutes(stat) <= budget
    )
    over_budget_days = sum(1 for stat in stats if _phone_minutes(stat) > budget)

    top_riser = max(
        (app for app in apps if app["delta_minutes"] >= days),
        key=lambda app: app["delta_minutes"],
        default=None,
    )
    top_faller = min(
        (app for app in apps if app["delta_minutes"] <= -days),
        key=lambda app: app["delta_minutes"],
        default=None,
    )
    best_day = max(
        (stat for stat in stats if stat.focus_minutes > 0),
        key=lambda stat: stat.focus_minutes,
        default=None,
    )

    insights_list: list[dict] = []
    if top_riser:
        insights_list.append(
            {
                "kind": "warning",
                "title": f"{top_riser['app_name']} is climbing",
                "detail": (
                    f"Up {round_half_up(top_riser['delta_minutes'] / days, 1)} "
                    f"min/day vs the previous {days} days."
                ),
            }
        )
    if top_faller:
        insights_list.append(
            {
                "kind": "win",
                "title": f"{top_faller['app_name']} is cooling down",
                "detail": (
                    f"You are spending {round_half_up(abs(top_faller['delta_minutes']) / days, 1)} "
                    "min/day less than last period."
                ),
            }
        )
    if late_night_days:
        insights_list.append(
            {
                "kind": "warning",
                "title": "Late-night screen time",
                "detail": (
                    f"You used your phone between {late_label} on "
                    f"{len(late_night_days)} of {days} nights — "
                    f"{round_half_up(late_total / 60, 1)}h in total."
                ),
            }
        )
    if score and previous_score and score != previous_score:
        direction = "up" if score >= previous_score else "down"
        change = abs(score - previous_score)
        insights_list.append(
            {
                "kind": "win" if score >= previous_score else "warning",
                "title": (
                    f"Focus score is {direction} {change} "
                    f"point{'s' if change != 1 else ''}"
                ),
                "detail": (
                    f"{score}/100 this period vs {previous_score}/100 "
                    "in the previous period."
                ),
            }
        )
    if previous_phone and phone != previous_phone:
        lower = phone < previous_phone
        change_hours = round_half_up(abs(phone - previous_phone) / 60, 1)
        if change_hours >= 0.1:
            insights_list.append(
                {
                    "kind": "win" if lower else "warning",
                    "title": (
                        "Phone time is down"
                        if lower
                        else "Phone time is higher than last period"
                    ),
                    "detail": (
                        f"{change_hours}h {'less' if lower else 'more'} than the "
                        f"previous {days} days."
                    ),
                }
            )
    if under_budget_days:
        insights_list.append(
            {
                "kind": "win",
                "title": f"{under_budget_days} day{'s' if under_budget_days != 1 else ''} under budget",
                "detail": (
                    f"Your phone budget is {_duration(budget)} and "
                    f"{over_budget_days} day{'s' if over_budget_days != 1 else ''} went over."
                ),
            }
        )
    if best_day:
        insights_list.append(
            {
                "kind": "info",
                "title": f"{best_day.day.strftime('%A')} was your focus peak",
                "detail": f"{round_half_up(best_day.focus_minutes / 60, 1)}h of focus on {best_day.day.strftime('%b %d')}.",
            }
        )

    # Reuse the rows already fetched for ``all_days`` instead of running the
    # same history query a second time on every insights request.
    # Columns of all_days_stmt: day, focus, screen, focus_app, raw_screen.
    all_active_days = {
        row[0]
        for row in all_days
        if ((row[4] or 0) > 0 or (row[2] or 0) + (row[3] or 0) > 0 or (row[1] or 0) > 0)
    }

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
        budget_minutes=budget,
        focus_goal_minutes=goal,
        late_start=profile.late_night_start if profile else 22,
        late_end=profile.late_night_end if profile else 6,
        week_start=profile.week_start if profile else 0,
        all_active_days=all_active_days,
    )

    return {
        "days": days,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "previous_start": previous_start.isoformat(),
        "previous_end": previous_end.isoformat(),
        "has_data": bool(
            usage
            or sessions
            or any(
                (stat.raw_screen_minutes or 0) > 0
                or (stat.screen_minutes or 0) > 0
                or (stat.focus_app_minutes or 0) > 0
                or (stat.focus_minutes or 0) > 0
                for stat in stats
            )
        ),
        "summary": {
            "score": score,
            "previous_score": previous_score,
            "score_delta": _delta(score, previous_score),
            "score_delta_pct": _pct(score, previous_score),
            "phone_minutes": phone,
            "previous_phone_minutes": previous_phone,
            "phone_delta_minutes": _delta(phone, previous_phone),
            "phone_delta_pct": _pct(phone, previous_phone),
            "phone_daily_avg": round_half_up(phone / days),
            "previous_phone_daily_avg": round_half_up(previous_phone / days),
            "focus_minutes": focus,
            "previous_focus_minutes": previous_focus,
            "focus_delta_minutes": _delta(focus, previous_focus),
            "focus_delta_pct": _pct(focus, previous_focus),
            "focus_ratio_pct": min(
                100, round_half_up(focus / max(1, focus + screen) * 100)
            ),
            "previous_focus_ratio_pct": min(
                100,
                round_half_up(
                    previous_focus
                    / max(1, previous_focus + previous_screen)
                    * 100
                ),
            ),
            "screen_minutes": screen,
            "previous_screen_minutes": previous_screen,
            "screen_delta_pct": _pct(screen, previous_screen),
            "reels": reels,
            "previous_reels": previous_reels,
            "reels_delta_pct": _pct(reels, previous_reels),
            "opens": opens,
            "previous_opens": previous_opens,
            "opens_delta_pct": _pct(opens, previous_opens),
            "late_night_minutes": late_total,
            "previous_late_night_minutes": previous_late_total,
            "late_night_delta_pct": _pct(late_total, previous_late_total),
            "late_night_nights": len(late_night_days),
            "previous_late_night_nights": len(previous_late_night_days),
            "longest_session_minutes": longest_session.minutes
            if longest_session
            else 0,
            "longest_session_app": longest_session.app_name
            if longest_session
            else None,
            "longest_session_package": longest_session.package
            if longest_session
            else None,
            "longest_session_date": longest_session.day.isoformat()
            if longest_session
            else None,
        },
        "daily": daily,
        "apps": apps,
        "categories": categories,
        "patterns": patterns,
        "late_night": {
            "label": late_label,
            "hours": [
                {
                    "hour": hour,
                    "minutes": hour_minutes[hour],
                    "previous_minutes": previous_hour_minutes[hour],
                }
                for hour in late_order
            ],
            "apps": _late_apps(
                sessions, late_set, late_start, late_end, start=start
            ),
        },
        "habits": {
            "screen_budget": budget,
            "under_budget_days": under_budget_days,
            "over_budget_days": over_budget_days,
            "current_focus_streak": current_streak(focus_days, today),
            "longest_focus_streak": longest_streak(focus_days),
            "current_budget_streak": current_streak(budget_days, today),
            "avg_first_open": _clock(avg_first) if avg_first is not None else None,
            "avg_last_close": _clock(avg_last) if avg_last is not None else None,
        },
        "insights": insights_list[:6],
    }
