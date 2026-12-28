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

    def test_day_detail_subminute_midnight_spill_keeps_hourly_focus(self) -> None:
        """A spill session with no whole-minute slice on today must not wipe today's hourly focus."""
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
                        minutes=30,
                    ),
                    AppSession(
                        user_id=self.user_id,
                        day=yesterday,
                        package="com.example.work",
                        app_name="Work",
                        start=datetime.combine(yesterday, time(23, 30, 0)),
                        end=datetime.combine(today, time(0, 0, 30)),
                        minutes=30,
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
        day_body = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(day_body["hourly"][10]["focus"], 40)

    def test_overlapping_focus_sessions_cap_hourly_focus_at_60(self) -> None:
        today = date.today()
        with SessionLocal() as db:
            db.add_all(
                [
                    AppUsage(
                        user_id=self.user_id,
                        day=today,
                        package="com.example.work",
                        app_name="Work",
                        category="Productivity",
                        minutes=60,
                    ),
                    AppSession(
                        user_id=self.user_id,
                        day=today,
                        package="com.example.work",
                        app_name="Work",
                        start=datetime.combine(today, time(10, 0)),
                        end=datetime.combine(today, time(10, 45)),
                        minutes=45,
                    ),
                    AppSession(
                        user_id=self.user_id,
                        day=today,
                        package="com.example.work",
                        app_name="Work",
                        start=datetime.combine(today, time(10, 15)),
                        end=datetime.combine(today, time(10, 55)),
                        minutes=40,
                    ),
                    HourlyStat(
                        user_id=self.user_id,
                        day=today,
                        hour=10,
                        focus_minutes=60,
                        screen_minutes=60,
                    ),
                ]
            )
            db.commit()
        day_body = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(day_body["hourly"][10]["focus"], 60)
        act_body = self.client.get("/api/activity?range=week").json()
        cells = {
            (row["date"], row["hour"]): row
            for row in act_body["heatmap"]["hours"]
        }
        self.assertEqual(cells[(today.isoformat(), 10)]["value"], 60)

    def test_multiday_app_endpoints_use_latest_day_category(self) -> None:
        """Reclassifying an app on a newer day must reflect across multi-day summaries."""
        today = date.today()
        yesterday = today - timedelta(days=1)
        pkg = "com.example.reclass"
        with SessionLocal() as db:
            db.add_all(
                [
                    AppUsage(
                        user_id=self.user_id,
                        day=yesterday,
                        package=pkg,
                        app_name="Reclass",
                        category="Social",
                        minutes=45,
                    ),
                    AppUsage(
                        user_id=self.user_id,
                        day=today,
                        package=pkg,
                        app_name="Reclass",
                        category="Productivity",
                        minutes=30,
                    ),
                ]
            )
            db.commit()

        apps_body = self.client.get("/api/apps?days=7").json()
        self.assertEqual(apps_body["today"][0]["category"], "Productivity")
        self.assertTrue(apps_body["today"][0]["focus"])
        self.assertEqual(apps_body["range"][0]["category"], "Productivity")
        self.assertTrue(apps_body["range"][0]["focus"])
        self.assertEqual(
            apps_body["popular"]["week"]["category"], "Productivity"
        )

        analysis_body = self.client.get(
            f"/api/apps/{pkg}/analysis?days=7"
        ).json()
        self.assertEqual(analysis_body["category"], "Productivity")

        report_body = self.client.get("/api/report?days=7").json()
        self.assertEqual(report_body["apps"][0]["category"], "Productivity")
        self.assertTrue(report_body["apps"][0]["focus"])

        insights_body = self.client.get("/api/insights?days=7").json()
        self.assertEqual(insights_body["apps"][0]["category"], "Productivity")
        self.assertTrue(insights_body["apps"][0]["focus"])

        analytics_body = self.client.get("/api/analytics?days=7").json()
        self.assertEqual(analytics_body["apps"][0]["category"], "Productivity")

    def test_concurrent_device_create_respects_cap(self) -> None:
        from concurrent.futures import ThreadPoolExecutor

        from app.routers.devices import MAX_DEVICES_PER_USER

        suffix = uuid.uuid4().hex
        future = utcnow() + timedelta(days=1)
        # setUp already created 1 active device; leave room for strictly 2 more.
        with SessionLocal() as db:
            db.add_all(
                [
                    Device(
                        user_id=self.user_id,
                        name=f"Active {index}",
                        token_hash=hash_token(f"lv1_act_{suffix}_{index}"),
                        token_hint="lv1_act…",
                        expires_at=future,
                        revoked=False,
                    )
                    for index in range(MAX_DEVICES_PER_USER - 3)
                ]
            )
            db.commit()

        session_cookie = self.client.cookies.get("liveit_session")

        def mint(i: int) -> int:
            local = TestClient(app)
            local.cookies.set("liveit_session", session_cookie)
            return local.post(
                "/api/devices", json={"name": f"Race {i}"}
            ).status_code

        with ThreadPoolExecutor(max_workers=6) as pool:
            statuses = list(pool.map(mint, range(6)))

        self.assertEqual(statuses.count(201), 2, statuses)
        self.assertEqual(statuses.count(429), 4, statuses)

    def test_revoke_already_revoked_device_preserves_reason(self) -> None:
        suffix = uuid.uuid4().hex
        with SessionLocal() as db:
            row = Device(
                user_id=self.user_id,
                name="Compromised",
                token_hash=hash_token(f"lv1_comp_{suffix}"),
                token_hint="lv1_comp…",
                revoked=True,
                revoked_reason="device_mismatch",
            )
            db.add(row)
            db.commit()
            public_id = row.public_id

        response = self.client.post(f"/api/devices/{public_id}/revoke")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(
            response.json()["device"]["revoked_reason"], "device_mismatch"
        )

    def test_concurrent_first_bind_triggers_mismatch_not_overwrite(self) -> None:
        from app.scope import device_from_token

        raw = f"lv1_race_{uuid.uuid4().hex}"
        with SessionLocal() as db:
            row = Device(
                user_id=self.user_id,
                name="Unbound",
                token_hash=hash_token(raw),
                token_hint="lv1_rac…",
                expires_at=utcnow() + timedelta(hours=1),
                revoked=False,
            )
            db.add(row)
            db.commit()
            dev_id = row.id

        # Hold two stale sessions that both observed device_id=None before
        # a winning session atomically binds the token to device-a.
        with SessionLocal() as db_same, SessionLocal() as db_attacker:
            self.assertIsNone(db_same.get(Device, dev_id).device_id)
            self.assertIsNone(db_attacker.get(Device, dev_id).device_id)

            with SessionLocal() as db_winner:
                user_ok, _dev_ok, reason_ok = device_from_token(
                    db_winner, raw, "device-a"
                )
                self.assertEqual(reason_ok, "ok")
                self.assertIsNotNone(user_ok)

            # Racing request from the same install id sees rowcount=0,
            # reloads the bound row, and succeeds cleanly without lockdown.
            user_same, _dev_same, reason_same = device_from_token(
                db_same, raw, "device-a"
            )
            self.assertEqual(reason_same, "ok")
            self.assertIsNotNone(user_same)

            # Racing request from a different install id sees rowcount=0,
            # reloads device-a, and triggers the mismatch lockdown instead of
            # silently overwriting device_id.
            user_bad, _dev_bad, reason_bad = device_from_token(
                db_attacker, raw, "device-b"
            )
            self.assertIsNone(user_bad)
            self.assertEqual(reason_bad, "device-mismatch")

        with SessionLocal() as db:
            bound_row = db.get(Device, dev_id)
            self.assertTrue(bound_row.revoked)
            self.assertEqual(bound_row.device_id, "device-a")
            self.assertEqual(bound_row.revoked_reason, "device_mismatch")

    def test_rate_limiter_hit_all_no_bucket_bloat_or_nat_drain(self) -> None:
        from app.core.middleware import _SlidingWindow

        window = _SlidingWindow(limit=2, window_seconds=60)
        # Exhaust one token key behind a shared NAT IP.
        self.assertTrue(window.hit_all(["ip:shared", "token:bad"])[0])
        self.assertTrue(window.hit_all(["ip:shared", "token:bad"])[0])
        # Increase IP limit via a second window to verify rejected token
        # requests do not drain a healthy shared IP bucket.
        nat = _SlidingWindow(limit=5, window_seconds=60)
        for _ in range(5):
            self.assertTrue(nat.hit_all(["token:bad"])[0])
        # token:bad is now exhausted; 10 rejected calls must leave ip:shared untouched.
        for _ in range(10):
            allowed, remaining, _reset = nat.hit_all(["ip:shared", "token:bad"])
            self.assertFalse(allowed)
            self.assertEqual(remaining, 0)
        self.assertNotIn("ip:shared", nat._buckets)
        # Once ip:flood is exhausted, random bearer tokens must not create buckets.
        for _ in range(2):
            self.assertTrue(window.hit_all(["ip:flood"])[0])
        for i in range(50):
            allowed, _rem, _res = window.hit_all(["ip:flood", f"token:rand-{i}"])
            self.assertFalse(allowed)
        self.assertNotIn("token:rand-0", window._buckets)
        self.assertNotIn("token:rand-49", window._buckets)

    def test_secure_cookie_never_downgrades_https_via_xfp_header(self) -> None:
        from starlette.requests import Request as StarletteRequest

        from app.routers import auth as auth_router

        scope = {
            "type": "http",
            "method": "GET",
            "scheme": "https",
            "path": "/api/auth/google/login",
            "headers": [(b"x-forwarded-proto", b"http")],
            "query_string": b"",
            "server": ("example.com", 443),
        }
        req = StarletteRequest(scope)
        self.assertTrue(auth_router._secure_cookie(req))

    def test_metrics_excludes_expired_devices(self) -> None:
        from app.routers import metrics as metrics_router

        metrics_router._CACHE.clear()
        before = self.client.get("/api/metrics/summary?days=13").json()["totals"]
        with SessionLocal() as db:
            db.add(
                Device(
                    user_id=self.user_id,
                    name="Expired Metrics Device",
                    token_hash=hash_token(f"lv1_mexp_{uuid.uuid4().hex}"),
                    token_hint="lv1_mex…",
                    expires_at=utcnow() - timedelta(minutes=5),
                    revoked=False,
                )
            )
            db.commit()
        metrics_router._CACHE.clear()
        after = self.client.get("/api/metrics/summary?days=13").json()["totals"]
        self.assertEqual(after["paired_devices"], before["paired_devices"])

    def test_activity_and_browser_do_not_deadlock_queue_pool(self) -> None:
        """Parent handlers must not hold a QueuePool connection across gather()."""
        import inspect

        from app.routers import activity as activity_router
        from app.routers import browser as browser_router

        self.assertNotIn("db", inspect.signature(activity_router.activity).parameters)
        self.assertNotIn(
            "db", inspect.signature(browser_router.browser_report).parameters
        )
        r_act = self.client.get("/api/activity?range=week")
        r_br = self.client.get("/api/browser?days=7")
        self.assertEqual(r_act.status_code, 200, r_act.text)
        self.assertEqual(r_br.status_code, 200, r_br.text)

    def test_yesterday_spill_does_not_wipe_today_sessionless_hourly_focus(
        self,
    ) -> None:
        """A cross-midnight spill from yesterday must not wipe today's untouched HourlyStat hours."""
        today = date.today()
        yesterday = today - timedelta(days=1)
        with SessionLocal() as db:
            db.add_all(
                [
                    AppUsage(
                        user_id=self.user_id,
                        day=yesterday,
                        package="com.example.social",
                        app_name="Social",
                        category="Social",
                        minutes=60,
                    ),
                    AppSession(
                        user_id=self.user_id,
                        day=yesterday,
                        package="com.example.social",
                        app_name="Social",
                        start=datetime.combine(yesterday, time(23, 30)),
                        end=datetime.combine(today, time(0, 30)),
                        minutes=60,
                    ),
                    HourlyStat(
                        user_id=self.user_id,
                        day=today,
                        hour=10,
                        focus_minutes=45,
                        screen_minutes=60,
                    ),
                ]
            )
            db.commit()

        day_body = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(day_body["hourly"][10]["focus"], 45)

        act_body = self.client.get("/api/activity?range=week").json()
        cells = {
            (row["date"], row["hour"]): row
            for row in act_body["heatmap"]["hours"]
        }
        self.assertEqual(cells[(today.isoformat(), 10)]["value"], 45)
        self.assertEqual(cells[(today.isoformat(), 10)]["screen"], 15)

        with SessionLocal() as db:
            recompute_daily_stats(db, self.user_id)
            row = db.scalar(
                select(HourlyStat).where(
                    HourlyStat.user_id == self.user_id,
                    HourlyStat.day == today,
                    HourlyStat.hour == 10,
                )
            )
            self.assertIsNotNone(row)
            self.assertEqual(row.focus_minutes, 45)

    def test_read_cache_excludes_export_and_ignores_unauth_writes(self) -> None:
        from app.core import middleware
        from app.main import _read_cache

        self.assertIn("/api/export", middleware._SENSITIVE_PREFIXES)
        _read_cache.clear()
        self.assertEqual(self.client.get("/api/export?days=7").status_code, 200)
        self.assertEqual(len(_read_cache), 0)

        self.assertEqual(self.client.get("/api/apps?days=7").status_code, 200)
        self.assertGreater(len(_read_cache), 0)

        # An anonymous 401 POST must not wipe authenticated users' cached reads.
        anon = TestClient(app)
        self.assertEqual(
            anon.post("/api/goals", json={"title": "blocked"}).status_code, 401
        )
        self.assertGreater(len(_read_cache), 0)

        # An authenticated write must still invalidate the cache.
        self.assertEqual(
            self.client.post("/api/goals", json={"title": "real"}).status_code,
            201,
        )
        self.assertEqual(len(_read_cache), 0)

    def test_streamed_http2_body_over_limit_returns_413(self) -> None:
        import asyncio

        from app.core.middleware import MAX_REQUEST_BYTES

        session_cookie = self.client.cookies.get("liveit_session")
        big_payload = (
            b'{"message":"' + (b"x" * (MAX_REQUEST_BYTES + 10_000)) + b'"}'
        )

        async def run_request() -> int:
            sent = False

            async def receive():
                nonlocal sent
                if not sent:
                    sent = True
                    return {
                        "type": "http.request",
                        "body": big_payload,
                        "more_body": False,
                    }
                return {"type": "http.request", "body": b"", "more_body": False}

            status_code = 0

            async def send(message):
                nonlocal status_code
                if message["type"] == "http.response.start":
                    status_code = message["status"]

            scope = {
                "type": "http",
                "asgi": {"version": "3.0"},
                "http_version": "2",
                "method": "POST",
                "scheme": "http",
                "path": "/api/feedback",
                "raw_path": b"/api/feedback",
                "query_string": b"",
                "headers": [
                    (b"host", b"testserver"),
                    (b"content-type", b"application/json"),
                    (b"cookie", f"liveit_session={session_cookie}".encode()),
                ],
                "client": ("127.0.0.1", 12345),
                "server": ("testserver", 80),
            }
            await app(scope, receive, send)
            return status_code

        self.assertEqual(asyncio.run(run_request()), 413)

    def test_late_night_count_never_exceeds_window_days(self) -> None:
        today = date.today()
        start7 = today - timedelta(days=6)
        with SessionLocal() as db:
            db.add(
                HourlyStat(
                    user_id=self.user_id,
                    day=start7,
                    hour=1,
                    focus_minutes=0,
                    screen_minutes=20,
                )
            )
            for offset in range(7):
                db.add(
                    HourlyStat(
                        user_id=self.user_id,
                        day=start7 + timedelta(days=offset),
                        hour=23,
                        focus_minutes=0,
                        screen_minutes=20,
                    )
                )
            db.commit()

        ins = self.client.get("/api/insights?days=7").json()
        pat = self.client.get("/api/patterns?days=7").json()
        self.assertEqual(ins["summary"]["late_night_nights"], 7)
        self.assertEqual(pat["patterns"]["late_night_nights"], 7)
        for item in ins["insights"]:
            self.assertNotIn("8 of 7", item["detail"])

    def test_one_minute_focus_session_at_235930_returns_updated_stat_without_phantom_row(
        self,
    ) -> None:
        today = date.today()
        yesterday = today - timedelta(days=1)
        response = self.client.post(
            "/api/focus-sessions",
            json={
                "minutes": 1,
                "label": "Midnight sprint",
                "started_at": f"{yesterday.isoformat()}T23:59:30",
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        body = response.json()
        self.assertGreaterEqual(body["focus_minutes"], 1)
        self.assertGreater(body["score"], 0)
        with SessionLocal() as db:
            y_stat = db.scalar(
                select(DailyStat).where(
                    DailyStat.user_id == self.user_id,
                    DailyStat.day == yesterday,
                )
            )
            self.assertIsNone(y_stat)

    def test_nul_bytes_in_text_inputs_rejected_with_422(self) -> None:
        self.assertEqual(
            self.client.post(
                "/api/feedback",
                json={"message": "ok", "email": "a\x00b@example.com"},
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                "/api/feedback", json={"message": "hi\x00there"}
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                "/api/goals", json={"title": "bad\x00goal"}
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                "/api/devices", json={"name": "bad\x00device"}
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.patch(
                "/api/profile", json={"name": "bad\x00name"}
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.get("/api/browser?domain=bad%00.com").status_code,
            422,
        )
        self.assertEqual(
            self.client.get("/api/apps/com.bad%00app/analysis").status_code,
            422,
        )

    def test_browser_clean_domain_strips_userinfo_merges_www_and_caps_day_seconds(
        self,
    ) -> None:
        today = date.today().isoformat()
        # Userinfo on loopback must not bypass _is_private_domain; www. and
        # apex entries must merge instead of silently overwriting.
        r1 = self.client.post(
            "/api/ingest/browser",
            headers=self.device_headers,
            json={
                "day": today,
                "sites": [
                    {
                        "domain": "http://user:pass@127.0.0.1:8080/secret",
                        "label": "Local",
                        "minutes": 5,
                        "seconds": 300,
                        "opens": 1,
                    },
                    {
                        "domain": "www.github.com",
                        "label": "GitHub",
                        "minutes": 20,
                        "seconds": 1200,
                        "opens": 5,
                    },
                    {
                        "domain": "github.com",
                        "label": "GitHub",
                        "minutes": 10,
                        "seconds": 600,
                        "opens": 3,
                    },
                ],
            },
        )
        self.assertEqual(r1.status_code, 200, r1.text)
        body1 = r1.json()
        self.assertEqual(body1["sites"], 1)
        self.assertEqual(body1["summary"]["total_seconds"], 1800)
        self.assertEqual(body1["summary"]["opens"], 8)

        # Total seconds across sites on a single day are capped at 86,400.
        r2 = self.client.post(
            "/api/ingest/browser",
            headers=self.device_headers,
            json={
                "day": today,
                "sites": [
                    {
                        "domain": f"site{i}.example",
                        "label": f"Site {i}",
                        "minutes": 1000,
                        "seconds": 60_000,
                        "opens": 1,
                    }
                    for i in range(3)
                ],
            },
        )
        self.assertEqual(r2.status_code, 200, r2.text)
        self.assertLessEqual(r2.json()["summary"]["total_seconds"], 86_400)

    def test_apps_popular_month_not_truncated_by_short_range(self) -> None:
        today = date.today()
        with SessionLocal() as db:
            db.add_all(
                [
                    AppUsage(
                        user_id=self.user_id,
                        day=today - timedelta(days=20),
                        package="com.example.heavy",
                        app_name="Heavy",
                        category="Social",
                        minutes=500,
                    ),
                    AppUsage(
                        user_id=self.user_id,
                        day=today,
                        package="com.example.light",
                        app_name="Light",
                        category="Social",
                        minutes=10,
                    ),
                ]
            )
            db.commit()
        body = self.client.get("/api/apps?days=7").json()
        self.assertEqual(body["popular"]["month"]["package"], "com.example.heavy")
        self.assertEqual(body["popular"]["week"]["package"], "com.example.light")

    def test_profile_allows_punycode_tld_and_ingest_reports_stored_counts(
        self,
    ) -> None:
        r_prof = self.client.patch(
            "/api/profile",
            json={"focus_allowed_domains": ["example.xn--p1ai", "bad!host"]},
        )
        self.assertEqual(r_prof.status_code, 200, r_prof.text)
        self.assertEqual(
            r_prof.json()["focus_allowed_domains"], ["example.xn--p1ai"]
        )

        today = date.today().isoformat()
        r_ing = self.client.post(
            "/api/ingest/usage",
            headers=self.device_headers,
            json={
                "day": today,
                "apps": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work",
                        "category": "Productivity",
                        "minutes": 30,
                    }
                ],
                "hourly": [
                    {"hour": 10, "focus_minutes": 30, "screen_minutes": 30},
                    {"hour": 10, "focus_minutes": 30, "screen_minutes": 30},
                ],
                "sessions": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work",
                        "start": f"{today}T10:00:00",
                        "end": f"{today}T10:30:00",
                        "minutes": 30,
                    },
                    {
                        "package": "com.android.camera",
                        "app_name": "Camera",
                        "start": f"{today}T11:00:00",
                        "end": f"{today}T11:05:00",
                        "minutes": 5,
                    },
                ],
            },
        )
        self.assertEqual(r_ing.status_code, 200, r_ing.text)
        self.assertEqual(r_ing.json()["hourly_buckets"], 1)
        self.assertEqual(r_ing.json()["sessions"], 1)

    def test_device_mismatch_preserves_previously_revoked_reason(self) -> None:
        from app.scope import device_from_token

        old_raw = f"lv1_old_{uuid.uuid4().hex}"
        active_raw = f"lv1_act_{uuid.uuid4().hex}"
        with SessionLocal() as db:
            old_dev = Device(
                user_id=self.user_id,
                name="Old",
                token_hash=hash_token(old_raw),
                token_hint="lv1_old…",
                revoked=True,
                revoked_reason="revoked_by_user",
            )
            active_dev = Device(
                user_id=self.user_id,
                name="Active",
                token_hash=hash_token(active_raw),
                token_hint="lv1_act…",
                device_id="orig-device",
                expires_at=utcnow() + timedelta(days=1),
                revoked=False,
            )
            db.add_all([old_dev, active_dev])
            db.commit()
            old_id, active_id = old_dev.id, active_dev.id

        with SessionLocal() as db:
            user, _dev, reason = device_from_token(db, active_raw, "other-dev")
            self.assertIsNone(user)
            self.assertEqual(reason, "device-mismatch")

        with SessionLocal() as db:
            self.assertEqual(db.get(Device, old_id).revoked_reason, "revoked_by_user")
            self.assertEqual(
                db.get(Device, active_id).revoked_reason, "device_mismatch"
            )


if __name__ == "__main__":
    unittest.main()
