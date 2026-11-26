"""Deterministic demo data so the interface feels alive on first launch.

Everything here is local and single-user. Replace it over time with real
Android ingest data via ``POST /api/ingest/usage``.
"""

import math
import random
from datetime import date, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import (
    AppSession,
    AppUsage,
    CommunityPost,
    DailyStat,
    DayPlan,
    Goal,
    HourlyStat,
    Member,
    Profile,
)
from .scoring import focus_score

DEFAULT_INTENTION = "Protect the morning. Ship one hard thing."

APPS = [
    ("com.instagram.android", "Instagram", "Social", 0.21),
    ("com.google.android.youtube", "YouTube", "Entertainment", 0.19),
    ("com.whatsapp", "WhatsApp", "Social", 0.15),
    ("com.twitter.android", "X", "Social", 0.09),
    ("com.android.chrome", "Chrome", "Browsing", 0.12),
    ("com.notion.id", "Notion", "Productivity", 0.09),
    ("com.spotify.music", "Spotify", "Audio", 0.06),
    ("com.google.android.gm", "Gmail", "Productivity", 0.04),
    ("com.slack", "Slack", "Work", 0.03),
    ("com.google.android.apps.maps", "Maps", "Utilities", 0.02),
]

FOCUS_HOURS = {8: 1, 9: 4, 10: 7, 11: 6, 12: 2, 13: 1, 14: 4, 15: 5, 16: 5, 17: 3, 18: 2, 19: 3, 20: 2, 21: 1}
SCREEN_HOURS = {7: 1, 8: 2, 9: 2, 10: 2, 11: 2, 12: 3, 13: 3, 14: 2, 15: 2, 16: 3, 17: 3, 18: 3, 19: 4, 20: 5, 21: 5, 22: 4, 23: 2}


def _split(total: int, weights: dict[int, int], rng: random.Random) -> dict[int, int]:
    keys = list(weights.keys())
    jittered = {k: max(0.1, weights[k] * rng.uniform(0.55, 1.5)) for k in keys}
    weight_sum = sum(jittered.values())
    out: dict[int, int] = {}
    remaining = total
    for index, key in enumerate(keys):
        if index == len(keys) - 1:
            out[key] = max(0, remaining)
        else:
            value = int(total * jittered[key] / weight_sum)
            value = min(value, remaining)
            out[key] = value
            remaining -= value
    return out


def _date_span(today: date) -> list[date]:
    start = date(today.year, 1, 1)
    return [start + timedelta(days=i) for i in range((today - start).days + 1)]


def seed_if_empty(db: Session) -> None:
    if db.scalar(select(DailyStat.id).limit(1)):
        return

    rng = random.Random(26)
    today = date.today()
    profile = Profile(name="You", handle="you", daily_focus_goal=150, screen_budget=240)
    db.add(profile)

    days = _date_span(today)
    hourly_cutoff = today - timedelta(days=119)
    focus_days: set[date] = set()

    for index, day in enumerate(days):
        progress = index / max(1, len(days) - 1)
        weekday = [0.95, 1.08, 1.04, 1.0, 0.97, 0.8, 0.58][day.weekday()]
        season = 1 + 0.13 * math.sin(index / 11.0)
        focus = int((112 + 118 * progress) * weekday * season + rng.gauss(0, 26))
        focus = max(18, min(330, focus))

        # Keep the live streak narrative honest: a five day run, then a low day.
        if day >= today - timedelta(days=4):
            focus = max(focus, 104 + rng.randint(0, 38))
        if day == today - timedelta(days=5):
            focus = 62

        screen = int(focus + 96 + rng.uniform(0, 150) + (55 if day.weekday() >= 5 else 0))
        screen = max(focus + 30, min(560, screen))
        distractions = int(rng.uniform(12, 82) + (18 if screen > 380 else 0))
        touches = 780 + screen * 6 + rng.randint(0, 700)
        opens = 32 + screen // 3 + rng.randint(0, 35)

        if focus >= 90:
            focus_days.add(day)

        # ---- apps -------------------------------------------------------
        total_app_minutes = int(screen * 0.91)
        jittered = [weight * rng.uniform(0.7, 1.35) for _, _, _, weight in APPS]
        weight_sum = sum(jittered)
        allocated = 0
        daily_reels = 0
        app_rows = []
        for app_index, (package, name, category, _) in enumerate(APPS):
            if app_index == len(APPS) - 1:
                minutes = max(2, total_app_minutes - allocated)
            else:
                minutes = max(1, int(total_app_minutes * jittered[app_index] / weight_sum))
                allocated += minutes

            share = jittered[app_index] / weight_sum
            app_opens = max(0, int(opens * share * rng.uniform(0.6, 1.6)))
            app_touches = max(0, int(touches * share * rng.uniform(0.6, 1.6)))
            reels = 0
            if package == "com.instagram.android":
                reels = int(minutes * rng.uniform(1.8, 3.6))
            elif package == "com.google.android.youtube":
                reels = int(minutes * rng.uniform(0.4, 1.3))
            daily_reels += reels
            app_rows.append(
                AppUsage(
                    day=day,
                    package=package,
                    app_name=name,
                    category=category,
                    minutes=minutes,
                    opens=app_opens,
                    touches=app_touches,
                    reels=reels,
                )
            )
        db.add_all(app_rows)

        score = focus_score(focus, screen, distractions)
        db.add(
            DailyStat(
                day=day,
                focus_minutes=focus,
                screen_minutes=screen,
                distractions=distractions,
                reels=daily_reels,
                touches=touches,
                opens=opens,
                score=score,
            )
        )

        # ---- hourly detail (recent 120 days) ----------------------------
        if day >= hourly_cutoff:
            focus_map = _split(focus, FOCUS_HOURS, rng)
            screen_map = _split(screen, SCREEN_HOURS, rng)
            for hour in sorted(set(focus_map) | set(screen_map)):
                db.add(
                    HourlyStat(
                        day=day,
                        hour=hour,
                        focus_minutes=focus_map.get(hour, 0),
                        screen_minutes=screen_map.get(hour, 0),
                    )
                )

        if index % 60 == 0:
            db.flush()

    # ---- today's plan ----------------------------------------------------
    db.add(DayPlan(day=today, intention=DEFAULT_INTENTION))
    goals = [
        ("Ship the onboarding flow", "Work", False, 0),
        ("45-minute walk, no headphones", "Body", True, 1),
        ("Read 20 pages of Slow Productivity", "Mind", False, 2),
        ("Inbox to zero before 6pm", "Work", False, 3),
    ]
    for title, category, done, position in goals:
        db.add(Goal(day=today, title=title, category=category, done=done, position=position))

    # ---- community -------------------------------------------------------
    members = [
        ("Maya R.", "maya.builds", "MR", 642, 21),
        ("Kenji T.", "kenji.codes", "KT", 588, 18),
        ("Amara O.", "amara.study", "AO", 511, 14),
        ("Luca B.", "luca.makes", "LB", 402, 9),
        ("Noor A.", "noor.reads", "NA", 355, 7),
        ("Theo M.", "theo.runs", "TM", 210, 4),
    ]
    db.add_all(
        [
            Member(name=n, handle=h, initials=i, focus_hours=hours, streak=streak, is_you=False)
            for n, h, i, hours, streak in members
        ]
    )

    now = datetime.utcnow()
    posts = [
        (
            "Maya R.",
            "maya.builds",
            "MR",
            "Closed every tab and did two 50-minute blocks before noon. The heatmap is the only scoreboard I need today.",
            "Deep work",
            48,
            3,
        ),
        (
            "Kenji T.",
            "kenji.codes",
            "KT",
            "Week 4 of no phone before 9am. The first ten minutes are the hardest, then the day belongs to me.",
            "Habits",
            36,
            7,
        ),
        (
            "Amara O.",
            "amara.study",
            "AO",
            "Replaced 40 minutes of reels with a walk and a notebook. Turns out the walk was where the idea lived.",
            "Reset",
            29,
            11,
        ),
        (
            "Luca B.",
            "luca.makes",
            "LB",
            "Shipped the thing. Not perfect, but it exists now. Logged 3h 20m of focus and zero doomscrolls.",
            "Wins",
            22,
            26,
        ),
        (
            "Noor A.",
            "noor.reads",
            "NA",
            "A gentle reminder that rest is part of the plan. Took a full offline evening and came back sharper.",
            "Rest",
            31,
            30,
        ),
        (
            "Theo M.",
            "theo.runs",
            "TM",
            "Day 9. 25 minutes on, 5 off, repeat. The timer does the deciding so I don't have to.",
            "Focus",
            17,
            34,
        ),
    ]
    for author, handle, initials, body, tag, likes, hours_ago in posts:
        db.add(
            CommunityPost(
                author=author,
                handle=handle,
                initials=initials,
                body=body,
                tag=tag,
                likes=likes,
                created_at=now - timedelta(hours=hours_ago),
            )
        )

    db.commit()


def seed_sessions_if_empty(db: Session) -> None:
    """Split recent app usage into plausible open/close sessions.

    The Android client can post real sessions later; this gives the activity
    analysis realistic material on a fresh demo database.
    """
    if db.scalar(select(AppSession.id).limit(1)):
        return

    today = date.today()
    start_day = today - timedelta(days=44)
    usage_rows = db.scalars(
        select(AppUsage).where(AppUsage.day >= start_day, AppUsage.day <= today)
    ).all()
    if not usage_rows:
        return

    rng = random.Random(17)
    now = datetime.now()

    for usage in usage_rows:
        if usage.minutes <= 0:
            continue

        count = max(1, min(6, round(usage.minutes / 14)))
        durations: list[int] = []
        remaining = usage.minutes
        for index in range(count):
            if index == count - 1:
                durations.append(max(1, remaining))
            else:
                share = max(1, int(remaining / (count - index) * rng.uniform(0.6, 1.4)))
                share = min(share, max(1, remaining - (count - index - 1)))
                durations.append(share)
                remaining -= share

        day_base = datetime.combine(usage.day, time(8, 0))
        latest = datetime.combine(usage.day, time(22, 30))
        if usage.day == today:
            latest = min(latest, now)
        if latest <= day_base:
            latest = day_base + timedelta(hours=1)

        span_minutes = max(1, int((latest - day_base).total_seconds() // 60))
        durations = durations[: max(1, min(len(durations), span_minutes // 2))]
        cursor = 0
        for index, duration in enumerate(durations):
            remaining = len(durations) - index - 1
            latest_start = max(0, span_minutes - duration - remaining)
            if latest_start < cursor:
                duration = max(1, span_minutes - cursor - remaining)
                latest_start = max(
                    0, min(cursor, span_minutes - duration - remaining)
                )
            start_offset = min(
                latest_start,
                cursor + rng.randint(0, max(0, latest_start - cursor)),
            )
            start = day_base + timedelta(minutes=start_offset)
            end = min(start + timedelta(minutes=duration), latest)
            if end <= start:
                end = start + timedelta(minutes=1)
            minutes = max(1, int((end - start).total_seconds() // 60))
            db.add(
                AppSession(
                    day=usage.day,
                    package=usage.package,
                    app_name=usage.app_name,
                    start=start,
                    end=end,
                    minutes=minutes,
                )
            )
            cursor = start_offset + minutes + 1

    db.commit()
