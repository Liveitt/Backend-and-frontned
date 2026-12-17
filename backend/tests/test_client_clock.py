"""Day buckets must follow the browser's calendar, not the server's UTC date.

At 00:30 in India the server is still on yesterday's date. A fresh extension
sync is stored under the user's local day, so a report that ends on the
server's yesterday looked empty until 05:30 — the "extension connected but no
records" state.
"""

import os
import tempfile
import unittest
import uuid
from datetime import date, datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-clock-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/clock.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, Device, Profile, User  # noqa: E402
from app.scope import hash_token  # noqa: E402
from app.timeutil import (  # noqa: E402
    client_today,
    local_naive,
    reset_client_today,
    set_client_today,
)


class ClientClockTest(unittest.TestCase):
    def setUp(self) -> None:
        self.cm = TestClient(app)
        self.cm.__enter__()
        suffix = uuid.uuid4().hex
        session = f"clock-session-{suffix}"
        self.token = f"lv1_clock_{suffix}"
        self.device = f"clock-device-{suffix}"
        with SessionLocal() as db:
            user = User(
                google_sub=f"clock-{suffix}",
                email=f"clock-{suffix}@example.com",
            )
            db.add(user)
            db.commit()
            db.refresh(user)
            db.add_all(
                [
                    AuthSession(
                        token=None,
                        token_hash=hash_token(session),
                        user_id=user.id,
                        expires_at=datetime.utcnow() + timedelta(days=1),
                    ),
                    Profile(user_id=user.id, name="Clock", handle="clock"),
                    Device(
                        user_id=user.id,
                        name="Clock browser",
                        token_hash=hash_token(self.token),
                        token_hint="lv1_clock…",
                    ),
                ]
            )
            db.commit()
        self.client = TestClient(app)
        self.client.cookies.set("liveit_session", session)

    def tearDown(self) -> None:
        self.cm.__exit__(None, None, None)

    def report_today(self, headers: dict | None = None) -> str:
        # days=1 with no rows returns the empty report, whose `today` field is
        # exactly the date the range was anchored to.
        response = self.client.get("/api/browser?days=1", headers=headers or {})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["today"]

    def test_report_uses_browser_local_date(self) -> None:
        client_day = date.today() + timedelta(days=1)
        self.assertEqual(
            self.report_today({"X-Liveit-Date": client_day.isoformat()}),
            client_day.isoformat(),
        )

    def test_sync_after_local_midnight_shows_up(self) -> None:
        # The server is on yesterday (UTC) while the browser is already on
        # tomorrow (e.g. IST after 00:00). The stored day must still be in the
        # 1-day report range.
        client_day = date.today() + timedelta(days=1)
        ingress = self.client.post(
            "/api/ingest/browser",
            json={
                "day": client_day.isoformat(),
                "sites": [
                    {"domain": "github.com", "minutes": 5, "opens": 2}
                ],
                "sessions": [],
            },
            headers={
                "X-Liveit-Token": self.token,
                "X-Liveit-Device": self.device,
            },
        )
        self.assertEqual(ingress.status_code, 200, ingress.text)

        response = self.client.get(
            "/api/browser?days=1",
            headers={"X-Liveit-Date": client_day.isoformat()},
        )
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["today"], client_day.isoformat())
        self.assertTrue(body["has_data"])
        self.assertEqual(body["domains"][0]["domain"], "github.com")

    def test_report_falls_back_to_server_date(self) -> None:
        self.assertEqual(self.report_today(), date.today().isoformat())

    def test_implausible_date_is_ignored(self) -> None:
        far = date.today() + timedelta(days=30)
        self.assertEqual(
            self.report_today({"X-Liveit-Date": far.isoformat()}),
            date.today().isoformat(),
        )
        self.assertEqual(
            self.report_today({"X-Liveit-Date": "not-a-date"}),
            date.today().isoformat(),
        )

    def test_local_naive_keeps_the_clients_wall_clock(self) -> None:
        token = set_client_today(date.today().isoformat())
        try:
            value = datetime.fromisoformat("2026-12-12T05:00:00+05:30")
            self.assertEqual(local_naive(value), datetime(2026, 12, 12, 5, 0))
        finally:
            reset_client_today(token)

    def test_client_today_without_header(self) -> None:
        self.assertEqual(client_today(), date.today())

    def test_device_minting_is_capped(self) -> None:
        # setUp already created one active device; minting past the per-user cap
        # must be rejected (blunts a dashboard XSS flooding unbound tokens).
        from app.routers.devices import MAX_DEVICES_PER_USER

        codes = [
            self.client.post("/api/devices", json={"name": f"d{i}"}).status_code
            for i in range(MAX_DEVICES_PER_USER + 5)
        ]
        created = codes.count(201)
        rejected = codes.count(429)
        # One device exists from setUp, so exactly MAX-1 more may be minted.
        self.assertEqual(created, MAX_DEVICES_PER_USER - 1, codes)
        self.assertGreaterEqual(rejected, 1, "over-cap mints must be refused")

    def test_focus_block_across_midnight_splits(self) -> None:
        # A 60-minute block starting 23:30 must credit 30 to each day at write
        # time (matching manual_focus_minutes), not 60 to the start day only, so
        # the shown number never changes on recompute.
        today = client_today()
        tomorrow = today + timedelta(days=1)
        r = self.client.post(
            "/api/focus-sessions",
            json={
                "minutes": 60,
                "label": "Late",
                "started_at": f"{today.isoformat()}T23:30:00",
            },
        )
        self.assertEqual(r.status_code, 201, r.text)
        day_today = self.client.get(f"/api/day/{today.isoformat()}").json()
        day_tomorrow = self.client.get(f"/api/day/{tomorrow.isoformat()}").json()
        self.assertEqual(day_today["summary"]["manual_focus_minutes"], 30)
        self.assertEqual(day_tomorrow["summary"]["manual_focus_minutes"], 30)
        self.assertEqual(day_today["summary"]["focus_minutes"], 30)
        self.assertEqual(day_tomorrow["summary"]["focus_minutes"], 30)

    def test_browser_session_outside_day_bucket_is_skipped(self) -> None:
        # A malformed client must not be able to stamp sessions from another
        # era under today's bucket and corrupt first/last-open and the
        # timeline while still returning 200.
        today = date.today().isoformat()
        ingress = self.client.post(
            "/api/ingest/browser",
            json={
                "day": today,
                "sites": [{"domain": "github.com", "minutes": 10, "opens": 1}],
                "sessions": [
                    {
                        "domain": "github.com",
                        "start": "1999-01-01T09:00:00",
                        "end": "1999-01-01T09:30:00",
                        "minutes": 30,
                    },
                    {
                        "domain": "github.com",
                        "start": "2030-06-01T10:00:00",
                        "end": "2030-06-01T11:00:00",
                        "minutes": 60,
                    },
                ],
            },
            headers={
                "X-Liveit-Token": self.token,
                "X-Liveit-Device": self.device,
            },
        )
        self.assertEqual(ingress.status_code, 200, ingress.text)
        self.assertEqual(ingress.json()["sessions"], 0)

    def test_usage_daily_totals_are_capped(self) -> None:
        # Per-app minutes are capped at 1440, but their SUM is not, so 3 apps
        # of 800 would otherwise store a 2400-minute "day".
        today = date.today().isoformat()
        apps = [
            {
                "package": f"com.app{i}",
                "app_name": f"A{i}",
                "category": "Other",
                "minutes": 800,
                "opens": 1,
                "touches": 0,
                "reels": 0,
            }
            for i in range(3)
        ]
        res = self.client.post(
            "/api/ingest/usage",
            json={"day": today, "apps": apps},
            headers={
                "X-Liveit-Token": self.token,
                "X-Liveit-Device": self.device,
            },
        )
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertLessEqual(body["phone_minutes"], 1440)
        self.assertLessEqual(body["screen_minutes"], 1440)
        self.assertLessEqual(body["focus_minutes"], 1440)

    def test_focus_session_start_outside_window_is_rejected(self) -> None:
        bad = self.client.post(
            "/api/focus-sessions",
            json={"minutes": 25, "started_at": "1970-03-04T09:00:00"},
        )
        self.assertEqual(bad.status_code, 400, bad.text)
        good = self.client.post(
            "/api/focus-sessions",
            json={
                "minutes": 25,
                "started_at": datetime.now().isoformat(timespec="seconds"),
            },
        )
        self.assertEqual(good.status_code, 201, good.text)


if __name__ == "__main__":
    unittest.main()
