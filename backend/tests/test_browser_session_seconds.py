"""Browser sessions keep their exact seconds, not a one-minute floor.

Every flush fragment becomes a session row, so a 10-second visit used to
be stored and reported as a whole minute: the duration histogram and the
per-site averages inflated for heavy tab-switchers, while the per-site
totals (which carry exact seconds) disagreed with them.

Clients now send `seconds` alongside `minutes`; reports prefer it and
fall back to minutes for rows written by older clients.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_browser_session_seconds
"""

import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-session-seconds-")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_TMP}/shared.db")
os.environ.setdefault("AUDIT_LOG_ENABLED", "false")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, Device, User  # noqa: E402
from app.scope import hash_token  # noqa: E402
from app.timeutil import utcnow  # noqa: E402


class BrowserSessionSecondsTest(unittest.TestCase):
    """Exact seconds drive the histogram and averages."""

    def setUp(self) -> None:
        self.cm = TestClient(app)
        self.root = self.cm.__enter__()
        suffix = uuid.uuid4().hex
        self.token = f"lv1_seconds_{suffix}"
        device = f"seconds-device-{suffix}"
        session = f"seconds-session-{suffix}"
        with SessionLocal() as db:
            user = User(
                google_sub=f"seconds-{suffix}",
                email=f"seconds-{suffix}@example.com",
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
                    Device(
                        user_id=user.id,
                        name="Seconds device",
                        token_hash=hash_token(self.token),
                        token_hint="lv1_seconds…",
                    ),
                ]
            )
            db.commit()
        self.client = TestClient(app)
        self.client.cookies.set("liveit_session", session)
        self.device = device

    def tearDown(self) -> None:
        self.cm.__exit__(None, None, None)

    def test_three_ten_second_sessions_stay_sub_minute(self) -> None:
        today = utcnow().date()
        base = datetime(today.year, today.month, today.day, 10, 0, 0)
        sessions = []
        for index in range(3):
            start = base + timedelta(minutes=index * 2)
            sessions.append(
                {
                    "domain": "quick.example",
                    "label": "quick",
                    "start": start.isoformat(),
                    "end": (start + timedelta(seconds=10)).isoformat(),
                    "minutes": 1,
                    "seconds": 10,
                }
            )
        response = self.client.post(
            "/api/ingest/browser",
            headers={
                "X-Liveit-Token": self.token,
                "X-Liveit-Device": self.device,
                "X-Liveit-Date": today.isoformat(),
            },
            json={
                "day": today.isoformat(),
                "sites": [
                    {
                        "domain": "quick.example",
                        "label": "quick",
                        "minutes": 1,
                        "seconds": 30,
                    }
                ],
                "sessions": sessions,
            },
        )
        self.assertEqual(response.status_code, 200, response.text)

        report = self.client.get("/api/browser?days=7")
        self.assertEqual(report.status_code, 200, report.text)
        body = report.json()

        domain = next(
            row
            for row in body["domains"]
            if row["domain"] == "quick.example"
        )
        self.assertEqual(
            domain["avg_session_minutes"],
            0,
            "three 10-second sessions average well under a minute "
            "(the minute floor would report 1)",
        )
        self.assertEqual(
            domain["longest_session_minutes"],
            0,
            "the longest 10-second session rounds to 0 minutes",
        )

        under_one = body["durations"][0]
        self.assertEqual(
            under_one["count"],
            3,
            "all three sessions land in the sub-minute bucket",
        )

        timeline_sessions = [
            session
            for day in body["timeline"]
            for session in day["sessions"]
        ]
        self.assertEqual(
            [session["seconds"] for session in timeline_sessions],
            [10, 10, 10],
            "the timeline reports the exact seconds back",
        )

        export = self.client.get("/api/export?days=7")
        self.assertEqual(export.status_code, 200, export.text)
        export_sessions = export.json()["browser_sessions"]
        self.assertEqual(
            [session["seconds"] for session in export_sessions],
            [10, 10, 10],
            "backup export preserves exact session seconds, not a minute floor",
        )


if __name__ == "__main__":
    unittest.main()
