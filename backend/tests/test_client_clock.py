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


if __name__ == "__main__":
    unittest.main()
