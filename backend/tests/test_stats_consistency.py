"""End-to-end arithmetic: the numbers each endpoint reports must reconcile.

A known day goes in (phone sync, browser sync, focus blocks); every
dashboard figure is then checked against the parts that compose it —
screen + focus apps == phone time, focus == focus apps + timer blocks,
the sum of sites == the headline total, the daily series == the period
total, hour buckets == the focus total, and period deltas are null when
there is no previous period to compare against.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_stats_consistency
"""

import os
import tempfile
import unittest
import uuid
from datetime import date, datetime, time, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-stats-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/stats.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import (  # noqa: E402
    AppSession,
    AuthSession,
    DailyStat,
    FocusSession,
    Profile,
    User,
)
from app.scope import hash_token  # noqa: E402


class StatsConsistencyTest(unittest.TestCase):
    def setUp(self) -> None:
        self.client_cm = TestClient(app)
        self.root = self.client_cm.__enter__()
        suffix = uuid.uuid4().hex
        session = f"stats-{suffix}"
        with SessionLocal() as db:
            user = User(
                google_sub=f"stats-{suffix}",
                email=f"stats-{suffix}@example.com",
            )
            db.add(user)
            db.flush()
            db.add_all(
                [
                    AuthSession(
                        token=None,
                        token_hash=hash_token(session),
                        user_id=user.id,
                        expires_at=datetime.utcnow() + timedelta(days=1),
                    ),
                    Profile(user_id=user.id, name="Stats", handle="stats"),
                ]
            )
            db.commit()
            self.user_id = user.id
        self.client = TestClient(app)
        self.client.cookies.set("liveit_session", session)
        token = self.client.post(
            "/api/devices", json={"name": "Stats device"}
        ).json()["token"]
        self.headers = {
            "X-Liveit-Token": token,
            "X-Liveit-Device": "stats-device-1",
        }

    def tearDown(self) -> None:
        self.client_cm.__exit__(None, None, None)

    # ------------------------------------------------------------- generators
    def ingest_phone_day(
        self,
        day: str,
        *,
        screen: int = 300,
        work_minutes: int = 120,
        social_minutes: int = 180,
    ) -> None:
        response = self.client.post(
            "/api/ingest/usage",
            json={
                "day": day,
                "screen_minutes": screen,
                "apps": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work App",
                        "category": "Productivity",
                        "minutes": work_minutes,
                        "opens": 10,
                        "touches": 50,
                        "reels": 0,
                    },
                    {
                        "package": "com.example.social",
                        "app_name": "Social App",
                        "category": "Social",
                        "minutes": social_minutes,
                        "opens": 40,
                        "touches": 400,
                        "reels": 30,
                    },
                ],
                "hourly": [
                    {"hour": 9, "focus_minutes": 60, "screen_minutes": 70},
                    {"hour": 22, "focus_minutes": 0, "screen_minutes": 80},
                ],
                "sessions": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work App",
                        "start": f"{day}T09:00:00",
                        "end": f"{day}T10:30:00",
                        "minutes": 90,
                    }
                ],
            },
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 200, response.text)

    def ingest_browser_day(self, day: str, sites: list[dict]) -> None:
        response = self.client.post(
            "/api/ingest/browser",
            json={"day": day, "browser": "Chrome", "sites": sites, "sessions": []},
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 200, response.text)

    # ------------------------------------------------------------------ tests
    def test_phone_day_reconciles(self) -> None:
        today = date.today().isoformat()
        self.ingest_phone_day(today)
        # The timer adds 25 manual minutes on top of the synced day.
        self.assertEqual(
            self.client.post(
                "/api/focus-sessions", json={"minutes": 25, "label": "Test"}
            ).status_code,
            201,
        )

        activity = self.client.get("/api/activity?range=month").json()
        stats = activity["stats"]
        self.assertEqual(stats["phone_minutes"], 300)
        self.assertEqual(stats["focus_app_minutes"], 120)
        # The core split invariant: no minute is counted twice or dropped.
        self.assertEqual(
            stats["screen_minutes"] + stats["focus_app_minutes"],
            stats["phone_minutes"],
        )
        self.assertEqual(stats["focus_minutes"], 120 + 25)
        self.assertEqual(
            sum(app["minutes"] for app in activity["apps"]), 300
        )
        heatmap = activity["heatmap"]
        self.assertEqual(
            heatmap["total_minutes"],
            sum(cell["value"] for cell in heatmap["days"]),
        )

        report = self.client.get("/api/report?days=7").json()["summary"]
        # One tracked day: every average equals its total.
        self.assertEqual(report["total_phone_minutes"], 300)
        self.assertEqual(report["avg_phone_minutes"], 300)
        self.assertEqual(report["total_focus_minutes"], 145)
        self.assertEqual(report["avg_focus_minutes"], 145)
        self.assertEqual(report["total_focus_app_minutes"], 120)
        self.assertEqual(report["avg_focus_app_minutes"], 120)

        analytics = self.client.get("/api/analytics?days=30").json()
        self.assertEqual(
            sum(point["focus"] for point in analytics["series"]),
            analytics["summary"]["total_focus_minutes"],
        )
        self.assertEqual(
            sum(point["screen"] for point in analytics["series"]),
            analytics["summary"]["total_screen_minutes"],
        )

        patterns = self.client.get("/api/patterns?days=7").json()["patterns"]
        # Hour buckets carry exactly the hourly rows that were ingested.
        self.assertEqual(sum(patterns["hour_totals"]), 70 + 80)

    def test_browser_day_reconciles(self) -> None:
        today = date.today().isoformat()
        yesterday = (date.today() - timedelta(days=1)).isoformat()
        self.ingest_browser_day(
            today,
            [
                {"domain": "one.example", "label": "One", "category": "Work",
                 "minutes": 100, "opens": 4},
                {"domain": "two.example", "label": "Two", "category": "Browsing",
                 "minutes": 50, "opens": 2},
            ],
        )
        self.ingest_browser_day(
            yesterday,
            [
                {"domain": "one.example", "label": "One", "category": "Work",
                 "minutes": 30, "opens": 1},
            ],
        )

        browser = self.client.get("/api/browser?days=7").json()
        summary = browser["summary"]
        self.assertEqual(summary["total_minutes"], 180)
        self.assertEqual(
            sum(row["minutes"] for row in browser["domains"]), 180
        )
        by_domain = {row["domain"]: row["minutes"] for row in browser["domains"]}
        self.assertEqual(by_domain["one.example"], 130)
        self.assertEqual(by_domain["two.example"], 50)
        self.assertEqual(sum(row["minutes"] for row in browser["daily"]), 180)
        self.assertEqual(summary["active_days"], 2)
        # The two averages are total spread over their own denominators;
        # allow the rounding slack rather than coupling to a formula.
        self.assertLessEqual(
            abs(summary["active_daily_avg_minutes"] * 2 - 180), 2
        )
        self.assertLessEqual(abs(summary["daily_avg_minutes"] * 7 - 180), 7)

    def test_browser_seconds_prevent_site_rounding_drift(self) -> None:
        today = date.today().isoformat()
        # Two 40-second sites: summing rounded per-site minutes would say 2m,
        # but the exact time is 80s -> 1m once rounded for the headline.
        self.ingest_browser_day(
            today,
            [
                {"domain": "a.example", "label": "A", "category": "Work",
                 "minutes": 1, "seconds": 40, "opens": 1},
                {"domain": "b.example", "label": "B", "category": "Work",
                 "minutes": 1, "seconds": 40, "opens": 1},
            ],
        )
        browser = self.client.get("/api/browser?days=1").json()
        self.assertEqual(browser["summary"]["total_minutes"], 1)
        self.assertEqual(browser["daily"][0]["minutes"], 1)
        self.assertEqual(
            browser["weekdays"][date.today().weekday()]["minutes"], 1
        )
        # Older clients that only send rounded minutes still work.
        self.ingest_browser_day(
            (date.today() - timedelta(days=1)).isoformat(),
            [{"domain": "c.example", "label": "C", "minutes": 5, "opens": 1}],
        )
        browser = self.client.get("/api/browser?days=7").json()
        self.assertEqual(browser["summary"]["total_minutes"], 6)

    def test_browser_hourly_keeps_minutes_across_hour_boundary_with_seconds(self) -> None:
        today = date.today().isoformat()
        response = self.client.post(
            "/api/ingest/browser",
            json={
                "day": today,
                "browser": "Chrome",
                "sites": [
                    {
                        "domain": "hour.example",
                        "label": "Hour",
                        "category": "Work",
                        "minutes": 2,
                        "seconds": 120,
                        "opens": 1,
                    }
                ],
                "sessions": [
                    {
                        "domain": "hour.example",
                        "label": "Hour",
                        "start": f"{today}T10:59:30",
                        "end": f"{today}T11:01:30",
                        "minutes": 2,
                        "seconds": 120,
                    }
                ],
            },
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 200, response.text)
        report = self.client.get("/api/browser?days=1").json()
        hourly = {row["hour"]: row for row in report["hourly"]}
        self.assertEqual(
            sum(row["minutes"] for row in report["hourly"]), 2
        )
        self.assertEqual(hourly[10]["minutes"] + hourly[11]["minutes"], 2)
        self.assertEqual(hourly[10]["opens"], 1)
        self.assertEqual(report["summary"]["avg_session_minutes"], 2)
        self.assertEqual(report["summary"]["longest_session_minutes"], 2)

    def test_offline_days_inside_the_sync_window_are_accepted(self) -> None:
        old_day = (date.today() - timedelta(days=30)).isoformat()
        response = self.client.post(
            "/api/ingest/browser",
            json={
                "day": old_day,
                "browser": "Chrome",
                "sites": [{"domain": "old.example", "label": "Old",
                           "minutes": 10, "opens": 1}],
                "sessions": [],
            },
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 200, response.text)
        too_old = (date.today() - timedelta(days=91)).isoformat()
        response = self.client.post(
            "/api/ingest/browser",
            json={
                "day": too_old,
                "browser": "Chrome",
                "sites": [{"domain": "ancient.example", "label": "Ancient",
                           "minutes": 10, "opens": 1}],
                "sessions": [],
            },
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 400, response.text)

    def test_focus_timer_uses_client_day_and_feeds_reports(self) -> None:
        tomorrow = date.today() + timedelta(days=1)
        headers = {"X-Liveit-Date": tomorrow.isoformat()}
        response = self.client.post(
            "/api/focus-sessions",
            json={
                "minutes": 150,
                "label": "Deep work",
                "started_at": f"{tomorrow.isoformat()}T10:00:00",
            },
            headers=headers,
        )
        self.assertEqual(response.status_code, 201, response.text)
        day = self.client.get(f"/api/day/{tomorrow.isoformat()}", headers=headers).json()
        self.assertTrue(day["has_data"])
        self.assertEqual(day["summary"]["focus_minutes"], 150)
        self.assertEqual(day["summary"]["manual_focus_minutes"], 150)
        self.assertEqual(sum(row["focus"] for row in day["hourly"]), 150)
        stats = self.client.get("/api/focus/stats?days=7", headers=headers).json()
        by_day = {row["date"]: row["minutes"] for row in stats["daily"]}
        self.assertEqual(by_day[tomorrow.isoformat()], 150)
        analytics = self.client.get("/api/analytics?days=7", headers=headers).json()
        self.assertGreater(
            analytics["hours"][10]["focus"], 0, "manual focus in analytics hours"
        )
        patterns = self.client.get("/api/patterns?days=7", headers=headers).json()[
            "patterns"
        ]
        self.assertGreaterEqual(patterns["active_days"], 1)
        self.assertEqual(patterns["focus_goal_days"], 1)
        self.assertGreaterEqual(patterns["active_streak"], 1)

    def test_focus_only_day_counts_as_has_data(self) -> None:
        response = self.client.post(
            "/api/focus-sessions",
            json={"minutes": 25, "label": "Solo focus"},
        )
        self.assertEqual(response.status_code, 201, response.text)
        report = self.client.get("/api/report?days=1").json()
        self.assertTrue(report["has_data"], "focus-only day must not look empty")
        self.assertEqual(report["tracked_days"], 1)
        insights = self.client.get("/api/insights?days=7").json()
        self.assertTrue(insights["has_data"], "focus-only day must not look empty")

    def test_browser_patterns_keep_budget_and_goal_with_data(self) -> None:
        empty = self.client.get("/api/browser?days=7").json()["patterns"]
        self.ingest_browser_day(
            date.today().isoformat(),
            [
                {
                    "domain": "docs.example",
                    "label": "Docs",
                    "minutes": 10,
                    "seconds": 600,
                    "opens": 1,
                }
            ],
        )
        full = self.client.get("/api/browser?days=7").json()
        self.assertTrue(full["has_data"])
        self.assertEqual(
            full["patterns"]["budget_minutes"], empty["budget_minutes"]
        )
        self.assertGreater(full["patterns"]["budget_minutes"], 0)
        self.assertEqual(
            full["patterns"]["focus_goal_minutes"], empty["focus_goal_minutes"]
        )
        self.assertGreater(full["patterns"]["focus_goal_minutes"], 0)

    def test_app_hourly_excludes_tomorrow_spillover(self) -> None:
        today = date.today()
        start = datetime.combine(today, time(23, 50))
        end = start + timedelta(minutes=20)
        with SessionLocal() as db:
            db.add(
                AppSession(
                    user_id=self.user_id,
                    day=today,
                    package="com.example.late",
                    app_name="Late App",
                    start=start,
                    end=end,
                    minutes=20,
                )
            )
            db.commit()
        analysis = self.client.get("/api/usage/analysis?days=1").json()
        self.assertEqual(analysis["hourly"][0]["minutes"], 0)
        self.assertEqual(analysis["hourly"][23]["minutes"], 10)

    def test_browser_exclude_today_seconds_and_export(self) -> None:
        today = date.today()
        yesterday = (today - timedelta(days=1)).isoformat()
        self.ingest_browser_day(
            today.isoformat(),
            [
                {"domain": "a.example", "label": "A", "minutes": 1,
                 "seconds": 40, "opens": 1},
                {"domain": "b.example", "label": "B", "minutes": 1,
                 "seconds": 40, "opens": 1},
            ],
        )
        self.ingest_browser_day(
            yesterday,
            [{"domain": "c.example", "label": "C", "minutes": 10,
              "seconds": 600, "opens": 1}],
        )
        full = self.client.get("/api/browser?days=30").json()
        self.assertEqual(full["summary"]["total_minutes"], 11)
        self.assertIsNone(full["summary"]["peak_hour"])
        completed = self.client.get(
            "/api/browser?days=30&exclude_today=1"
        ).json()
        self.assertEqual(completed["summary"]["total_minutes"], 10)
        self.assertEqual(completed["daily"][-1]["date"], yesterday)
        self.assertEqual(completed["today"], today.isoformat())
        export = self.client.get("/api/export?days=7").json()
        usage = {row["domain"]: row for row in export["browser_usage"]}
        self.assertEqual(usage["a.example"]["seconds"], 40)
        self.assertEqual(usage["a.example"]["device"], "stats-device-1")

    def test_logout_all_requires_a_session(self) -> None:
        from fastapi.testclient import TestClient
        from app.main import app

        with TestClient(app) as anonymous:
            response = anonymous.post("/api/auth/logout-all")
        self.assertEqual(response.status_code, 401)

    def test_focus_blocks_reconcile(self) -> None:
        self.assertEqual(
            self.client.post(
                "/api/focus-sessions", json={"minutes": 90, "label": "Deep"}
            ).status_code,
            201,
        )
        stats = self.client.get("/api/focus/stats?days=30").json()
        summary = stats["summary"]
        self.assertEqual(summary["total_minutes"], 90)
        self.assertEqual(summary["sessions"], 1)
        self.assertEqual(
            sum(row["minutes"] for row in stats["daily"]), 90
        )
        self.assertEqual(
            sum(row["minutes"] for row in stats["techniques"]), 90
        )
        # Hour buckets floor each slice, so they can trail by at most a
        # minute — but never exceed the block they came from.
        hour_sum = sum(row["minutes"] for row in stats["hours"])
        self.assertLessEqual(abs(hour_sum - 90), 1)
        self.assertLessEqual(hour_sum, 90)

    def test_exact_half_minute_rounds_up_like_the_extension(self) -> None:
        # 30 seconds is exactly 0.5 minutes. The extension uses Math.round
        # (half up) for its badge/popup, so the server must report 1m here
        # instead of Python's banker's rounding 0m.
        today = date.today().isoformat()
        self.ingest_browser_day(
            today,
            [{"domain": "half.example", "label": "Half",
              "minutes": 1, "seconds": 30, "opens": 1}],
        )
        body = self.client.get("/api/browser?days=1").json()
        self.assertEqual(body["summary"]["total_minutes"], 1)
        self.assertEqual(body["daily"][0]["minutes"], 1)
        self.assertEqual(body["domains"][0]["minutes"], 1)
        self.assertEqual(
            body["weekdays"][date.today().weekday()]["minutes"], 1
        )

    def test_phone_cross_midnight_spillover_is_adjusted_and_removed(self) -> None:
        yesterday = date.today() - timedelta(days=1)
        today = date.today()
        payload = {
            "day": yesterday.isoformat(),
            "screen_minutes": 60,
            "apps": [
                {
                    "package": "com.example.work",
                    "app_name": "Work App",
                    "category": "Productivity",
                    "minutes": 60,
                    "opens": 1,
                }
            ],
            "hourly": [
                {"hour": 23, "focus_minutes": 30, "screen_minutes": 30}
            ],
            "sessions": [
                {
                    "package": "com.example.work",
                    "app_name": "Work App",
                    "start": f"{yesterday.isoformat()}T23:30:00",
                    "end": f"{today.isoformat()}T00:30:00",
                    "minutes": 60,
                }
            ],
        }
        r = self.client.post("/api/ingest/usage", json=payload, headers=self.headers)
        self.assertEqual(r.status_code, 200, r.text)
        day = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(
            day["hourly"][0]["focus"], 30,
            "cross-midnight session spills 30m into the next day's hour 0",
        )

        # Report hourly must include that spillover focus even though its
        # HourlyStat row has screen_minutes=0 (the screen time was booked on
        # the previous day).
        report = self.client.get("/api/report?days=2").json()
        self.assertGreater(
            report["hours"][0]["avg_focus"], 0,
            "spillover focus is not dropped by min(focus, screen)",
        )

        # Re-syncing the day with an explicitly empty session list removes the
        # old spillover instead of leaving stale focus on the next day.
        payload["sessions"] = []
        payload["hourly"] = [
            {"hour": 23, "focus_minutes": 0, "screen_minutes": 30}
        ]
        r = self.client.post("/api/ingest/usage", json=payload, headers=self.headers)
        self.assertEqual(r.status_code, 200, r.text)
        day = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(day["hourly"][0]["focus"], 0)

        # A session-only sync (no hourly array) also maintains the spillover.
        payload["sessions"] = [
            {
                "package": "com.example.work",
                "app_name": "Work App",
                "start": f"{yesterday.isoformat()}T23:30:00",
                "end": f"{today.isoformat()}T00:30:00",
                "minutes": 60,
            }
        ]
        payload.pop("hourly")
        r = self.client.post("/api/ingest/usage", json=payload, headers=self.headers)
        self.assertEqual(r.status_code, 200, r.text)
        day = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(day["hourly"][0]["focus"], 30)
        payload["sessions"] = []
        r = self.client.post("/api/ingest/usage", json=payload, headers=self.headers)
        self.assertEqual(r.status_code, 200, r.text)
        day = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(day["hourly"][0]["focus"], 0)

    def test_today_sync_preserves_yesterdays_cross_midnight_spillover(self) -> None:
        yesterday = date.today() - timedelta(days=1)
        today = date.today()
        response = self.client.post(
            "/api/ingest/usage",
            headers=self.headers,
            json={
                "day": yesterday.isoformat(),
                "screen_minutes": 60,
                "apps": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work App",
                        "category": "Productivity",
                        "minutes": 60,
                    }
                ],
                "hourly": [
                    {"hour": 23, "focus_minutes": 30, "screen_minutes": 30}
                ],
                "sessions": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work App",
                        "start": f"{yesterday.isoformat()}T23:30:00",
                        "end": f"{today.isoformat()}T00:30:00",
                        "minutes": 60,
                    }
                ],
            },
        )
        self.assertEqual(response.status_code, 200, response.text)

        # Today's ordinary hourly sync replaces today's HourlyStat rows but
        # must retain the 30 minutes of yesterday's session that spilled in.
        today_payload = {
            "day": today.isoformat(),
            "screen_minutes": 60,
            "apps": [
                {
                    "package": "com.example.social",
                    "app_name": "Social App",
                    "category": "Social",
                    "minutes": 60,
                }
            ],
            "hourly": [
                {"hour": 9, "focus_minutes": 0, "screen_minutes": 60}
            ],
            "sessions": [
                {
                    "package": "com.example.social",
                    "app_name": "Social App",
                    "start": f"{today.isoformat()}T09:00:00",
                    "end": f"{today.isoformat()}T10:00:00",
                    "minutes": 60,
                }
            ],
        }
        response = self.client.post(
            "/api/ingest/usage", headers=self.headers, json=today_payload
        )
        self.assertEqual(response.status_code, 200, response.text)
        report = self.client.get("/api/report?days=1").json()
        self.assertEqual(report["hours"][0]["avg_focus"], 30)
        day = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(day["hourly"][0]["focus"], 30)
        self.assertEqual(day["hourly"][9]["focus"], 0)

    def test_report_hourly_counts_cross_midnight_manual_focus(self) -> None:
        today = date.today()
        yesterday = today - timedelta(days=1)
        r = self.client.post(
            "/api/focus-sessions",
            json={
                "minutes": 60,
                "label": "Late",
                "started_at": f"{yesterday.isoformat()}T23:30:00",
            },
        )
        self.assertEqual(r.status_code, 201, r.text)
        report = self.client.get("/api/report?days=1").json()
        self.assertEqual(
            report["hours"][0]["avg_focus"], 30,
            "the after-midnight half of a session started before the range "
            "still appears in the range's hourly focus",
        )
        analytics = self.client.get("/api/analytics?days=1").json()
        self.assertEqual(analytics["hours"][0]["focus"], 30)

    def test_manual_focus_hourly_slices_preserve_minutes(self) -> None:
        today = date.today().isoformat()
        r = self.client.post(
            "/api/focus-sessions",
            json={
                "minutes": 25,
                "label": "Offset",
                "started_at": f"{today}T10:45:30",
            },
        )
        self.assertEqual(r.status_code, 201, r.text)
        report = self.client.get("/api/report?days=1").json()
        self.assertEqual(
            report["hours"][10]["avg_focus"] + report["hours"][11]["avg_focus"],
            25,
        )
        day = self.client.get(f"/api/day/{today}").json()
        self.assertEqual(
            day["hourly"][10]["focus"] + day["hourly"][11]["focus"], 25
        )
        analytics = self.client.get("/api/analytics?days=1").json()
        self.assertEqual(
            analytics["hours"][10]["focus"] + analytics["hours"][11]["focus"],
            25,
        )

    def test_focus_block_crossing_midnight_with_seconds_keeps_every_minute(self) -> None:
        yesterday = date.today() - timedelta(days=1)
        today = date.today()
        response = self.client.post(
            "/api/focus-sessions",
            json={
                "minutes": 25,
                "label": "Late",
                "started_at": f"{yesterday.isoformat()}T23:50:30",
            },
        )
        self.assertEqual(response.status_code, 201, response.text)

        day_y = self.client.get(f"/api/day/{yesterday.isoformat()}").json()
        day_t = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(day_y["summary"]["manual_focus_minutes"], 9)
        self.assertEqual(day_y["hourly"][23]["focus"], 9)
        self.assertEqual(day_t["summary"]["manual_focus_minutes"], 16)
        self.assertEqual(day_t["hourly"][0]["focus"], 16)

        report = self.client.get("/api/report?days=2").json()
        by_day = {row["date"]: row["focus"] for row in report["daily"]}
        self.assertEqual(by_day[yesterday.isoformat()], 9)
        self.assertEqual(by_day[today.isoformat()], 16)
        self.assertEqual(report["summary"]["total_focus_minutes"], 25)
        # Hourly figures are averaged over the two-day window.
        self.assertEqual(report["hours"][23]["avg_focus"], 5)
        self.assertEqual(report["hours"][0]["avg_focus"], 8)

        stats = self.client.get("/api/focus/stats?days=7").json()
        stat_day = {row["date"]: row["minutes"] for row in stats["daily"]}
        self.assertEqual(stat_day[yesterday.isoformat()], 9)
        self.assertEqual(stat_day[today.isoformat()], 16)
        self.assertEqual(stats["summary"]["total_minutes"], 25)
        self.assertEqual(sum(row["minutes"] for row in stats["hours"]), 25)
        self.assertEqual(stats["hours"][0]["minutes"], 16)

        activity = self.client.get("/api/activity?range=week").json()
        hours = {
            (row["date"], row["hour"]): row["value"]
            for row in activity["heatmap"]["hours"]
        }
        self.assertEqual(hours[(yesterday.isoformat(), 23)], 9)
        self.assertEqual(hours[(today.isoformat(), 0)], 16)
        self.assertEqual(activity["heatmap"]["total_minutes"], 25)

    def test_focus_stats_window_clips_sessions_at_both_boundaries(self) -> None:
        from datetime import time

        today = date.today()
        start = today - timedelta(days=8)
        tomorrow = today + timedelta(days=1)
        # A block from the day before the window crosses midnight into the
        # first day; those after-midnight minutes belong to the window.
        with SessionLocal() as db:
            db.add(
                FocusSession(
                    user_id=self.user_id,
                    label="Old",
                    minutes=25,
                    started_at=datetime.combine(
                        start - timedelta(days=1), time(23, 50, 30)
                    ),
                )
            )
            db.add(
                DailyStat(
                    user_id=self.user_id,
                    day=start,
                    focus_minutes=16,
                    raw_screen_minutes=16,
                    screen_minutes=16,
                    focus_app_minutes=0,
                )
            )
            db.commit()

        # A block late today spills into tomorrow; tomorrow's minutes are
        # outside a window ending today and must not leak into hourly/day
        # stats or active_days/weekdays.
        response = self.client.post(
            "/api/focus-sessions",
            json={
                "minutes": 25,
                "label": "FutureSpill",
                "started_at": f"{today.isoformat()}T23:50:30",
            },
        )
        self.assertEqual(response.status_code, 201, response.text)

        stats = self.client.get("/api/focus/stats?days=9").json()
        daily = {row["date"]: row["minutes"] for row in stats["daily"]}
        self.assertEqual(daily[start.isoformat()], 16)
        self.assertEqual(daily[today.isoformat()], 9)
        self.assertEqual(stats["summary"]["total_minutes"], 25)
        self.assertEqual(stats["summary"]["sessions"], 2)
        self.assertEqual(stats["summary"]["active_days"], 2)
        self.assertEqual(stats["summary"]["avg_session_minutes"], 13)
        self.assertEqual(stats["summary"]["longest_session_minutes"], 25)
        self.assertEqual(stats["hours"][0]["minutes"], 16)
        self.assertEqual(stats["hours"][23]["minutes"], 9)
        self.assertEqual(
            sum(row["minutes"] for row in stats["hours"]), 25
        )
        weekdays = {row["day"]: row["minutes"] for row in stats["weekdays"]}
        prefix = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        self.assertEqual(weekdays[prefix[start.weekday()]], 16)
        self.assertEqual(weekdays[prefix[today.weekday()]], 9)
        self.assertEqual(weekdays[prefix[tomorrow.weekday()]], 0)
        techniques = {row["label"]: row["minutes"] for row in stats["techniques"]}
        self.assertEqual(techniques, {"Old": 16, "FutureSpill": 9})

        report = self.client.get("/api/report?days=9").json()
        report_daily = {row["date"]: row["focus"] for row in report["daily"]}
        self.assertEqual(report["summary"]["total_focus_minutes"], 25)
        self.assertEqual(report_daily[start.isoformat()], 16)
        self.assertEqual(report_daily[today.isoformat()], 9)
        # Two tracked focus days divide the hourly sums.
        self.assertEqual(report["hours"][0]["avg_focus"], 8)
        self.assertEqual(report["hours"][23]["avg_focus"], 5)

    def test_allowlist_recompute_caps_focus_apps_at_a_full_day(self) -> None:
        today = date.today().isoformat()
        response = self.client.post(
            "/api/ingest/usage",
            headers=self.headers,
            json={
                "day": today,
                "screen_minutes": 1400,
                "apps": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work App",
                        "category": "Productivity",
                        "minutes": 1400,
                    },
                    {
                        "package": "com.example.work2",
                        "app_name": "Work App 2",
                        "category": "Productivity",
                        "minutes": 1400,
                    },
                ],
                "hourly": [],
                "sessions": [],
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        # Ingest already caps the derived split; recomputing it after an
        # allowlist edit must apply the same one-day cap so focus apps can
        # never exceed phone time in reports.
        response = self.client.patch(
            "/api/profile",
            json={
                "focus_allowed_packages": [
                    "com.example.work",
                    "com.example.work2",
                ]
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        report = self.client.get("/api/report?days=7").json()["summary"]
        self.assertEqual(report["total_phone_minutes"], 1440)
        self.assertEqual(report["total_focus_app_minutes"], 1440)
        self.assertEqual(report["total_focus_minutes"], 1440)
        day = self.client.get(f"/api/day/{today}").json()["summary"]
        self.assertEqual(day["focus_app_minutes"], 1440)
        self.assertEqual(day["focus_minutes"], 1440)
        self.assertEqual(day["screen_minutes"], 0)

    def test_daily_focus_is_capped_at_a_full_day(self) -> None:
        today = date.today().isoformat()
        self.ingest_phone_day(
            today, screen=1400, work_minutes=1400, social_minutes=0
        )
        response = self.client.post(
            "/api/focus-sessions",
            json={"minutes": 100, "label": "Overflow"},
        )
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["focus_minutes"], 1440)

        report = self.client.get("/api/report?days=1").json()
        self.assertEqual(report["summary"]["total_focus_minutes"], 1440)
        day = self.client.get(f"/api/day/{today}").json()
        self.assertEqual(day["summary"]["focus_minutes"], 1440)

        # Saving the focus allowlist recomputes the split from raw apps +
        # manual sessions; it must keep the same one-day cap.
        response = self.client.patch(
            "/api/profile",
            json={"focus_allowed_packages": ["com.example.work"]},
        )
        self.assertEqual(response.status_code, 200, response.text)
        report = self.client.get("/api/report?days=1").json()
        self.assertEqual(report["summary"]["total_focus_minutes"], 1440)
        day = self.client.get(f"/api/day/{today}").json()
        self.assertEqual(day["summary"]["focus_minutes"], 1440)

    def test_deltas_without_a_baseline_are_null(self) -> None:
        """No previous period → null, never a fabricated percentage."""
        today = date.today().isoformat()
        self.ingest_phone_day(today)
        self.client.post(
            "/api/focus-sessions", json={"minutes": 40, "label": "Test"}
        )

        insights = self.client.get("/api/insights?days=7").json()
        self.assertIsNone(insights["summary"]["focus_delta_pct"])

        activity = self.client.get("/api/activity?range=week").json()
        self.assertIsNone(activity["stats"]["delta_pct"])


if __name__ == "__main__":
    unittest.main()
