from collections import defaultdict
from .rounding import round_half_up
from .focus_split import hour_slices
from datetime import date, datetime, timedelta
from statistics import median

from .scoring import current_streak, longest_streak

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _clock(minutes: int | None) -> str | None:
    if minutes is None:
        return None
    value = max(0, min(1439, minutes))
    return f"{value // 60:02d}:{value % 60:02d}"


def _label(day: date) -> str:
    return day.strftime("%b %d")


def late_hours(start: int, end: int) -> list[int]:
    """Hours inside the late-night window ``[start, end)``, wrapping midnight.

    The UI labels the window ``22:00–06:00``, so hour 6 belongs to the
    *next* window and must not be counted here — the old inclusive loop
    added it back and made the window one hour longer than advertised.
    ``start == end`` is an empty window: the profile accepts any 0-23
    pair, and treating equality as "all day" turned every hour into
    late night.
    """
    if start == end:
        return []
    hours: list[int] = []
    hour = start % 24
    while hour != end % 24:
        hours.append(hour)
        hour = (hour + 1) % 24
    return hours


def _session_hourly(
    sessions: list[tuple[date, datetime, datetime, int]],
) -> dict[tuple[date, int], int]:
    hourly: dict[tuple[date, int], int] = defaultdict(int)
    for _day, start, end, _minutes in sessions:
        # Bucket by the slice's own date: a session crossing midnight must
        # not credit its after-midnight minutes to the day it started. The
        # helper keeps the leftover minute so hour buckets sum to the block.
        for slice_day, hour, minutes in hour_slices(start, end):
            hourly[(slice_day, hour)] += minutes
    return hourly


def build_patterns(
    *,
    start: date,
    today: date,
    days: int,
    daily_minutes: dict[date, int],
    daily_focus: dict[date, int] | None = None,
    hourly_minutes: dict[tuple[date, int], int] | None = None,
    sessions: list[tuple[date, datetime, datetime, int]] | None = None,
    budget_minutes: int = 0,
    focus_goal_minutes: int = 0,
    late_start: int = 22,
    late_end: int = 6,
    week_start: int = 0,
    all_active_days: set[date] | None = None,
) -> dict:
    """Build the shared rhythm block used by Home, Insights, reports and apps.

    Every caller can pass either already-aggregated hourly rows or raw sessions.
    Sessions are sliced into hour buckets when hourly data isn't available.
    ``all_active_days`` lets a caller supply every active day in history so
    the streaks are not silently capped by the selected window (a 7-day
    range can never report a streak longer than 7).
    """
    period = [start + timedelta(days=offset) for offset in range(days)]
    period_set = set(period)
    values = [max(0, daily_minutes.get(day, 0)) for day in period]
    focus_map = daily_focus or {}
    active = [day for day in period if daily_minutes.get(day, 0) > 0]
    focus_active = [day for day in period if focus_map.get(day, 0) > 0]
    # A day with only focus-timer time still counts as an active habit day
    # (and keeps streaks/goal days in step with the focus stats); phone
    # averages still divide by phone-active days only.
    habit_active = [
        day
        for day in period
        if day in set(active) | set(focus_active)
        or (all_active_days is not None and day in all_active_days)
    ]
    active_count = len(habit_active)
    phone_active_count = len(active)
    total = sum(values)
    hourly = hourly_minutes or {}
    if not hourly and sessions:
        hourly = _session_hourly(sessions)

    weekday_counts = [0] * 7
    weekday_values: dict[int, list[int]] = defaultdict(list)
    weekend_values: list[int] = []
    for day, value in zip(period, values):
        weekday_counts[day.weekday()] += 1
        if value > 0:
            weekday_values[day.weekday()].append(value)
            if day.weekday() >= 5:
                weekend_values.append(value)

    weekday_avg = [
        round_half_up(sum(weekday_values[index]) / len(weekday_values[index]))
        if weekday_values[index]
        else 0
        for index in range(7)
    ]
    weekend_avg = (
        round_half_up(sum(weekend_values) / len(weekend_values)) if weekend_values else 0
    )
    weekday_active = sum(
        len(weekday_values[index]) for index in range(5)
    )
    weekend_active = sum(
        len(weekday_values[index]) for index in range(5, 7)
    )
    weekday_only = [
        value for day, value in zip(period, values) if day.weekday() < 5 and value > 0
    ]
    weekday_only_avg = (
        round_half_up(sum(weekday_only) / len(weekday_only)) if weekday_only else 0
    )
    peak_weekday_index = max(range(7), key=lambda index: weekday_avg[index])
    peak_weekday = (
        {"day": WEEKDAYS[peak_weekday_index], "avg_minutes": weekday_avg[peak_weekday_index]}
        if weekday_avg[peak_weekday_index] > 0
        else None
    )

    # Consistency: 100 means every day in the period matched the average.
    if not values or active_count == 0:
        consistency = 0
    else:
        mean = total / len(values)
        variance = sum((value - mean) ** 2 for value in values) / len(values)
        deviation = variance**0.5
        consistency = max(
            0, min(100, round_half_up(100 - (deviation / mean) * 100))
        ) if mean else 0

    grid: list[list[int]] = [[0 for _ in range(24)] for _ in range(7)]
    for (day, hour), minutes in hourly.items():
        if day in period_set:
            grid[day.weekday()][hour] += minutes
    weekday_hours = [
        [
            round_half_up(grid[index][hour] / max(1, weekday_counts[index]))
            for hour in range(24)
        ]
        for index in range(7)
    ]
    hour_totals = [
        sum(grid[index][hour] for index in range(7)) for hour in range(24)
    ]
    peaks = sorted(range(24), key=lambda hour: hour_totals[hour], reverse=True)[:3]
    peak_hours = [
        {
            "hour": hour,
            "minutes": hour_totals[hour],
            "avg_minutes": round_half_up(hour_totals[hour] / max(1, days)),
        }
        for hour in peaks
        if hour_totals[hour] > 0
    ]
    waking = sorted(
        range(6, 24), key=lambda hour: hour_totals[hour]
    )[:3]
    # With no hourly data at all every total is 0; without this guard the
    # `0 < max(1, 0)` filter invented 06:00/07:00/08:00 as "quiet hours"
    # on an empty account while peak hours correctly stayed empty.
    busiest = max(hour_totals)
    quiet_hours = (
        [
            {
                "hour": hour,
                "minutes": hour_totals[hour],
                "avg_minutes": round_half_up(hour_totals[hour] / max(1, days)),
            }
            for hour in waking
            if hour_totals[hour] < max(1, busiest * 0.15)
        ]
        if busiest > 0
        else []
    )

    best_day = (
        max(active, key=lambda day: daily_minutes.get(day, 0)) if active else None
    )
    lightest_day = (
        min(active, key=lambda day: daily_minutes.get(day, 0)) if active else None
    )
    active_values = [daily_minutes.get(day, 0) for day in active]

    firsts: list[int] = []
    lasts: list[int] = []
    gaps: list[int] = []
    if sessions:
        by_day: dict[date, list[tuple[datetime, datetime, int]]] = defaultdict(list)
        for day, session_start, session_end, minutes in sessions:
            by_day[day].append((session_start, session_end, minutes))
        for day, rows in by_day.items():
            ordered = sorted(rows, key=lambda item: item[0])
            first_start = ordered[0][0]
            firsts.append(
                0
                if first_start.date() < day
                else first_start.hour * 60 + first_start.minute
            )
            last_end = max(item[1] for item in ordered)
            lasts.append(
                1440
                if last_end.date() > day
                else last_end.hour * 60 + last_end.minute
            )
            for left, right in zip(ordered, ordered[1:]):
                gap = int((right[0] - left[1]).total_seconds() // 60)
                if 0 <= gap <= 240:
                    gaps.append(gap)

    late_set = set(late_hours(late_start, late_end))
    wraps = late_end <= late_start
    # One night spans midnight: after-midnight hours belong to the evening
    # that started the night, so a single 23:30–00:30 session is 1 night.
    # Bound nights to `night_day >= start` so post-midnight hours on the
    # window's first day do not invent an extra night, and apply the same
    # filter to minutes so totals and night counts describe the same nights.
    late_minutes = 0
    late_days: set[date] = set()
    for (day, hour), minutes in hourly.items():
        if day not in period_set or hour not in late_set or minutes <= 0:
            continue
        night_day = (
            day - timedelta(days=1) if wraps and hour < late_end else day
        )
        if night_day < start:
            continue
        late_minutes += minutes
        late_days.add(night_day)

    under_budget = (
        sum(1 for day in active if daily_minutes.get(day, 0) <= budget_minutes)
        if budget_minutes > 0
        else 0
    )
    over_budget = (
        sum(1 for day in active if daily_minutes.get(day, 0) > budget_minutes)
        if budget_minutes > 0
        else 0
    )
    focus_goal_days = (
        sum(
            1
            for day in focus_active
            if focus_map.get(day, 0) >= focus_goal_minutes
        )
        if focus_goal_minutes > 0
        else 0
    )

    active_set = set(habit_active)
    # Streaks describe the person's habit, not the selected window, so a
    # caller with full history passes it in; otherwise fall back to the
    # window (the previous, range-capped behaviour).
    streak_days = all_active_days if all_active_days is not None else active_set
    return {
        "period_days": days,
        "active_days": active_count,
        "daily_avg_minutes": round_half_up(total / days) if days else 0,
        "active_daily_avg_minutes": round_half_up(total / phone_active_count)
        if phone_active_count
        else 0,
        "daily_median_minutes": round_half_up(median(active_values)) if active_values else 0,
        "weekday_avg_minutes": weekday_only_avg,
        "weekend_avg_minutes": weekend_avg,
        "weekday_active_days": weekday_active,
        "weekend_active_days": weekend_active,
        "peak_weekday": peak_weekday,
        "consistency_pct": consistency,
        "active_streak": current_streak(streak_days, today),
        "longest_streak": longest_streak(streak_days),
        "days_since_last": (today - max(streak_days)).days
        if streak_days
        else None,
        "best_day": (
            {
                "date": best_day.isoformat(),
                "label": _label(best_day),
                "minutes": daily_minutes.get(best_day, 0),
            }
            if best_day
            else None
        ),
        "lightest_day": (
            {
                "date": lightest_day.isoformat(),
                "label": _label(lightest_day),
                "minutes": daily_minutes.get(lightest_day, 0),
            }
            if lightest_day
            else None
        ),
        "peak_hours": peak_hours,
        "quiet_hours": quiet_hours,
        "avg_first_open": _clock(round_half_up(sum(firsts) / len(firsts))) if firsts else None,
        "avg_last_close": _clock(round_half_up(sum(lasts) / len(lasts))) if lasts else None,
        "sessions_per_active_day": round_half_up(
            len(sessions or []) / max(1, phone_active_count), 1
        )
        if phone_active_count
        else 0,
        "avg_gap_minutes": round_half_up(sum(gaps) / len(gaps)) if gaps else 0,
        "longest_gap_minutes": max(gaps) if gaps else 0,
        "late_night_minutes": late_minutes,
        "late_night_nights": len(late_days),
        "late_window": {"start": late_start, "end": late_end},
        "under_budget_days": under_budget,
        "over_budget_days": over_budget,
        "focus_goal_days": focus_goal_days,
        "budget_minutes": budget_minutes,
        "focus_goal_minutes": focus_goal_minutes,
        "weekday_hours": weekday_hours,
        "hour_totals": hour_totals,
        "week_start": week_start % 7,
    }
