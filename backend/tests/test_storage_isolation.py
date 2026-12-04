"""Verify that each tracker source owns a separate table and write path.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_storage_isolation
"""

import os
import tempfile
import unittest
from datetime import date, datetime, time, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-storage-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/isolation.db"

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.scope import hash_token  # noqa: E402
from app.models import (  # noqa: E402
    AppSession,
    AppUsage,
    AuthSession,
    BrowserSession,
    BrowserUsage,
    DailyStat,
    Device,
    FocusSession,
    HourlyStat,
    Profile,
    User,
)


class StorageIsolationTest(unittest.TestCase):
    def setUp(self) -> None:
        self.client_cm = TestClient(app)
        self.client = self.client_cm.__enter__()
        self.day = date.today()
        with SessionLocal() as db:
            user = User(google_sub="storage-test", email="storage@example.com")
            db.add(user)
            db.flush()
            self.user_id = user.id
            db.add(
                AuthSession(
                    token=None,
                    token_hash=hash_token("storage-token"),
                    user_id=user.id,
                    expires_at=datetime.utcnow() + timedelta(days=1),
                )
            )
            db.add(
                Profile(
                    user_id=user.id,
                    name="Storage test",
                    handle="storage-test",
                )
            )
            db.add(
                Device(
                    user_id=user.id,
                    name="Storage device",
                    token_hash=hash_token("storage-device-token"),
                    token_hint="storage…oken",
                )
            )
            db.commit()
        self.client.cookies.set("liveit_session", "storage-token")
        self.client.headers.update(
            {
                "X-Liveit-Token": "storage-device-token",
                "X-Liveit-Device": "storage-device-id",
            }
        )

    def tearDown(self) -> None:
        self.client_cm.__exit__(None, None, None)

    def counts(self) -> dict[str, int]:
        """Row counts for this test's account only.

        Every test module shares one database file (the engine binds on
        first import), so counting global rows would make this test
        depend on which module happened to run first.
        """
        user_id = self.user_id

        def count(model) -> int:
            with SessionLocal() as db:
                return len(
                    db.scalars(
                        select(model).where(model.user_id == user_id)
                    ).all()
                )

        return {
            "app_usage": count(AppUsage),
            "app_sessions": count(AppSession),
            "hourly": count(HourlyStat),
            "browser_usage": count(BrowserUsage),
            "browser_sessions": count(BrowserSession),
            "focus_sessions": count(FocusSession),
        }

    def phone_payload(self, minutes: int) -> dict:
        start = datetime.combine(self.day, time(10, 0))
        end = start + timedelta(minutes=minutes)
        return {
            "day": self.day.isoformat(),
            "screen_minutes": 60,
            "apps": [
                {
                    "package": "com.example.chat",
                    "app_name": "Chat App",
                    "category": "Social",
                    "minutes": minutes,
                    "opens": 3,
                    "touches": 12,
                    "reels": 2,
                }
            ],
            "hourly": [
                {"hour": 10, "focus_minutes": 0, "screen_minutes": minutes}
            ],
            "sessions": [
                {
                    "package": "com.example.chat",
                    "app_name": "Chat App",
                    "start": start.isoformat(),
                    "end": end.isoformat(),
                    "minutes": minutes,
                }
            ],
        }

    def browser_payload(self, minutes: int) -> dict:
        start = datetime.combine(self.day, time(11, 0))
        end = start + timedelta(minutes=minutes)
        return {
            "day": self.day.isoformat(),
            "browser": "Chrome",
            "sites": [
                {
                    "domain": "example.com",
                    "label": "Example",
                    "category": "Browsing",
                    "minutes": minutes,
                    "opens": 2,
                }
            ],
            "sessions": [
                {
                    "domain": "example.com",
                    "label": "Example",
                    "start": start.isoformat(),
                    "end": end.isoformat(),
                    "minutes": minutes,
                }
            ],
        }

    def test_source_tables_and_writes_are_isolated(self) -> None:
        r = self.client.post("/api/ingest/usage", json=self.phone_payload(30))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(
            self.counts(),
            {
                "app_usage": 1,
                "app_sessions": 1,
                "hourly": 1,
                "browser_usage": 0,
                "browser_sessions": 0,
                "focus_sessions": 0,
            },
        )

        r = self.client.post("/api/ingest/browser", json=self.browser_payload(12))
        self.assertEqual(r.status_code, 200)
        counts = self.counts()
        self.assertEqual(counts["browser_usage"], 1)
        self.assertEqual(counts["browser_sessions"], 1)
        self.assertEqual(counts["app_usage"], 1)
        self.assertEqual(counts["app_sessions"], 1)
        self.assertEqual(counts["hourly"], 1)

        # A second phone sync replaces only phone rows.
        r = self.client.post("/api/ingest/usage", json=self.phone_payload(45))
        self.assertEqual(r.status_code, 200)
        counts = self.counts()
        self.assertEqual(counts["app_usage"], 1)
        self.assertEqual(counts["app_sessions"], 1)
        self.assertEqual(counts["browser_usage"], 1)
        self.assertEqual(counts["browser_sessions"], 1)

        # A second browser sync replaces only browser rows.
        r = self.client.post("/api/ingest/browser", json=self.browser_payload(20))
        self.assertEqual(r.status_code, 200)
        counts = self.counts()
        self.assertEqual(counts["browser_usage"], 1)
        self.assertEqual(counts["browser_sessions"], 1)
        self.assertEqual(counts["app_usage"], 1)

        # Focus blocks are their own table and only update the focus aggregate.
        r = self.client.post(
            "/api/focus-sessions",
            json={"minutes": 25, "label": "Pomodoro"},
        )
        self.assertEqual(r.status_code, 201)
        counts = self.counts()
        self.assertEqual(counts["focus_sessions"], 1)
        self.assertEqual(counts["app_usage"], 1)
        self.assertEqual(counts["browser_usage"], 1)

        # Reclassifying focus apps touches DailyStat, never the source tables.
        r = self.client.patch(
            "/api/profile",
            json={"focus_allowed_packages": ["com.example.chat"]},
        )
        self.assertEqual(r.status_code, 200)
        counts = self.counts()
        self.assertEqual(counts["app_usage"], 1)
        self.assertEqual(counts["browser_usage"], 1)
        self.assertEqual(counts["focus_sessions"], 1)

        with SessionLocal() as db:
            stat = db.scalar(
                select(DailyStat).where(
                    DailyStat.day == self.day,
                    DailyStat.user_id == self.user_id,
                )
            )
            self.assertIsNotNone(stat)
            self.assertEqual(stat.raw_screen_minutes, 60)
            self.assertEqual(stat.focus_app_minutes, 45)
            self.assertEqual(stat.screen_minutes, 15)


if __name__ == "__main__":
    unittest.main()
