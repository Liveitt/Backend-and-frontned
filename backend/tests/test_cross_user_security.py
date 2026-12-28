"""Cross-user isolation, IDOR and leak checks across the whole API.

Two accounts are seeded with distinctive markers; every read endpoint is
then scanned from the other account to prove no response ever carries
someone else's data, and every write path is exercised to prove it cannot
touch another account's rows. Also covers anonymous access, security
headers, hashed token storage and the rate limiter.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_cross_user_security
"""

import json
import os
import subprocess
import sys
import tempfile
import textwrap
import types
import unittest
import uuid
from datetime import date, datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-security-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/security.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app.core import middleware  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, Device, Goal, Profile, User  # noqa: E402
from app.scope import hash_token  # noqa: E402

# One marker per account, planted in every kind of data the API can hold.
ALICE = "SECRETALICE"
BOB = "SECRETBOB"

# Endpoints an anonymous visitor must never get data from.
PROTECTED_GETS = [
    "/api/activity?range=four",
    "/api/activity?range=week",
    "/api/apps?days=7",
    "/api/usage/analysis?days=7",
    "/api/report?days=7",
    "/api/patterns?days=7",
    "/api/analytics?days=30",
    "/api/insights?days=7",
    "/api/browser?days=7",
    "/api/focus/stats?days=30",
    "/api/focus/lock",
    "/api/goals",
    "/api/export?days=7",
    "/api/setup/status",
    "/api/devices",
    "/api/profile",
]

# Every read endpoint, scanned for the other account's markers.
LEAK_SCAN_GETS = PROTECTED_GETS + [
    "/api/activity?range=month",
    "/api/activity?range=year",
    "/api/day/" + date.today().isoformat(),
    "/api/goals?day=" + (date.today() - timedelta(days=1)).isoformat(),
    "/api/apps/com.secrealice.app/analysis?days=7",
]


def _seed_user(tag: str) -> tuple[TestClient, str, int]:
    """Create an account with a session and return (client, session, user id)."""
    suffix = uuid.uuid4().hex
    session = f"sess-{tag}-{suffix}"
    with SessionLocal() as db:
        user = User(
            google_sub=f"g-{tag}-{suffix}",
            email=f"{tag}-{suffix}@example.com",
            name=tag,
        )
        db.add(user)
        db.flush()
        db.add_all(
            [
                AuthSession(
                    token=None,
                    token_hash=hash_token(session),
                    user_id=user.id,
                    expires_at=datetime.utcnow() + timedelta(days=1),
                ),
                Profile(user_id=user.id, name=tag, handle=tag),
            ]
        )
        db.commit()
        user_id = user.id
    client = TestClient(app)
    client.cookies.set("liveit_session", session)
    return client, session, user_id


class CrossUserSecurityTest(unittest.TestCase):
    def setUp(self) -> None:
        # Enter the app lifespan first: it creates the tables the seed
        # below writes into.
        self.client_cm = TestClient(app)
        self.root = self.client_cm.__enter__()
        self.alice, self.alice_session, self.alice_user_id = _seed_user("alice")
        self.bob, _, _ = _seed_user("bob")

        # Alice plants one marker of every kind the API can return.
        r = self.alice.post(
            "/api/goals", json={"title": f"{ALICE} goal", "category": "Work"}
        )
        self.alice_goal_id = r.json()["id"]
        self.alice.post(
            "/api/goals",
            json={
                "title": f"{ALICE} unfinished",
                "category": "Work",
                "day": (date.today() - timedelta(days=1)).isoformat(),
            },
        )
        self.alice.put("/api/intention", json={"text": f"{ALICE} intention"})

        token = self.alice.post(
            "/api/devices", json={"name": f"{ALICE} device"}
        ).json()["token"]
        self.alice_device_token = token
        headers = {
            "X-Liveit-Token": token,
            "X-Liveit-Device": "alice-device-1",
        }
        self.alice.post(
            "/api/ingest/usage",
            json={
                "day": date.today().isoformat(),
                "screen_minutes": 60,
                "apps": [
                    {
                        "package": "com.secrealice.app",
                        "app_name": f"{ALICE} app",
                        "category": "Social",
                        "minutes": 60,
                        "opens": 5,
                        "touches": 10,
                        "reels": 2,
                    }
                ],
                "hourly": [
                    {"hour": 10, "focus_minutes": 0, "screen_minutes": 60}
                ],
                "sessions": [],
            },
            headers=headers,
        )
        self.alice.post(
            "/api/ingest/browser",
            json={
                "day": date.today().isoformat(),
                "browser": "Chrome",
                "sites": [
                    {
                        "domain": "secrealice.example",
                        "label": f"{ALICE} site",
                        "category": "Browsing",
                        "minutes": 45,
                        "opens": 3,
                    }
                ],
                "sessions": [],
            },
            headers=headers,
        )
        self.alice.post(
            "/api/focus-sessions",
            json={"minutes": 30, "label": f"{ALICE} focus"},
        )
        # Bob gets one of each too, so the positive controls work both ways.
        self.bob.post("/api/goals", json={"title": f"{BOB} goal"})

    # ------------------------------------------------------------------ reads
    def test_no_endpoint_leaks_another_account(self) -> None:
        for path in LEAK_SCAN_GETS:
            with self.subTest(path=path):
                body = self.bob.get(path)
                self.assertNotIn(
                    ALICE,
                    body.text,
                    f"{path} leaked another account's data",
                )

    def test_markers_reachable_for_their_owner(self) -> None:
        """Positive control: the scan above is not vacuous."""
        for path in (
            "/api/goals",
            "/api/apps?days=7",
            "/api/browser?days=7",
            "/api/focus/stats?days=30",
            "/api/export?days=7",
            "/api/devices",
            "/api/day/" + date.today().isoformat(),
            "/api/apps/com.secrealice.app/analysis?days=7",
        ):
            with self.subTest(path=path):
                body = self.alice.get(path)
                self.assertEqual(body.status_code, 200, path)
                self.assertIn(ALICE, body.text, f"{path} lost its own data")

    def test_anonymous_gets_nothing(self) -> None:
        anon = TestClient(app)
        for path in PROTECTED_GETS:
            with self.subTest(path=path):
                self.assertEqual(
                    anon.get(path).status_code,
                    401,
                    f"{path} answered an anonymous caller",
                )
        # The session probe is public by design and must report nobody.
        me = anon.get("/api/auth/me").json()
        self.assertIsNone(me.get("user"))

    # ----------------------------------------------------------------- writes
    def test_public_ids_are_uuidv7_not_integer_keys(self) -> None:
        """The API must speak UUIDs while integer keys stay internal."""
        self.assertEqual(uuid.UUID(self.alice_goal_id).version, 7)
        me = self.alice.get("/api/auth/me").json()["user"]
        self.assertEqual(uuid.UUID(me["id"]).version, 7)
        devices = self.alice.get("/api/devices").json()["devices"]
        self.assertTrue(devices)
        for device in devices:
            self.assertEqual(uuid.UUID(device["id"]).version, 7)

        # The row's internal integer key must not be addressable through the
        # API, even by its owner: only the public UUID resolves.
        with SessionLocal() as db:
            goal = db.scalar(
                select(Goal).where(Goal.public_id == self.alice_goal_id)
            )
            self.assertIsNotNone(goal)
            internal_id = goal.id
        self.assertEqual(
            self.alice.patch(
                f"/api/goals/{internal_id}", json={"done": True}
            ).status_code,
            404,
        )

    def test_goal_idor_is_blocked(self) -> None:
        self.assertEqual(
            self.bob.patch(
                f"/api/goals/{self.alice_goal_id}", json={"done": True}
            ).status_code,
            404,
        )
        self.assertEqual(
            self.bob.delete(f"/api/goals/{self.alice_goal_id}").status_code,
            404,
        )
        goals = self.alice.get("/api/goals").json()["goals"]
        target = next(g for g in goals if g["id"] == self.alice_goal_id)
        self.assertFalse(target["done"], "IDOR changed another account's goal")

    def test_bob_writes_cannot_touch_alice(self) -> None:
        before_intention = self.alice.get("/api/goals").json()["intention"]
        before_focus = self.alice.get("/api/focus/stats?days=30").json()[
            "summary"
        ]["total_minutes"]
        before_profile = self.alice.get("/api/profile").json()

        # Bob writes everywhere he can.
        self.bob.put("/api/intention", json={"text": f"{BOB} intention"})
        self.bob.patch("/api/profile", json={"daily_focus_goal": 999})
        self.bob.put(
            "/api/focus/lock",
            json={"active": True, "minutes": 30, "label": BOB},
        )
        self.bob.post(
            "/api/focus-sessions", json={"minutes": 60, "label": BOB}
        )
        self.bob.post("/api/goals", json={"title": f"{BOB} second goal"})

        after = self.alice.get("/api/goals").json()
        self.assertEqual(after["intention"], before_intention)
        # One goal today (the other was seeded on yesterday).
        self.assertEqual(len(after["goals"]), 1)
        self.assertIn(ALICE, after["goals"][0]["title"])
        self.assertEqual(
            self.alice.get("/api/focus/stats?days=30").json()["summary"][
                "total_minutes"
            ],
            before_focus,
        )
        self.assertEqual(
            self.alice.get("/api/profile").json()["daily_focus_goal"],
            before_profile["daily_focus_goal"],
        )
        self.assertFalse(self.alice.get("/api/focus/lock").json()["active"])

    def test_carry_over_cannot_import_other_users_goals(self) -> None:
        result = self.bob.post("/api/goals/carry-over").json()
        self.assertEqual(result["copied"], 0)
        titles = [g["title"] for g in result["goals"]]
        self.assertNotIn(f"{ALICE} unfinished", titles)

    # --------------------------------------------------------------- hardening
    def test_security_headers_present(self) -> None:
        response = self.alice.get("/api/health")
        self.assertIn("content-security-policy", response.headers)
        self.assertEqual(
            response.headers.get("x-content-type-options"), "nosniff"
        )
        self.assertTrue(response.headers.get("x-frame-options"))

    def test_tokens_are_stored_hashed(self) -> None:
        with SessionLocal() as db:
            device = (
                db.query(Device)
                .filter(
                    Device.user_id == self.alice_user_id,
                    Device.name == f"{ALICE} device",
                )
                .one()
            )
            # The raw device token appears nowhere in the row: only its
            # SHA-256 hash and a short non-reversible hint are stored.
            self.assertEqual(len(device.token_hash), 64)
            self.assertNotIn(self.alice_device_token, device.token_hash)
            self.assertNotIn(self.alice_device_token, device.token_hint or "")
            session = (
                db.query(AuthSession)
                .filter(AuthSession.token_hash == hash_token(self.alice_session))
                .one()
            )
            # The raw session cookie is never persisted.
            self.assertIsNone(session.token)
            self.assertEqual(session.token_hash, hash_token(self.alice_session))

    def test_proxy_header_cannot_be_spoofed_to_reset_the_rate_limit(self) -> None:
        """The leftmost XFF entry is client-controlled and must be ignored."""
        original = middleware.settings
        middleware.settings = types.SimpleNamespace(
            TRUST_PROXY_HEADERS=True, TRUST_CF_HEADERS=False
        )
        try:
            scope = {
                "type": "http",
                "headers": [
                    (
                        b"x-forwarded-for",
                        b"203.0.113.9, 198.51.100.7",
                    )
                ],
                "client": ("10.0.0.1", 1234),
            }
            self.assertEqual(
                middleware._client_ips(scope), ["198.51.100.7"]
            )

            # Without TRUST_CF_HEADERS, a spoofed CF-Connecting-IP must be
            # ignored so an attacker cannot lock out an arbitrary victim IP.
            scope["headers"].append((b"cf-connecting-ip", b"192.0.2.5"))
            self.assertEqual(
                middleware._client_ips(scope),
                ["198.51.100.7"],
            )

            # With TRUST_CF_HEADERS enabled (Cloudflare-only deployment),
            # CF-Connecting-IP identifies the client instead of Cloudflare's
            # shared edge hop in X-Forwarded-For.
            middleware.settings = types.SimpleNamespace(
                TRUST_PROXY_HEADERS=True, TRUST_CF_HEADERS=True
            )
            self.assertEqual(
                middleware._client_ips(scope),
                ["192.0.2.5"],
            )

            middleware.settings = types.SimpleNamespace(
                TRUST_PROXY_HEADERS=True, TRUST_CF_HEADERS=False
            )
            scope["headers"] = [(b"x-forwarded-for", b"not-an-ip")]
            self.assertEqual(middleware._client_ips(scope), ["10.0.0.1"])
        finally:
            middleware.settings = original

    def test_rate_limiter_blocks_floods(self) -> None:
        """A flood of sensitive requests gets a 429 (own process, low limit)."""
        code = textwrap.dedent(
            """
            from fastapi.testclient import TestClient
            from app.main import app
            with TestClient(app) as client:
                codes = [
                    client.get("/api/auth/config").status_code
                    for _ in range(8)
                ]
            print("CODES", codes)
            """
        )
        env = dict(os.environ)
        env.update(
            {
                "DATABASE_URL": f"sqlite:///{_TMP}/ratelimit.db",
                "RATE_LIMIT_ENABLED": "true",
                "RATE_LIMIT_SENSITIVE_PER_MINUTE": "3",
                "RATE_LIMIT_PER_MINUTE": "600",
                "AUDIT_LOG_ENABLED": "false",
            }
        )
        result = subprocess.run(
            [sys.executable, "-c", code],
            capture_output=True,
            text=True,
            env=env,
            timeout=120,
        )
        self.assertIn("CODES", result.stdout, result.stderr[-500:])
        raw = result.stdout.split("CODES", 1)[1].strip()
        codes = json.loads(raw.replace("'", '"'))
        self.assertEqual(codes[0], 200)
        self.assertIn(429, codes, f"rate limiter never engaged: {codes}")

    def tearDown(self) -> None:
        self.client_cm.__exit__(None, None, None)


if __name__ == "__main__":
    unittest.main()
