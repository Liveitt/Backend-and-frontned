"""Every read endpoint must survive empty data and edge-case ranges.

A brand-new account has no rows at all; that is the state the product
ships with. This walks the whole API surface twice — once empty, once
after a small phone + browser + focus sync — and asserts nothing 500s
and the range/date parameters behave at their boundaries.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_endpoint_smoke
"""

import os
import tempfile
import unittest
import uuid
from datetime import date, datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-smoke-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/smoke.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, Device, Profile, User  # noqa: E402
from app.scope import hash_token  # noqa: E402


class EndpointSmokeTest(unittest.TestCase):
    """Hit every dashboard endpoint with no data, then with data."""

    def setUp(self) -> None:
        self.cm = TestClient(app)
        self.root = self.cm.__enter__()
        suffix = uuid.uuid4().hex
        self.token = f"lv1_smoke_{suffix}"
        self.device = f"smoke-device-{suffix}"
        session = f"smoke-session-{suffix}"
        with SessionLocal() as db:
            user = User(
                google_sub=f"smoke-{suffix}",
                email=f"smoke-{suffix}@example.com",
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
                    Profile(user_id=user.id, name="Smoke", handle="smoke"),
                    Device(
                        user_id=user.id,
                        name="Smoke device",
                        token_hash=hash_token(self.token),
                        token_hint="lv1_smoke…",
                    ),
                ]
            )
            db.commit()
        self.client = TestClient(app)
        self.client.cookies.set("liveit_session", session)

    def tearDown(self) -> None:
        self.cm.__exit__(None, None, None)

    def device_headers(self) -> dict:
        return {"X-Liveit-Token": self.token, "X-Liveit-Device": self.device}

    def assert_ok(self, response, label: str) -> None:
        self.assertTrue(
            200 <= response.status_code < 300,
            f"{label} -> {response.status_code}: {response.text[:300]}",
        )

    def read_endpoints(self) -> list[tuple[str, str]]:
        """(label, path) pairs covering every documented read endpoint.

        Ranges mirror each endpoint's documented bounds so a 422 here
        means the contract drifted, not that the test was sloppy.
        """
        today = date.today().isoformat()
        yesterday = (date.today() - timedelta(days=1)).isoformat()
        package = "com.example.smoke"
        endpoints = [
            ("auth/me", "/api/auth/me"),
            ("health", "/api/health"),
            ("ready", "/api/ready"),
            ("setup/status", "/api/setup/status"),
            ("devices", "/api/devices"),
            ("profile", "/api/profile"),
            ("focus/lock", "/api/focus/lock"),
            ("goals today", f"/api/goals?day={today}"),
            ("goals missing day", f"/api/goals?day={yesterday}"),
            ("day today", f"/api/day/{today}"),
            ("day yesterday", f"/api/day/{yesterday}"),
        ]
        for rng in ("four", "year", "month", "week"):
            endpoints.append((f"activity range={rng}", f"/api/activity?range={rng}"))
        # days=7..365 endpoints
        for days in (7, 30, 90, 365):
            endpoints += [
                (f"report days={days}", f"/api/report?days={days}"),
                (f"patterns days={days}", f"/api/patterns?days={days}"),
                (f"analytics days={days}", f"/api/analytics?days={days}"),
                (f"focus/stats days={days}", f"/api/focus/stats?days={days}"),
            ]
        # days=1..365 endpoints
        for days in (1, 7, 30, 365):
            endpoints += [
                (f"apps days={days}", f"/api/apps?days={days}"),
                (f"usage/analysis days={days}", f"/api/usage/analysis?days={days}"),
                (f"export days={days}", f"/api/export?days={days}"),
            ]
        # browser allows a full leap year
        for days in (1, 7, 30, 366):
            endpoints.append((f"browser days={days}", f"/api/browser?days={days}"))
        # insights is capped at 90
        for days in (7, 14, 30, 90):
            endpoints.append((f"insights days={days}", f"/api/insights?days={days}"))
        return endpoints

    def test_endpoints_on_an_empty_account(self) -> None:
        """A brand-new account must render every page without a 500."""
        for label, path in self.read_endpoints():
            with self.subTest(endpoint=label):
                self.assert_ok(self.client.get(path), label)

        # An app nobody has used answers 404 with a clear message, which
        # the AppDetail page renders as its empty state.
        response = self.client.get(
            "/api/apps/com.example.nobody/analysis?days=30"
        )
        self.assertEqual(response.status_code, 404)
        self.assertIn("detail", response.json())

    def test_endpoints_after_sync(self) -> None:
        """The same endpoints must hold once real rows exist."""
        day = date.today().isoformat()
        usage = {
            "day": day,
            "screen_minutes": 240,
            "apps": [
                {
                    "package": "com.example.smoke",
                    "app_name": "Smoke App",
                    "category": "Productivity",
                    "minutes": 120,
                    "opens": 9,
                    "touches": 40,
                    "reels": 2,
                },
                {
                    "package": "com.example.social",
                    "app_name": "Social App",
                    "category": "Social",
                    "minutes": 120,
                    "opens": 30,
                    "touches": 400,
                    "reels": 50,
                },
            ],
            "hourly": [
                {"hour": 9, "focus_minutes": 60, "screen_minutes": 70},
                {"hour": 22, "focus_minutes": 0, "screen_minutes": 80},
            ],
            "sessions": [
                {
                    "package": "com.example.smoke",
                    "app_name": "Smoke App",
                    "start": f"{day}T09:00:00",
                    "end": f"{day}T10:00:00",
                    "minutes": 60,
                }
            ],
        }
        response = self.client.post(
            "/api/ingest/usage", json=usage, headers=self.device_headers()
        )
        self.assert_ok(response, "ingest/usage")

        browser = {
            "day": day,
            "browser": "Chrome",
            "sites": [
                {
                    "domain": "example.com",
                    "label": "Example",
                    "category": "Browsing",
                    "minutes": 45,
                    "opens": 3,
                }
            ],
            "sessions": [
                {
                    "domain": "example.com",
                    "start": f"{day}T09:00:00",
                    "end": f"{day}T09:45:00",
                    "minutes": 45,
                }
            ],
        }
        response = self.client.post(
            "/api/ingest/browser", json=browser, headers=self.device_headers()
        )
        self.assert_ok(response, "ingest/browser")

        response = self.client.post(
            "/api/focus-sessions", json={"minutes": 25, "label": "Deep work"}
        )
        self.assert_ok(response, "focus-sessions")

        response = self.client.put(
            "/api/intention", json={"text": "Ship the smoke test"}
        )
        self.assert_ok(response, "intention")

        for label, path in self.read_endpoints():
            with self.subTest(endpoint=label):
                self.assert_ok(self.client.get(path), label)

        # The deep per-app screen for an app that really exists.
        path = "/api/apps/com.example.smoke/analysis?days=30"
        self.assert_ok(self.client.get(path), "app analysis with data")

    def test_bad_ranges_are_rejected_not_crashed(self) -> None:
        """Out-of-range and malformed parameters must not 500."""
        bad_paths = [
            "/api/apps?days=0",
            "/api/apps?days=-5",
            "/api/apps?days=99999",
            "/api/apps?days=abc",
            "/api/report?days=0",
            "/api/insights?days=1",
            "/api/insights?days=400",
            "/api/activity?range=decade",
            "/api/day/not-a-date",
            "/api/day/2026-13-45",
            "/api/day/1999-01-01",
            "/api/export?days=0",
        ]
        for path in bad_paths:
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertLess(
                    response.status_code,
                    500,
                    f"{path} -> {response.status_code}: "
                    f"{response.text[:300]}",
                )

    def test_future_and_past_days_do_not_crash(self) -> None:
        """Date reads around today's edges must stay safe."""
        future = (date.today() + timedelta(days=30)).isoformat()
        long_past = "2000-01-01"
        for day in (future, long_past):
            with self.subTest(day=day):
                response = self.client.get(f"/api/day/{day}")
                self.assertLess(response.status_code, 500)
                response = self.client.get(f"/api/goals?day={day}")
                self.assertLess(response.status_code, 500)


if __name__ == "__main__":
    unittest.main()
