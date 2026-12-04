"""Per-user isolation, device binding and token lockdown.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_user_isolation
"""

import os
import tempfile
import unittest
import uuid
from datetime import date, datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-isolation-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/isolation.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select, text  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, Device, Profile, User  # noqa: E402
from app.scope import hash_token  # noqa: E402


class UserIsolationTest(unittest.TestCase):
    def setUp(self) -> None:
        self.client_cm = TestClient(app)
        self.root = self.client_cm.__enter__()
        suffix = uuid.uuid4().hex
        self.one_token = f"lv1_one_{suffix}"
        self.two_token = f"lv1_two_{suffix}"
        self.one_device = f"one-device-{suffix}"
        self.two_device = f"two-device-{suffix}"
        one_session = f"one-session-{suffix}"
        two_session = f"two-session-{suffix}"
        with SessionLocal() as db:
            one = User(
                google_sub=f"isolation-one-{suffix}",
                email=f"one-{suffix}@example.com",
            )
            two = User(
                google_sub=f"isolation-two-{suffix}",
                email=f"two-{suffix}@example.com",
            )
            db.add_all([one, two])
            db.commit()
            db.refresh(one)
            db.refresh(two)
            self.one_user_id = one.id
            self.two_user_id = two.id
            db.add_all(
                [
                    AuthSession(
                        token=None,
                        token_hash=hash_token(one_session),
                        user_id=one.id,
                        expires_at=datetime.utcnow() + timedelta(days=1),
                    ),
                    AuthSession(
                        token=None,
                        token_hash=hash_token(two_session),
                        user_id=two.id,
                        expires_at=datetime.utcnow() + timedelta(days=1),
                    ),
                    Profile(user_id=one.id, name="One", handle="one"),
                    Profile(user_id=two.id, name="Two", handle="two"),
                    Device(
                        user_id=one.id,
                        name="One device",
                        token_hash=hash_token(self.one_token),
                        token_hint="lv1_one…",
                    ),
                    Device(
                        user_id=two.id,
                        name="Two device",
                        token_hash=hash_token(self.two_token),
                        token_hint="lv1_two…",
                    ),
                ]
            )
            db.commit()

        self.one = TestClient(app)
        self.one.cookies.set("liveit_session", one_session)
        self.two = TestClient(app)
        self.two.cookies.set("liveit_session", two_session)

    def tearDown(self) -> None:
        self.client_cm.__exit__(None, None, None)

    @staticmethod
    def device_headers(token: str, device: str) -> dict:
        return {"X-Liveit-Token": token, "X-Liveit-Device": device}

    def payload(self) -> dict:
        day = date.today().isoformat()
        return {
            "day": day,
            "screen_minutes": 30,
            "apps": [
                {
                    "package": "com.example.one",
                    "app_name": "One App",
                    "category": "Social",
                    "minutes": 30,
                    "opens": 3,
                    "touches": 5,
                    "reels": 1,
                }
            ],
            "hourly": [{"hour": 10, "focus_minutes": 0, "screen_minutes": 30}],
            "sessions": [
                {
                    "package": "com.example.one",
                    "app_name": "One App",
                    "start": f"{day}T10:00:00",
                    "end": f"{day}T10:30:00",
                    "minutes": 30,
                }
            ],
        }

    def browser_payload(self) -> dict:
        return {
            "day": date.today().isoformat(),
            "browser": "Chrome",
            "sites": [
                {
                    "domain": "example.com",
                    "label": "Example",
                    "category": "Browsing",
                    "minutes": 5,
                    "opens": 1,
                }
            ],
            "sessions": [],
        }

    def test_ingest_requires_a_bound_device(self) -> None:
        response = self.one.post("/api/ingest/usage", json=self.payload())
        self.assertEqual(response.status_code, 401)

        response = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers={"X-Liveit-Token": "not-a-real-token"},
        )
        self.assertEqual(response.status_code, 401)

        response = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers={"X-Liveit-Token": self.one_token},
        )
        self.assertEqual(response.status_code, 401)

    def test_users_cannot_read_or_write_each_others_data(self) -> None:
        response = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(response.status_code, 200)

        one_apps = self.one.get("/api/apps?days=1").json()
        two_apps = self.two.get("/api/apps?days=1").json()
        self.assertGreater(one_apps["totals"]["minutes"], 0)
        self.assertEqual(two_apps["totals"]["minutes"], 0)

        one_devices = self.one.get("/api/devices").json()["devices"]
        two_devices = self.two.get("/api/devices").json()["devices"]
        self.assertEqual(len(one_devices), 1)
        self.assertEqual(len(two_devices), 1)
        self.assertNotEqual(
            one_devices[0]["token_hint"], two_devices[0]["token_hint"]
        )

        day = date.today().isoformat()
        self.assertTrue(self.one.get(f"/api/day/{day}").json()["has_data"])
        self.assertFalse(self.two.get(f"/api/day/{day}").json()["has_data"])

        self.assertTrue(self.one.get("/api/insights?days=7").json()["has_data"])
        self.assertFalse(self.two.get("/api/insights?days=7").json()["has_data"])
        self.assertTrue(self.one.get("/api/report?days=7").json()["has_data"])
        self.assertFalse(self.two.get("/api/report?days=7").json()["has_data"])

        one_export = self.one.get("/api/export?days=7").json()
        two_export = self.two.get("/api/export?days=7").json()
        self.assertGreater(len(one_export["daily_stats"]), 0)
        self.assertEqual(len(two_export["daily_stats"]), 0)

        response = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers=self.device_headers(self.two_token, self.two_device),
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            self.two.get("/api/apps?days=1").json()["totals"]["minutes"], 30
        )
        self.assertGreater(
            self.one.get("/api/apps?days=1").json()["totals"]["minutes"], 0
        )

    def test_browser_ingest_is_scoped_to_its_device_owner(self) -> None:
        response = self.one.post(
            "/api/ingest/browser",
            json=self.browser_payload(),
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(self.one.get("/api/browser?days=1").json()["has_data"])
        self.assertFalse(self.two.get("/api/browser?days=1").json()["has_data"])
        one_status = self.one.get("/api/setup/status").json()
        two_status = self.two.get("/api/setup/status").json()
        self.assertTrue(one_status["browser"]["connected"])
        self.assertFalse(two_status["browser"]["connected"])

        # An empty sync must clear the day instead of leaving stale sites.
        cleared = self.one.post(
            "/api/ingest/browser",
            json={
                "day": date.today().isoformat(),
                "browser": "Chrome",
                "sites": [],
                "sessions": [],
            },
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(cleared.status_code, 200)
        self.assertFalse(self.one.get("/api/browser?days=1").json()["has_data"])

    def test_ingest_dedupes_duplicate_rows(self) -> None:
        payload = self.payload()
        payload["apps"] = [payload["apps"][0], payload["apps"][0]]
        payload["hourly"] = [payload["hourly"][0], payload["hourly"][0]]
        response = self.one.post(
            "/api/ingest/usage",
            json=payload,
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(response.status_code, 200)

        browser = self.browser_payload()
        browser["sites"] = [
            browser["sites"][0],
            dict(browser["sites"][0], domain="www.example.com"),
        ]
        response = self.one.post(
            "/api/ingest/browser",
            json=browser,
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            len(self.one.get("/api/browser?days=1").json()["domains"]), 1
        )

    def test_focus_session_on_empty_day(self) -> None:
        response = self.one.post(
            "/api/focus-sessions",
            json={"minutes": 10, "label": "Test block"},
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["focus_minutes"], 10)

    def test_cross_site_writes_are_blocked(self) -> None:
        blocked = self.one.post(
            "/api/goals",
            json={"title": "CSRF attempt"},
            headers={"Origin": "https://evil.example"},
        )
        self.assertEqual(blocked.status_code, 403)

        allowed = self.one.post(
            "/api/goals",
            json={"title": "Same-origin goal"},
            headers={"Origin": "http://localhost:8180"},
        )
        self.assertEqual(allowed.status_code, 201)

    def test_device_mismatch_revokes_token_and_sessions(self) -> None:
        bound = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(bound.status_code, 200)

        mismatch = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers=self.device_headers(self.one_token, "different-device"),
        )
        self.assertEqual(mismatch.status_code, 401)

        revoked = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(revoked.status_code, 401)
        self.assertEqual(self.one.get("/api/apps?days=1").status_code, 401)

    def test_long_browser_domain_is_truncated_not_rejected(self) -> None:
        payload = self.browser_payload()
        payload["sites"][0]["domain"] = ("a" * 200) + ".example.com"
        payload["sites"][0]["label"] = "L" * 170
        response = self.one.post(
            "/api/ingest/browser",
            json=payload,
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(response.status_code, 200)
        domains = self.one.get("/api/browser?days=1").json()["domains"]
        self.assertEqual(len(domains[0]["domain"]), 180)
        self.assertLessEqual(len(domains[0]["label"]), 120)

    def test_new_device_is_separate_and_revocable(self) -> None:
        created = self.one.post("/api/devices", json={"name": "Second device"})
        self.assertEqual(created.status_code, 201)
        body = created.json()
        raw = body["token"]
        device_row = body["device"]["id"]
        self.assertTrue(raw.startswith("lv1_"))

        new_ingest = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers=self.device_headers(raw, "second-device"),
        )
        self.assertEqual(new_ingest.status_code, 200)

        old_ingest = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(old_ingest.status_code, 200)

        revoked = self.one.post(f"/api/devices/{device_row}/revoke")
        self.assertEqual(revoked.status_code, 200)
        self.assertEqual(
            self.one.post(
                "/api/ingest/usage",
                json=self.payload(),
                headers=self.device_headers(raw, "second-device"),
            ).status_code,
            401,
        )
        self.assertEqual(
            self.one.post(
                "/api/ingest/usage",
                json=self.payload(),
                headers=self.device_headers(self.one_token, self.one_device),
            ).status_code,
            200,
        )

    def test_cannot_revoke_another_users_device(self) -> None:
        one_devices = self.one.get("/api/devices").json()["devices"]
        self.assertEqual(len(one_devices), 1)
        response = self.two.post(f"/api/devices/{one_devices[0]['id']}/revoke")
        self.assertEqual(response.status_code, 404)
        self.assertFalse(
            self.one.get("/api/devices").json()["devices"][0]["revoked"]
        )

    def test_legacy_profile_token_migrates_to_unbound_device(self) -> None:
        from app.main import _migrate_legacy_device_tokens

        raw = f"legacy-{uuid.uuid4().hex}"
        with SessionLocal() as db:
            db.execute(
                text(
                    "DELETE FROM schema_meta "
                    "WHERE key = 'device_tokens_v1'"
                )
            )
            db.execute(
                text(
                    "UPDATE profile SET ingest_token_hash = :hash, "
                    "ingest_token_hint = :hint WHERE user_id = :user_id"
                ),
                {
                    "hash": hash_token(raw),
                    "hint": "legacy…oken",
                    "user_id": self.one_user_id,
                },
            )
            db.commit()

        _migrate_legacy_device_tokens()

        with SessionLocal() as db:
            device = db.scalar(
                select(Device).where(Device.token_hash == hash_token(raw))
            )
            self.assertIsNotNone(device)
            self.assertEqual(device.user_id, self.one_user_id)
            self.assertIsNone(device.device_id)
            profile = db.scalar(
                select(Profile).where(Profile.user_id == self.one_user_id)
            )
            self.assertIsNone(profile.ingest_token_hash)

        response = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers=self.device_headers(raw, "legacy-phone"),
        )
        self.assertEqual(response.status_code, 200)

    def test_logout_all_revokes_sessions_and_device_tokens(self) -> None:
        bound = self.one.post(
            "/api/ingest/usage",
            json=self.payload(),
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(bound.status_code, 200)

        response = self.one.post("/api/auth/logout-all")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.one.get("/api/apps?days=1").status_code, 401)
        self.assertEqual(
            self.one.post(
                "/api/ingest/usage",
                json=self.payload(),
                headers=self.device_headers(self.one_token, self.one_device),
            ).status_code,
            401,
        )
        # The other account is untouched.
        self.assertEqual(self.two.get("/api/apps?days=1").status_code, 200)

    def test_device_can_stop_focus_lock(self) -> None:
        device = TestClient(app)
        headers = self.device_headers(self.one_token, self.one_device)
        started = device.put(
            "/api/focus/lock",
            json={"active": True, "minutes": 5, "label": "Test"},
            headers=headers,
        )
        self.assertEqual(started.status_code, 200)
        self.assertTrue(started.json()["active"])

        stopped = device.put(
            "/api/focus/lock",
            json={"active": False, "minutes": 0, "label": "Stopped"},
            headers=headers,
        )
        self.assertEqual(stopped.status_code, 200)
        self.assertFalse(stopped.json()["active"])

        # The dashboard's cookie session still works on the same endpoint.
        web_started = self.one.put(
            "/api/focus/lock",
            json={"active": True, "minutes": 5, "label": "Web"},
        )
        self.assertEqual(web_started.status_code, 200)
        self.assertTrue(web_started.json()["active"])
        web_stopped = self.one.put(
            "/api/focus/lock",
            json={"active": False, "minutes": 1, "label": "Stopped"},
        )
        self.assertEqual(web_stopped.status_code, 200)
        self.assertFalse(web_stopped.json()["active"])

    def test_device_reads_work_without_a_browser_session(self) -> None:
        device = TestClient(app)
        response = device.get(
            "/api/focus/lock",
            headers=self.device_headers(self.one_token, self.one_device),
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn("allowed", response.json())

        response = device.get("/api/profile")
        self.assertEqual(response.status_code, 401)


if __name__ == "__main__":
    unittest.main()
