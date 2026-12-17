"""Regression tests for read-cache ordering and sliding device-token expiry.

The read cache used to answer GETs before authentication, so a revoked
session could still read its own cached pages for the TTL. The cache now
lives inside the auth middleware; these tests pin that ordering and the
device-token expiry behaviour.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_session_cache_and_device_expiry
"""

import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-cache-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/cache.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import delete  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, Device, Profile, User  # noqa: E402
from app.scope import forget_session, hash_token  # noqa: E402


def _seed(tag: str) -> tuple[TestClient, str, int]:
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


class SessionCacheAndDeviceExpiryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._cm = TestClient(app)
        cls.root = cls._cm.__enter__()

    @classmethod
    def tearDownClass(cls) -> None:
        cls._cm.__exit__(None, None, None)

    def test_cache_never_serves_a_revoked_session(self) -> None:
        client, session, _ = _seed("revoked")
        self.assertEqual(client.get("/api/apps?days=7").status_code, 200)
        # Warm the read cache: the same GET is a cache hit from here on.
        self.assertEqual(client.get("/api/apps?days=7").status_code, 200)
        # Revoke server-side (for example logout-all from another worker)
        # without going through this worker's logout route.
        with SessionLocal() as db:
            db.execute(
                delete(AuthSession).where(
                    AuthSession.token_hash == hash_token(session)
                )
            )
            db.commit()
        forget_session(session)
        # Authentication runs before the cache now, so the cached body must
        # not be served to the revoked session.
        self.assertEqual(client.get("/api/apps?days=7").status_code, 401)

    def test_device_token_expires_and_slides(self) -> None:
        client, _, _ = _seed("device")
        token = client.post("/api/devices", json={"name": "Phone"}).json()["token"]
        headers = {"X-Liveit-Token": token, "X-Liveit-Device": "dev-123"}
        # Use a client with NO session cookie: this must authenticate through
        # the device token alone, which is the path under test.
        device_client = TestClient(app)
        self.assertEqual(
            device_client.get("/api/focus/lock", headers=headers).status_code, 200
        )

        # Force the expiry into the past: the token is now dead.
        with SessionLocal() as db:
            device = db.query(Device).filter(
                Device.token_hash == hash_token(token)
            ).one()
            device.expires_at = datetime.utcnow() - timedelta(minutes=1)
            db.commit()
        expired = device_client.get("/api/focus/lock", headers=headers)
        self.assertEqual(expired.status_code, 401)
        self.assertIn("expired", expired.json()["detail"].lower())

        # Renew it (as a re-pair would) and let normal use slide it forward.
        with SessionLocal() as db:
            device = db.query(Device).filter(
                Device.token_hash == hash_token(token)
            ).one()
            device.expires_at = datetime.utcnow() + timedelta(days=1)
            device.last_seen = datetime.utcnow() - timedelta(minutes=5)
            db.commit()
        self.assertEqual(
            device_client.get("/api/focus/lock", headers=headers).status_code, 200
        )
        with SessionLocal() as db:
            device = db.query(Device).filter(
                Device.token_hash == hash_token(token)
            ).one()
            self.assertGreater(
                device.expires_at,
                datetime.utcnow() + timedelta(days=170),
                "a used token renews its sliding expiry",
            )


    def test_ensure_device_expiry_backfills_null_tokens(self) -> None:
        # Regression: the expiry backfill used to run BEFORE the legacy-token
        # migration, and it is a one-shot, so migrated tokens were left with a
        # NULL expires_at — which the sliding-expiry check treats as "never
        # expires", letting an abandoned legacy token replay forever.
        from app.main import _ensure_device_expiry

        _client, _, user_id = _seed("expiry-backfill")
        raw = f"legacy-null-{uuid.uuid4().hex}"
        with SessionLocal() as db:
            db.add(
                Device(
                    user_id=user_id,
                    name="Legacy",
                    token_hash=hash_token(raw),
                )
            )
            db.commit()

        with SessionLocal() as db:
            device = db.query(Device).filter(
                Device.token_hash == hash_token(raw)
            ).one()
            self.assertIsNone(device.expires_at)

        _ensure_device_expiry()

        with SessionLocal() as db:
            device = db.query(Device).filter(
                Device.token_hash == hash_token(raw)
            ).one()
            self.assertIsNotNone(device.expires_at)
            self.assertGreater(device.expires_at, datetime.utcnow())


if __name__ == "__main__":
    unittest.main()
