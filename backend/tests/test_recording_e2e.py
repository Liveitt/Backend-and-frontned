"""End-to-end recording fidelity: the exact browser payload shape the extension
(emits sites with ms-accurate ``seconds`` + rounded ``minutes`` + ``opens`` and
``sessions`` with offset-aware local ISO timestamps) must ingest, store, and be
reported back with the numbers reconciling — no rounding drift, correct open
counts, correct session totals, across a day boundary.

This mirrors a live run of extension/background.js against a fake clock. Dates
are derived from the server's today so the ingest day-window never drifts the
test out of range.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_recording_e2e
"""

import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-e2e-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/e2e.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, Device, Profile, User  # noqa: E402
from app.scope import hash_token  # noqa: E402
from app.timeutil import client_today  # noqa: E402


class RecordingE2ETest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._cm = TestClient(app)
        cls.root = cls._cm.__enter__()

    @classmethod
    def tearDownClass(cls) -> None:
        cls._cm.__exit__(None, None, None)

    def setUp(self) -> None:
        self.suffix = uuid.uuid4().hex
        self.session = f"e2e-{self.suffix}"
        self.token = f"lv1_e2e_{self.suffix}"
        self.device = f"e2e-device-{self.suffix}"
        with SessionLocal() as db:
            user = User(
                google_sub=f"e2e-{self.suffix}",
                email=f"e2e-{self.suffix}@example.com",
            )
            db.add(user)
            db.commit()
            db.refresh(user)
            db.add_all(
                [
                    AuthSession(
                        token=None,
                        token_hash=hash_token(self.session),
                        user_id=user.id,
                        expires_at=datetime.utcnow() + timedelta(days=1),
                    ),
                    Profile(user_id=user.id, name="E2E", handle="e2e"),
                    Device(
                        user_id=user.id,
                        name="E2E browser",
                        token_hash=hash_token(self.token),
                    ),
                ]
            )
            db.commit()
        self.client = TestClient(app)
        self.client.cookies.set("liveit_session", self.session)
        self.dh = {"X-Liveit-Token": self.token, "X-Liveit-Device": self.device}

    def test_extension_day_payload_reconciles_through_report(self) -> None:
        prev = (client_today() - timedelta(days=1)).isoformat()
        cur = client_today().isoformat()

        # Day A: github 460s (opens 2), youtube 90s (opens 1), wikipedia 50s
        # (opens 2). Sub-minute visits carried in ms so they are NOT rounded
        # away per fragment; the last github session ends exactly at midnight.
        day_a = {
            "day": prev,
            "browser": "Chrome",
            "sites": [
                {"domain": "github.com", "label": "GitHub", "category": "Work",
                 "minutes": 8, "seconds": 460, "opens": 2},
                {"domain": "youtube.com", "label": "YouTube", "category": "Entertainment",
                 "minutes": 2, "seconds": 90, "opens": 1},
                {"domain": "wikipedia.org", "label": "Wikipedia", "category": "Learning",
                 "minutes": 1, "seconds": 50, "opens": 2},
            ],
            "sessions": [
                {"domain": "github.com", "label": "GitHub",
                 "start": f"{prev}T23:50:00+05:30", "end": f"{prev}T23:54:00+05:30", "minutes": 4},
                {"domain": "youtube.com", "label": "YouTube",
                 "start": f"{prev}T23:54:00+05:30", "end": f"{prev}T23:55:30+05:30", "minutes": 2},
                {"domain": "wikipedia.org", "label": "Wikipedia",
                 "start": f"{prev}T23:55:30+05:30", "end": f"{prev}T23:55:55+05:30", "minutes": 1},
                {"domain": "wikipedia.org", "label": "Wikipedia",
                 "start": f"{prev}T23:55:55+05:30", "end": f"{prev}T23:56:20+05:30", "minutes": 1},
            ],
        }
        # Day B: the github visit that crossed midnight continues here
        # (200s, opens 0 — the same visit must not count a second open).
        day_b = {
            "day": cur,
            "browser": "Chrome",
            "sites": [
                {"domain": "github.com", "label": "GitHub", "category": "Work",
                 "minutes": 3, "seconds": 200, "opens": 0},
            ],
            "sessions": [
                {"domain": "github.com", "label": "GitHub",
                 "start": f"{cur}T00:00:00+05:30", "end": f"{cur}T00:03:20+05:30", "minutes": 3},
            ],
        }

        for payload in (day_a, day_b):
            r = self.client.post("/api/ingest/browser", json=payload, headers=self.dh)
            self.assertEqual(r.status_code, 200, r.text)

        rep = self.client.get("/api/browser?days=30")
        self.assertEqual(rep.status_code, 200, rep.text)
        body = rep.json()
        self.assertTrue(body["has_data"])
        dom = {d["domain"]: d for d in body["domains"]}

        # Seconds summed across days, rounded ONCE by the report.
        cases = {
            "github.com": (460 + 200, 2),   # 660s -> 11m ; opens stays 2 across midnight
            "youtube.com": (90, 1),         # 90s -> 2m
            "wikipedia.org": (50, 2),       # 50s -> 1m (sub-minute not lost)
        }
        for domain, (seconds, opens) in cases.items():
            self.assertIn(domain, dom, domain)
            self.assertEqual(dom[domain]["minutes"], round(seconds / 60), domain)
            self.assertEqual(dom[domain]["opens"], opens, domain)

        # Session count and grand total reconcile across both days.
        self.assertEqual(body["summary"]["session_count"], 5)
        total_seconds = sum(s for s, _ in cases.values())
        self.assertEqual(
            body["summary"]["total_minutes"], round(total_seconds / 60)
        )

        # Export round-trips the same domains without error.
        ex = self.client.get("/api/export")
        self.assertEqual(ex.status_code, 200)
        export = ex.json()
        self.assertIn("browser_usage", export)
        rows = export["browser_usage"]
        self.assertIsInstance(rows, list)
        github = [r for r in rows if r["domain"] == "github.com"]
        self.assertTrue(github, "github.com must appear in the export")
        self.assertIn(
            prev,
            {r["day"] for r in github},
            "github's pre-midnight day must be in the export",
        )

    def test_duplicate_domain_in_one_payload_is_collapsed(self) -> None:
        # A malformed client sending the same domain twice must not break the
        # unique index (500); the later row wins.
        cur = client_today().isoformat()
        r = self.client.post(
            "/api/ingest/browser",
            json={
                "day": cur,
                "sites": [
                    {"domain": "dup.example", "label": "Dup", "category": "Browsing",
                     "minutes": 1, "seconds": 60, "opens": 1},
                    {"domain": "dup.example", "label": "Dup", "category": "Browsing",
                     "minutes": 2, "seconds": 120, "opens": 3},
                ],
                "sessions": [],
            },
            headers=self.dh,
        )
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["sites"], 1)


if __name__ == "__main__":
    unittest.main()
