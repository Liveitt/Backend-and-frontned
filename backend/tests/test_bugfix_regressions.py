"""Regression tests for bugs found during the hackathon readiness audit.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_bugfix_regressions
"""

import os
import tempfile
import unittest
import uuid
from dataclasses import replace
from datetime import date, datetime, time, timedelta
from unittest import mock

_TMP = tempfile.mkdtemp(prefix="liveit-regressions-")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_TMP}/regressions.db")
os.environ.setdefault("AUDIT_LOG_ENABLED", "false")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select  # noqa: E402
from sqlalchemy.exc import IntegrityError  # noqa: E402
from sqlalchemy.orm import Session as OrmSession  # noqa: E402

import app.main as main_mod  # noqa: E402
from app.core.settings import _env_bool  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.focus_split import recompute_daily_stats  # noqa: E402
from app.main import app  # noqa: E402
from app.models import (  # noqa: E402
    AppSession,
    AppUsage,
    AuthSession,
    BrowserUsage,
    DailyStat,
    Device,
    HourlyStat,
    Profile,
    User,
)
from app.patterns import build_patterns  # noqa: E402
from app.routers import metrics as metrics_mod  # noqa: E402
from app.scope import hash_token  # noqa: E402
from app.timeutil import utcnow  # noqa: E402


class BugfixRegressionsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.cm = TestClient(app)
        self.cm.__enter__()
        suffix = uuid.uuid4().hex
        self.token = f"lv1_reg_{suffix}"
        self.device = f"reg-device-{suffix}"
        session = f"reg-session-{suffix}"
        with SessionLocal() as db:
            user = User(
                google_sub=f"reg-{suffix}",
                email=f"reg-{suffix}@example.com",
            )
            db.add(user)
            db.commit()
            db.refresh(user)
            self.user_id = user.id
            db.add_all(
                [
                    AuthSession(
                        token=None,
                        token_hash=hash_token(session),
                        user_id=user.id,
                        expires_at=utcnow() + timedelta(days=1),
                    ),
                    Profile(user_id=user.id, name="Reg", handle="reg"),
                    Device(
                        user_id=user.id,
                        name="Reg device",
                        token_hash=hash_token(self.token),
                        token_hint="lv1_reg…",
                    ),
                ]
            )
            db.commit()
        self.client = TestClient(app)
        self.client.cookies.set("liveit_session", session)
        self.device_headers = {
            "X-Liveit-Token": self.token,
            "X-Liveit-Device": self.device,
        }

    def tearDown(self) -> None:
        self.cm.__exit__(None, None, None)

    def test_ingest_today_with_hour_zero_merges_yesterdays_spillover(self) -> None:
        """Today's sync containing hour 0 must not 409 against yesterday's spillover."""
        yesterday = date.today() - timedelta(days=1)
        today = date.today()
        r1 = self.client.post(
            "/api/ingest/usage",
            headers=self.device_headers,
            json={
                "day": yesterday.isoformat(),
                "screen_minutes": 60,
                "apps": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work",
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
                        "app_name": "Work",
                        "start": f"{yesterday.isoformat()}T23:30:00",
                        "end": f"{today.isoformat()}T00:30:00",
                        "minutes": 60,
                    }
                ],
            },
        )
        self.assertEqual(r1.status_code, 200, r1.text)

        # Today ALSO reports hour 0 in payload.hourly: with autoflush=False this
        # previously missed the pending HourlyStat row and crashed with 409.
        r2 = self.client.post(
            "/api/ingest/usage",
            headers=self.device_headers,
            json={
                "day": today.isoformat(),
                "screen_minutes": 50,
                "apps": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work",
                        "category": "Productivity",
                        "minutes": 20,
                    },
                    {
                        "package": "com.example.social",
                        "app_name": "Social",
                        "category": "Social",
                        "minutes": 30,
                    },
                ],
                "hourly": [
                    {"hour": 0, "focus_minutes": 15, "screen_minutes": 50}
                ],
                "sessions": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work",
                        "start": f"{today.isoformat()}T00:35:00",
                        "end": f"{today.isoformat()}T00:55:00",
                        "minutes": 20,
                    }
                ],
            },
        )
        self.assertEqual(r2.status_code, 200, r2.text)

        with SessionLocal() as db:
            row = db.scalar(
                select(HourlyStat).where(
                    HourlyStat.user_id == self.user_id,
                    HourlyStat.day == today,
                    HourlyStat.hour == 0,
                )
            )
            self.assertIsNotNone(row)
            assert row is not None
            # 20m today + 30m spilled in from yesterday = 50m
            self.assertEqual(row.focus_minutes, 50)
            self.assertEqual(row.screen_minutes, 50)

    def test_analytics_focus_delta_uses_exact_totals(self) -> None:
        """Equal small totals over 30 days must report 0%, not -100%."""
        today = date.today()
        with SessionLocal() as db:
            db.add_all(
                [
                    DailyStat(
                        user_id=self.user_id,
                        day=today,
                        focus_minutes=10,
                        screen_minutes=20,
                    ),
                    DailyStat(
                        user_id=self.user_id,
                        day=today - timedelta(days=30),
                        focus_minutes=10,
                        screen_minutes=20,
                    ),
                ]
            )
            db.commit()
        body = self.client.get("/api/analytics?days=30").json()
        self.assertEqual(body["summary"]["focus_delta_pct"], 0)

        # With zero previous focus and small current focus (avg rounds to 0),
        # delta must be None rather than 0%.
        with SessionLocal() as db:
            prev = db.scalar(
                select(DailyStat).where(
                    DailyStat.user_id == self.user_id,
                    DailyStat.day == today - timedelta(days=30),
                )
            )
            db.delete(prev)
            db.commit()
        main_mod._invalidate_read_cache()
        body2 = self.client.get("/api/analytics?days=30").json()
        self.assertIsNone(body2["summary"]["focus_delta_pct"])

    def test_report_exclude_today_sets_end_to_yesterday(self) -> None:
        today = date.today().isoformat()
        yesterday = (date.today() - timedelta(days=1)).isoformat()
        body = self.client.get("/api/report?days=7&exclude_today=1").json()
        self.assertEqual(body["end"], yesterday)
        self.assertEqual(body["today"], today)
        self.assertEqual(body["daily"][-1]["date"], yesterday)

    def test_apps_analysis_peak_hour_is_none_without_sessions(self) -> None:
        body = self.client.get("/api/usage/analysis?days=7").json()
        self.assertIsNone(body["summary"]["peak_hour"])

    def test_browser_ingest_drops_ipv6_and_subdomain_loopback(self) -> None:
        today = date.today().isoformat()
        response = self.client.post(
            "/api/ingest/browser",
            headers=self.device_headers,
            json={
                "day": today,
                "browser": "Chrome",
                "sites": [
                    {"domain": "[::1]", "minutes": 5, "opens": 1},
                    {"domain": "http://[::1]:8180/app", "minutes": 5, "opens": 1},
                    {"domain": "http://localhost:8180/app", "minutes": 5, "opens": 1},
                    {"domain": "dev.localhost", "minutes": 5, "opens": 1},
                    {"domain": "https://www.Example.com:443./docs", "minutes": 10, "seconds": 600, "opens": 2},
                ],
                "sessions": [
                    {
                        "domain": "dev.localhost",
                        "start": f"{today}T09:00:00",
                        "end": f"{today}T09:05:00",
                        "minutes": 5,
                    },
                    {
                        "domain": "[::1]:8180",
                        "start": f"{today}T09:05:00",
                        "end": f"{today}T09:10:00",
                        "minutes": 5,
                    },
                    {
                        "domain": "example.com.",
                        "label": "   ",
                        "start": f"{today}T10:00:00",
                        "end": f"{today}T10:10:00",
                        "minutes": 10,
                    },
                ],
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["sites"], 1)
        self.assertEqual(response.json()["sessions"], 1)
        report = self.client.get("/api/browser?days=1").json()
        self.assertEqual(
            [row["domain"] for row in report["domains"]], ["example.com"]
        )

    def test_browser_ingest_returns_account_wide_day_summary(self) -> None:
        """A reinstalled extension must see today's earlier total from other devices."""
        today = date.today().isoformat()
        old_headers = self.device_headers
        new_token = f"lv1_reg_{uuid.uuid4().hex}"
        new_device = f"reg-device-{uuid.uuid4().hex}"
        with SessionLocal() as db:
            db.add(
                Device(
                    user_id=self.user_id,
                    name="Reinstall",
                    token_hash=hash_token(new_token),
                    token_hint="lv1_reg…",
                )
            )
            db.commit()
        new_headers = {
            "X-Liveit-Token": new_token,
            "X-Liveit-Device": new_device,
        }

        first = self.client.post(
            "/api/ingest/browser",
            headers=old_headers,
            json={
                "day": today,
                "browser": "Firefox",
                "sites": [
                    {
                        "domain": "docs.example",
                        "label": "Docs",
                        "minutes": 225,
                        "seconds": 13_500,
                        "opens": 7,
                    }
                ],
                "sessions": [
                    {
                        "domain": "docs.example",
                        "start": f"{today}T09:00:00",
                        "end": f"{today}T09:30:00",
                        "minutes": 30,
                    }
                ],
            },
        )
        self.assertEqual(first.status_code, 200, first.text)

        # Fresh install: a new device id and token, with only one short visit.
        second = self.client.post(
            "/api/ingest/browser",
            headers=new_headers,
            json={
                "day": today,
                "browser": "Firefox",
                "sites": [
                    {
                        "domain": "addons.mozilla.org",
                        "label": "addons.mozilla.org",
                        "minutes": 0,
                        "seconds": 20,
                        "opens": 1,
                    }
                ],
                "sessions": [
                    {
                        "domain": "addons.mozilla.org",
                        "start": f"{today}T10:00:00",
                        "end": f"{today}T10:00:20",
                        "minutes": 1,
                        "seconds": 20,
                    }
                ],
            },
        )
        self.assertEqual(second.status_code, 200, second.text)
        summary = second.json()["summary"]
        self.assertEqual(summary["day"], today)
        self.assertEqual(summary["total_seconds"], 13_520)
        self.assertEqual(summary["total_minutes"], 225)
        self.assertEqual(summary["opens"], 8)
        self.assertEqual(summary["sites"][0]["domain"], "docs.example")
        self.assertEqual(summary["sites"][0]["minutes"], 225)
        self.assertEqual(summary["sites"][1]["domain"], "addons.mozilla.org")
        self.assertEqual(summary["first_open"], f"{today}T09:00:00")
        self.assertEqual(summary["last_close"], f"{today}T10:00:20")

        # Fresh install with no browsing yet: an empty paired sync must still
        # return the account-wide summary without touching the old device.
        empty_token = f"lv1_empty_{uuid.uuid4().hex}"
        empty_device = f"reg-empty-{uuid.uuid4().hex}"
        with SessionLocal() as db:
            db.add(
                Device(
                    user_id=self.user_id,
                    name="Empty reinstall",
                    token_hash=hash_token(empty_token),
                    token_hint="lv1_empty…",
                )
            )
            db.commit()
        third = self.client.post(
            "/api/ingest/browser",
            headers={
                "X-Liveit-Token": empty_token,
                "X-Liveit-Device": empty_device,
            },
            json={"day": today, "browser": "Firefox", "sites": [], "sessions": []},
        )
        self.assertEqual(third.status_code, 200, third.text)
        empty_summary = third.json()["summary"]
        self.assertEqual(empty_summary["total_seconds"], 13_520)
        self.assertEqual(empty_summary["total_minutes"], 225)
        self.assertEqual(empty_summary["opens"], 8)
        self.assertEqual(
            [site["domain"] for site in empty_summary["sites"]],
            ["docs.example", "addons.mozilla.org"],
        )

    def test_focus_lock_put_authenticates_before_403(self) -> None:
        anon = TestClient(app)
        # Anonymous caller gets 401, not 403.
        res_anon = anon.put(
            "/api/focus/lock",
            json={"active": True, "minutes": 25, "label": "Deep"},
        )
        self.assertEqual(res_anon.status_code, 401)

        # Bind the device token first.
        self.assertEqual(
            anon.get("/api/focus/lock", headers=self.device_headers).status_code,
            200,
        )
        # Valid bound device token attempting active=True gets 403.
        res_valid = anon.put(
            "/api/focus/lock",
            json={"active": True, "minutes": 25, "label": "Deep"},
            headers=self.device_headers,
        )
        self.assertEqual(res_valid.status_code, 403)

        # Mismatched device token attempting active=True triggers lockdown (401).
        res_mismatch = anon.put(
            "/api/focus/lock",
            json={"active": True, "minutes": 25, "label": "Deep"},
            headers={
                "X-Liveit-Token": self.token,
                "X-Liveit-Device": "stolen-other-device",
            },
        )
        self.assertEqual(res_mismatch.status_code, 401)
        # Token is now revoked by lockdown.
        self.assertEqual(
            anon.get("/api/focus/lock", headers=self.device_headers).status_code,
            401,
        )

    def test_activity_week_heatmap_subtracts_focus_without_sessions(self) -> None:
        today = date.today()
        with SessionLocal() as db:
            db.add(
                HourlyStat(
                    user_id=self.user_id,
                    day=today,
                    hour=10,
                    focus_minutes=40,
                    screen_minutes=60,
                )
            )
            db.commit()
        body = self.client.get("/api/activity?range=week").json()
        cell = next(
            row
            for row in body["heatmap"]["hours"]
            if row["date"] == today.isoformat() and row["hour"] == 10
        )
        self.assertEqual(cell["phone"], 60)
        self.assertEqual(cell["value"], 40)
        self.assertEqual(cell["screen"], 20)

    def test_recompute_preserves_screen_when_raw_screen_missing(self) -> None:
        today = date.today()
        with SessionLocal() as db:
            db.add(
                DailyStat(
                    user_id=self.user_id,
                    day=today,
                    focus_minutes=60,
                    focus_app_minutes=60,
                    screen_minutes=30,
                    raw_screen_minutes=0,
                )
            )
            db.add_all(
                [
                    AppUsage(
                        user_id=self.user_id,
                        day=today,
                        package="com.example.work",
                        app_name="Work",
                        category="Productivity",
                        minutes=60,
                        opens=2,
                    ),
                    AppUsage(
                        user_id=self.user_id,
                        day=today,
                        package="com.example.social",
                        app_name="Social",
                        category="Social",
                        minutes=30,
                        opens=5,
                    ),
                ]
            )
            db.commit()
            recompute_daily_stats(db, self.user_id)
            stat = db.scalar(
                select(DailyStat).where(
                    DailyStat.user_id == self.user_id, DailyStat.day == today
                )
            )
            self.assertIsNotNone(stat)
            assert stat is not None
            self.assertEqual(stat.raw_screen_minutes, 90)
            self.assertEqual(stat.focus_app_minutes, 60)
            self.assertEqual(stat.screen_minutes, 30)

    def test_patterns_handles_overlapping_and_pre_midnight_sessions(self) -> None:
        today = date.today()
        yesterday = today - timedelta(days=1)
        result = build_patterns(
            start=today,
            today=today,
            days=1,
            daily_minutes={today: 180},
            sessions=[
                # Starts before midnight on yesterday, stored under today:
                # first_open should clamp to 00:00, not 23:55.
                (
                    today,
                    datetime.combine(yesterday, time(23, 55)),
                    datetime.combine(today, time(0, 15)),
                    20,
                ),
                # Overlapping sessions: max end is 12:00, not 11:00.
                (
                    today,
                    datetime.combine(today, time(9, 0)),
                    datetime.combine(today, time(12, 0)),
                    180,
                ),
                (
                    today,
                    datetime.combine(today, time(10, 0)),
                    datetime.combine(today, time(11, 0)),
                    60,
                ),
            ],
        )
        self.assertEqual(result["avg_first_open"], "00:00")
        self.assertEqual(result["avg_last_close"], "12:00")

    def test_csrf_allows_configured_cors_origin_with_same_site(self) -> None:
        original = main_mod.settings
        main_mod.settings = replace(
            original, CORS_ORIGINS=("https://app.example.com",)
        )
        try:
            allowed = self.client.post(
                "/api/goals",
                json={"title": "Allowed CORS write"},
                headers={
                    "Origin": "https://app.example.com",
                    "Sec-Fetch-Site": "same-site",
                },
            )
            self.assertEqual(allowed.status_code, 201, allowed.text)

            blocked = self.client.post(
                "/api/goals",
                json={"title": "Untrusted subdomain write"},
                headers={
                    "Origin": "https://evil.example.com",
                    "Sec-Fetch-Site": "same-site",
                },
            )
            self.assertEqual(blocked.status_code, 403, blocked.text)
        finally:
            main_mod.settings = original

    def test_metrics_ignores_quarantined_legacy_rows(self) -> None:
        today = utcnow().date()
        metrics_mod._CACHE.clear()
        before = self.client.get("/api/metrics/summary?days=23").json()["totals"]
        with SessionLocal() as db:
            db.add_all(
                [
                    DailyStat(
                        user_id=-1,
                        day=today,
                        screen_minutes=999,
                        focus_minutes=100,
                    ),
                    BrowserUsage(
                        user_id=-1,
                        day=today,
                        browser="Chrome",
                        device="legacy",
                        domain="legacy.example",
                        label="Legacy",
                        minutes=999,
                        seconds=59940,
                        opens=10,
                    ),
                ]
            )
            db.commit()
        metrics_mod._CACHE.clear()
        main_mod._invalidate_read_cache()
        after = self.client.get("/api/metrics/summary?days=23").json()["totals"]
        self.assertEqual(after["screen_minutes"], before["screen_minutes"])
        self.assertEqual(after["browser_minutes"], before["browser_minutes"])
        self.assertEqual(after["active_users"], before["active_users"])
        self.assertLessEqual(after["activation_rate_pct"], 100)

    def test_env_bool_treats_blank_as_default(self) -> None:
        with mock.patch.dict(os.environ, {"TEST_FLAG": "   "}, clear=False):
            self.assertTrue(_env_bool("TEST_FLAG", True))
            self.assertFalse(_env_bool("TEST_FLAG", False))

    def test_cross_midnight_focus_session_preserves_day_one_on_day_two_race(
        self,
    ) -> None:
        """A concurrent-insert IntegrityError on day 2 must not roll back day 1."""
        today = date.today()
        tomorrow = today + timedelta(days=1)
        with SessionLocal() as db:
            db.add(
                DailyStat(
                    user_id=self.user_id,
                    day=today,
                    focus_minutes=10,
                    screen_minutes=0,
                )
            )
            db.commit()

        real_commit = OrmSession.commit
        raced = {"done": False}

        def racing_commit(sess: OrmSession) -> None:
            if not raced["done"] and any(
                isinstance(obj, DailyStat) and obj.day == tomorrow
                for obj in sess.new
            ):
                raced["done"] = True
                # Simulate another worker inserting tomorrow's DailyStat first.
                with SessionLocal() as other:
                    other.add(
                        DailyStat(
                            user_id=self.user_id,
                            day=tomorrow,
                            focus_minutes=5,
                            screen_minutes=0,
                        )
                    )
                    other.commit()
                raise IntegrityError("INSERT", {}, Exception("unique"))
            real_commit(sess)

        with mock.patch.object(OrmSession, "commit", racing_commit):
            res = self.client.post(
                "/api/focus-sessions",
                json={
                    "minutes": 60,
                    "label": "Midnight",
                    "started_at": f"{today.isoformat()}T23:30:00",
                },
            )
        self.assertEqual(res.status_code, 201, res.text)
        self.assertTrue(raced["done"])
        with SessionLocal() as db:
            d1 = db.scalar(
                select(DailyStat).where(
                    DailyStat.user_id == self.user_id, DailyStat.day == today
                )
            )
            d2 = db.scalar(
                select(DailyStat).where(
                    DailyStat.user_id == self.user_id, DailyStat.day == tomorrow
                )
            )
            self.assertIsNotNone(d1)
            self.assertIsNotNone(d2)
            assert d1 is not None and d2 is not None
            self.assertEqual(d1.focus_minutes, 40)
            self.assertEqual(d2.focus_minutes, 35)

    def test_apps_analysis_clamps_pre_midnight_session_start(self) -> None:
        today = date.today()
        yesterday = today - timedelta(days=1)
        with SessionLocal() as db:
            db.add(
                AppSession(
                    user_id=self.user_id,
                    day=today,
                    package="com.example.clamp",
                    app_name="Clamp App",
                    start=datetime.combine(yesterday, time(23, 55)),
                    end=datetime.combine(today, time(0, 15)),
                    minutes=20,
                )
            )
            db.commit()
        body = self.client.get("/api/usage/analysis?days=1").json()
        self.assertEqual(body["summary"]["avg_first_open"], "00:00")
        self.assertEqual(body["summary"]["avg_last_close"], "00:15")
        self.assertEqual(body["hourly"][0]["opens"], 1)
        self.assertEqual(body["hourly"][23]["opens"], 0)

    def test_day_detail_rejects_boundary_dates_without_500(self) -> None:
        """date.min / date.max must return 400 rather than 500 OverflowError."""
        for boundary in ("0001-01-01", "9999-12-31"):
            res = self.client.get(f"/api/day/{boundary}")
            self.assertEqual(res.status_code, 400, f"{boundary}: {res.text}")
        for valid_edge in ("0001-01-02", "9999-12-30"):
            res = self.client.get(f"/api/day/{valid_edge}")
            self.assertEqual(res.status_code, 200, f"{valid_edge}: {res.text}")

    def test_browser_ingest_summary_isolates_accounts(self) -> None:
        """Account-wide day summary must never leak another user's browsing."""
        today = date.today().isoformat()
        other_suffix = uuid.uuid4().hex
        other_token = f"lv1_other_{other_suffix}"
        other_device = f"other-device-{other_suffix}"
        with SessionLocal() as db:
            other_user = User(
                google_sub=f"other-{other_suffix}",
                email=f"other-{other_suffix}@example.com",
            )
            db.add(other_user)
            db.commit()
            db.refresh(other_user)
            db.add(
                Device(
                    user_id=other_user.id,
                    name="Other browser",
                    token_hash=hash_token(other_token),
                    token_hint="lv1_oth…",
                )
            )
            db.commit()

        # User A syncs a distinctive domain.
        r_a = self.client.post(
            "/api/ingest/browser",
            headers=self.device_headers,
            json={
                "day": today,
                "browser": "Chrome",
                "sites": [
                    {
                        "domain": "private-a.example",
                        "label": "Private A",
                        "minutes": 50,
                        "seconds": 3000,
                        "opens": 4,
                    }
                ],
                "sessions": [
                    {
                        "domain": "private-a.example",
                        "start": f"{today}T08:00:00",
                        "end": f"{today}T08:50:00",
                        "minutes": 50,
                    }
                ],
            },
        )
        self.assertEqual(r_a.status_code, 200, r_a.text)

        # User B sends an empty paired sync and must see zeros, not User A's totals.
        anon = TestClient(app)
        r_b = anon.post(
            "/api/ingest/browser",
            headers={
                "X-Liveit-Token": other_token,
                "X-Liveit-Device": other_device,
            },
            json={"day": today, "browser": "Firefox", "sites": [], "sessions": []},
        )
        self.assertEqual(r_b.status_code, 200, r_b.text)
        summary_b = r_b.json()["summary"]
        self.assertEqual(summary_b["day"], today)
        self.assertEqual(summary_b["total_seconds"], 0)
        self.assertEqual(summary_b["total_minutes"], 0)
        self.assertEqual(summary_b["opens"], 0)
        self.assertEqual(summary_b["sites"], [])
        self.assertIsNone(summary_b["first_open"])
        self.assertIsNone(summary_b["last_close"])

    def test_undated_focus_session_stays_on_today_near_midnight(self) -> None:
        from app.routers import goals as goals_router

        today = date.today()
        late_utc = datetime(today.year, today.month, today.day, 22, 46, 0)
        early_utc = datetime(today.year, today.month, today.day, 0, 5, 0)

        with mock.patch.object(goals_router, "utcnow", return_value=late_utc):
            r_late = self.client.post(
                "/api/focus-sessions", json={"minutes": 90, "label": "Deep"}
            )
            self.assertEqual(r_late.status_code, 201, r_late.text)
            self.assertEqual(r_late.json()["focus_minutes"], 90)

        with mock.patch.object(goals_router, "utcnow", return_value=early_utc):
            r_early = self.client.post(
                "/api/focus-sessions", json={"minutes": 30, "label": "Sprint"}
            )
            self.assertEqual(r_early.status_code, 201, r_early.text)
            self.assertEqual(r_early.json()["focus_minutes"], 120)

        stats = self.client.get("/api/focus/stats?days=30").json()
        self.assertEqual(stats["summary"]["total_minutes"], 120)
        self.assertEqual(stats["summary"]["sessions"], 2)
        self.assertEqual(sum(row["minutes"] for row in stats["daily"]), 120)

    def test_recompute_hourly_uses_session_day_category(self) -> None:
        """A package reclassified later must not reclassify older sessions."""
        day1 = date.today() - timedelta(days=3)
        day2 = date.today() - timedelta(days=2)
        with SessionLocal() as db:
            db.add_all(
                [
                    AppUsage(
                        user_id=self.user_id,
                        day=day1,
                        package="com.example.note",
                        app_name="Note",
                        category="Social",
                        minutes=60,
                    ),
                    AppUsage(
                        user_id=self.user_id,
                        day=day2,
                        package="com.example.note",
                        app_name="Note",
                        category="Productivity",
                        minutes=60,
                    ),
                    AppSession(
                        user_id=self.user_id,
                        day=day1,
                        package="com.example.note",
                        app_name="Note",
                        start=datetime.combine(day1, time(10, 0)),
                        end=datetime.combine(day1, time(11, 0)),
                        minutes=60,
                    ),
                    AppSession(
                        user_id=self.user_id,
                        day=day2,
                        package="com.example.note",
                        app_name="Note",
                        start=datetime.combine(day2, time(10, 0)),
                        end=datetime.combine(day2, time(11, 0)),
                        minutes=60,
                    ),
                    HourlyStat(
                        user_id=self.user_id,
                        day=day1,
                        hour=10,
                        focus_minutes=55,
                        screen_minutes=60,
                    ),
                    HourlyStat(
                        user_id=self.user_id,
                        day=day2,
                        hour=10,
                        focus_minutes=0,
                        screen_minutes=60,
                    ),
                ]
            )
            db.commit()
            recompute_daily_stats(db, self.user_id)
            rows = {
                row.day: row
                for row in db.scalars(
                    select(HourlyStat).where(
                        HourlyStat.user_id == self.user_id,
                        HourlyStat.day.in_([day1, day2]),
                        HourlyStat.hour == 10,
                    )
                ).all()
            }
            self.assertEqual(rows[day1].focus_minutes, 0)
            self.assertEqual(rows[day2].focus_minutes, 60)

    def test_activity_week_heatmap_uses_session_day_category(self) -> None:
        day1 = date.today() - timedelta(days=2)
        day2 = date.today() - timedelta(days=1)
        with SessionLocal() as db:
            db.add_all(
                [
                    AppUsage(
                        user_id=self.user_id,
                        day=day1,
                        package="com.example.note",
                        app_name="Note",
                        category="Social",
                        minutes=60,
                    ),
                    AppUsage(
                        user_id=self.user_id,
                        day=day2,
                        package="com.example.note",
                        app_name="Note",
                        category="Productivity",
                        minutes=60,
                    ),
                    AppSession(
                        user_id=self.user_id,
                        day=day1,
                        package="com.example.note",
                        app_name="Note",
                        start=datetime.combine(day1, time(10, 0)),
                        end=datetime.combine(day1, time(11, 0)),
                        minutes=60,
                    ),
                    AppSession(
                        user_id=self.user_id,
                        day=day2,
                        package="com.example.note",
                        app_name="Note",
                        start=datetime.combine(day2, time(10, 0)),
                        end=datetime.combine(day2, time(11, 0)),
                        minutes=60,
                    ),
                    HourlyStat(
                        user_id=self.user_id,
                        day=day1,
                        hour=10,
                        focus_minutes=0,
                        screen_minutes=60,
                    ),
                    HourlyStat(
                        user_id=self.user_id,
                        day=day2,
                        hour=10,
                        focus_minutes=0,
                        screen_minutes=60,
                    ),
                ]
            )
            db.commit()
        body = self.client.get("/api/activity?range=week").json()
        cells = {
            (row["date"], row["hour"]): row
            for row in body["heatmap"]["hours"]
        }
        cell1 = cells[(day1.isoformat(), 10)]
        cell2 = cells[(day2.isoformat(), 10)]
        self.assertEqual(cell1["value"], 0)
        self.assertEqual(cell1["screen"], 60)
        self.assertEqual(cell2["value"], 60)
        self.assertEqual(cell2["screen"], 0)

    def test_activity_week_heatmap_midnight_end_does_not_wipe_next_day(self) -> None:
        """A session ending exactly at 00:00 must not mark the next day as session-backed."""
        today = date.today()
        yesterday = today - timedelta(days=1)
        with SessionLocal() as db:
            db.add_all(
                [
                    AppUsage(
                        user_id=self.user_id,
                        day=yesterday,
                        package="com.example.work",
                        app_name="Work",
                        category="Productivity",
                        minutes=60,
                    ),
                    AppSession(
                        user_id=self.user_id,
                        day=yesterday,
                        package="com.example.work",
                        app_name="Work",
                        start=datetime.combine(yesterday, time(23, 0)),
                        end=datetime.combine(today, time(0, 0)),
                        minutes=60,
                    ),
                    HourlyStat(
                        user_id=self.user_id,
                        day=yesterday,
                        hour=23,
                        focus_minutes=60,
                        screen_minutes=60,
                    ),
                    HourlyStat(
                        user_id=self.user_id,
                        day=today,
                        hour=10,
                        focus_minutes=40,
                        screen_minutes=60,
                    ),
                ]
            )
            db.commit()
        body = self.client.get("/api/activity?range=week").json()
        cells = {
            (row["date"], row["hour"]): row
            for row in body["heatmap"]["hours"]
        }
        yesterday_cell = cells[(yesterday.isoformat(), 23)]
        self.assertEqual(yesterday_cell["value"], 60)
        self.assertEqual(yesterday_cell["screen"], 0)
        today_cell = cells[(today.isoformat(), 10)]
        self.assertEqual(today_cell["value"], 40)
        self.assertEqual(today_cell["screen"], 20)

    def test_device_cap_excludes_expired_tokens(self) -> None:
        """Expired-but-unrevoked tokens must not block re-pairing."""
        from app.routers.devices import MAX_DEVICES_PER_USER

        suffix = uuid.uuid4().hex
        expired_at = utcnow() - timedelta(days=1)
        with SessionLocal() as db:
            db.add_all(
                [
                    Device(
                        user_id=self.user_id,
                        name=f"Expired {index}",
                        token_hash=hash_token(f"lv1_exp_{suffix}_{index}"),
                        token_hint="lv1_exp…",
                        expires_at=expired_at,
                        revoked=False,
                    )
                    for index in range(MAX_DEVICES_PER_USER)
                ]
            )
            db.commit()
        response = self.client.post("/api/devices", json={"name": "Replacement"})
        self.assertEqual(response.status_code, 201, response.text)

    def test_day_detail_spill_session_uses_previous_day_category(self) -> None:
        today = date.today()
        yesterday = today - timedelta(days=1)
        with SessionLocal() as db:
            db.add_all(
                [
                    AppUsage(
                        user_id=self.user_id,
                        day=yesterday,
                        package="com.example.note",
                        app_name="Note",
                        category="Learning",
                        minutes=60,
                    ),
                    AppUsage(
                        user_id=self.user_id,
                        day=today,
                        package="com.example.note",
                        app_name="Note",
                        category="Social",
                        minutes=30,
                    ),
                    AppSession(
                        user_id=self.user_id,
                        day=yesterday,
                        package="com.example.note",
                        app_name="Note",
                        start=datetime.combine(yesterday, time(23, 30)),
                        end=datetime.combine(today, time(0, 30)),
                        minutes=60,
                    ),
                ]
            )
            db.commit()
        body = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(body["hourly"][0]["focus"], 30)


if __name__ == "__main__":
    unittest.main()
