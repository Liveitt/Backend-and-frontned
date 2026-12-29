"""Regression tests for the follow-up audit fixes.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_audit_followup -v
"""

import os
import tempfile
import unittest
import uuid
from datetime import date, datetime, time, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-followup-")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_TMP}/followup.db")
os.environ.setdefault("AUDIT_LOG_ENABLED", "false")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.focus_split import recompute_daily_stats  # noqa: E402
from app.main import _cap_unbound_device_expiry, app  # noqa: E402
from app.models import (  # noqa: E402
    AppSession,
    AppUsage,
    AuthSession,
    BrowserSession,
    Device,
    HourlyStat,
    Profile,
    User,
)
from app.routers import devices as devices_router  # noqa: E402
from app.scope import hash_token  # noqa: E402
from app.timeutil import utcnow  # noqa: E402


class AuditFollowupTest(unittest.TestCase):
    def setUp(self) -> None:
        self.client_cm = TestClient(app)
        self.client_cm.__enter__()
        suffix = uuid.uuid4().hex
        self.session = f"followup-{suffix}"
        self.token = f"lv1_followup_{suffix}"
        self.device = f"followup-device-{suffix}"
        with SessionLocal() as db:
            user = User(
                google_sub=f"followup-{suffix}",
                email=f"followup-{suffix}@example.com",
            )
            db.add(user)
            db.commit()
            db.refresh(user)
            self.user_id = user.id
            db.add_all(
                [
                    AuthSession(
                        token=None,
                        token_hash=hash_token(self.session),
                        user_id=user.id,
                        expires_at=utcnow() + timedelta(days=1),
                    ),
                    Profile(user_id=user.id, name="Followup", handle="followup"),
                    Device(
                        user_id=user.id,
                        name="Followup device",
                        token_hash=hash_token(self.token),
                        token_hint="lv1_followup…",
                    ),
                ]
            )
            db.commit()
        self.client = TestClient(app)
        self.client.cookies.set("liveit_session", self.session)
        self.headers = {
            "X-Liveit-Token": self.token,
            "X-Liveit-Device": self.device,
        }

    def tearDown(self) -> None:
        self.client_cm.__exit__(None, None, None)

    def test_non_focus_spill_does_not_overwrite_phone_hourly_focus(self) -> None:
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
                        hour=0,
                        focus_minutes=40,
                        screen_minutes=60,
                    ),
                ]
            )
            db.commit()

        day_body = self.client.get(f"/api/day/{today.isoformat()}").json()
        self.assertEqual(day_body["hourly"][0]["focus"], 40)

        activity = self.client.get("/api/activity?range=week").json()
        cells = {
            (row["date"], row["hour"]): row
            for row in activity["heatmap"]["hours"]
        }
        cell = cells[(today.isoformat(), 0)]
        self.assertEqual(cell["value"], 40)
        self.assertEqual(cell["screen"], 20)

        with SessionLocal() as db:
            recompute_daily_stats(db, self.user_id)
            row = db.scalar(
                select(HourlyStat).where(
                    HourlyStat.user_id == self.user_id,
                    HourlyStat.day == today,
                    HourlyStat.hour == 0,
                )
            )
            self.assertIsNotNone(row)
            assert row is not None
            self.assertEqual(row.focus_minutes, 40)

    def test_migrated_unbound_tokens_are_capped_to_claim_grace(self) -> None:
        with SessionLocal() as db:
            device = Device(
                user_id=self.user_id,
                name="Legacy unbound",
                token_hash=hash_token(f"legacy-{uuid.uuid4().hex}"),
                token_hint="legacy…",
                device_id=None,
                expires_at=utcnow() + timedelta(days=180),
            )
            db.add(device)
            db.commit()
            device_id = device.id

        _cap_unbound_device_expiry()

        with SessionLocal() as db:
            row = db.get(Device, device_id)
            self.assertIsNotNone(row)
            assert row is not None
            self.assertLessEqual(
                row.expires_at,
                utcnow() + devices_router.UNBOUND_TOKEN_GRACE + timedelta(seconds=5),
            )

    def test_sessions_entirely_on_adjacent_day_are_ignored(self) -> None:
        today = date.today()
        tomorrow = today + timedelta(days=1)
        response = self.client.post(
            "/api/ingest/usage",
            headers=self.headers,
            json={
                "day": today.isoformat(),
                "screen_minutes": 10,
                "apps": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work",
                        "category": "Productivity",
                        "minutes": 10,
                    }
                ],
                "sessions": [
                    {
                        "package": "com.example.work",
                        "app_name": "Work",
                        "start": f"{tomorrow.isoformat()}T09:00:00",
                        "end": f"{tomorrow.isoformat()}T10:00:00",
                        "minutes": 60,
                    }
                ],
                "hourly": [{"hour": 9, "focus_minutes": 0, "screen_minutes": 0}],
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["sessions"], 0)
        with SessionLocal() as db:
            self.assertIsNone(
                db.scalar(
                    select(AppSession).where(
                        AppSession.user_id == self.user_id,
                        AppSession.day == today,
                    )
                )
            )
            self.assertIsNone(
                db.scalar(
                    select(HourlyStat).where(
                        HourlyStat.user_id == self.user_id,
                        HourlyStat.day == tomorrow,
                    )
                )
            )

        browser = self.client.post(
            "/api/ingest/browser",
            headers=self.headers,
            json={
                "day": today.isoformat(),
                "sites": [
                    {
                        "domain": "example.com",
                        "minutes": 1,
                        "seconds": 60,
                        "opens": 1,
                    }
                ],
                "sessions": [
                    {
                        "domain": "example.com",
                        "start": f"{tomorrow.isoformat()}T09:00:00",
                        "end": f"{tomorrow.isoformat()}T10:00:00",
                        "minutes": 60,
                    }
                ],
            },
        )
        self.assertEqual(browser.status_code, 200, browser.text)
        self.assertEqual(browser.json()["sessions"], 0)
        with SessionLocal() as db:
            self.assertIsNone(
                db.scalar(
                    select(BrowserSession).where(
                        BrowserSession.user_id == self.user_id
                    )
                )
            )

    def test_focus_stats_counts_midnight_session_on_day_with_minutes(self) -> None:
        today = date.today()
        yesterday = today - timedelta(days=1)
        response = self.client.post(
            "/api/focus-sessions",
            json={
                "minutes": 1,
                "label": "Midnight",
                "started_at": f"{yesterday.isoformat()}T23:59:30",
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        stats = self.client.get("/api/focus/stats?days=30").json()
        self.assertEqual(stats["summary"]["active_days"], 1)
        daily = {row["date"]: row for row in stats["daily"]}
        self.assertEqual(daily[yesterday.isoformat()]["sessions"], 0)
        self.assertEqual(daily[today.isoformat()]["sessions"], 1)
        self.assertGreaterEqual(daily[today.isoformat()]["minutes"], 1)

    def test_late_night_minutes_and_nights_use_same_window(self) -> None:
        today = date.today()
        start = today - timedelta(days=6)
        suffix = uuid.uuid4().hex
        with SessionLocal() as db:
            user = User(
                google_sub=f"late-{suffix}",
                email=f"late-{suffix}@example.com",
            )
            db.add(user)
            db.commit()
            db.refresh(user)
            db.add_all(
                [
                    AuthSession(
                        token=None,
                        token_hash=hash_token(f"late-session-{suffix}"),
                        user_id=user.id,
                        expires_at=utcnow() + timedelta(days=1),
                    ),
                    Profile(user_id=user.id, name="Late", handle="late"),
                    # This post-midnight row belongs to the night before the
                    # window starts, so it must not count as a night or minute.
                    HourlyStat(
                        user_id=user.id,
                        day=start,
                        hour=1,
                        focus_minutes=0,
                        screen_minutes=20,
                    ),
                ]
            )
            db.commit()
        self.client.cookies.set("liveit_session", f"late-session-{suffix}")
        insights = self.client.get("/api/insights?days=7").json()
        patterns = self.client.get("/api/patterns?days=7").json()
        self.assertEqual(insights["summary"]["late_night_minutes"], 0)
        self.assertEqual(insights["summary"]["late_night_nights"], 0)
        self.assertEqual(patterns["patterns"]["late_night_minutes"], 0)
        self.assertEqual(patterns["patterns"]["late_night_nights"], 0)


if __name__ == "__main__":
    unittest.main()
