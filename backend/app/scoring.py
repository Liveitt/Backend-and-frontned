from datetime import date, timedelta

from .rounding import round_half_up

def focus_score(focus_minutes: int, screen_minutes: int, distractions: int) -> int:
    """A 0-100 signal for how intentional a day felt.

    Deep work raises it, passive screen time and context switches pull it down.
    The number is deliberately forgiving: a bad hour does not erase a good day.
    """
    score = 32 + focus_minutes / 3.1 - max(0, screen_minutes - 220) / 14 - distractions / 5
    return int(max(4, min(99, round_half_up(score))))


def level_for(value: int, thresholds: tuple[int, int, int, int, int]) -> int:
    if value <= 0:
        return 0
    level = 1
    for index, threshold in enumerate(thresholds, start=1):
        if value >= threshold:
            level = index
    return level


def current_streak(days_with_focus: set[date], today: date, goal: int = 90) -> int:
    streak = 0
    cursor = today
    # Today is still in progress: a quiet morning should not break a streak.
    if cursor not in days_with_focus:
        cursor -= timedelta(days=1)
    while cursor in days_with_focus and streak < 3650:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


def longest_streak(days_with_focus: set[date]) -> int:
    if not days_with_focus:
        return 0
    best = run = 0
    previous = None
    for day in sorted(days_with_focus):
        if previous and day == previous + timedelta(days=1):
            run += 1
        else:
            run = 1
        best = max(best, run)
        previous = day
    return best
