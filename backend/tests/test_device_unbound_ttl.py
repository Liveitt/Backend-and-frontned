"""A freshly minted device token must not stay claimable for months.

`issue_device_token` gave every new token the full DEVICE_TOKEN_DAYS
inactivity window before its first use. The token is unbound until the
first sync claims it for one install id, so a copy stolen during that
window could bind first — and read or poison the account until the real
device's use triggered the mismatch lockdown.

Fresh mints now expire after a short claim grace (60 minutes) and the
first successful use renews them to the full window, exactly like the
sliding renewal for bound tokens.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_device_unbound_ttl
"""

import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-unbound-")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_TMP}/shared.db")
os.environ.setdefault("AUDIT_LOG_ENABLED", "false")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, Device, User  # noqa: E402
from app.routers.devices import UNBOUND_TOKEN_GRACE  # noqa: E402
from app.scope import hash_token  # noqa: E402
from app.timeutil import utcnow  # noqa: E402


class UnboundTokenTtlTest(unittest.TestCase):
    """Unbound tokens get the claim grace; first use restores the window."""

    def setUp(self) -> None:
        self.cm = TestClient(app)
        self.root = self.cm.__enter__()
        suffix = uuid.uuid4().hex
        session = f"ttl-session-{suffix}"
        with SessionLocal() as db:
            user = User(
                google_sub=f"ttl-{suffix}",
                email=f"ttl-{suffix}@example.com",
            )
            db.add(user)
            db.commit()
            db.refresh(user)
            db.add(
                AuthSession(
                    token=None,
                    token_hash=hash_token(session),
                    user_id=user.id,
                    expires_at=datetime.utcnow() + timedelta(days=1),
                )
            )
            db.commit()
            self.user_id = user.id
        self.client = TestClient(app)
        self.client.cookies.set("liveit_session", session)

    def tearDown(self) -> None:
        self.cm.__exit__(None, None, None)

    def mint(self) -> tuple[str, str]:
        response = self.client.post(
            "/api/devices", json={"name": "TTL device"}
        )
        self.assertEqual(response.status_code, 201, response.text)
        body = response.json()
        return body["token"], body["device"]["id"]

    def device_row(self, token: str) -> Device:
        with SessionLocal() as db:
            device = db.query(Device).filter(
                Device.token_hash == hash_token(token)
            ).one()
            db.refresh(device)
            return device

    def ingest(self, token: str, device_id: str):
        today = utcnow().date().isoformat()
        return self.client.post(
            "/api/ingest/browser",
            headers={
                "X-Liveit-Token": token,
                "X-Liveit-Device": device_id,
                "X-Liveit-Date": today,
            },
            json={
                "day": today,
                "sites": [
                    {"domain": "ttl.example", "label": "ttl", "minutes": 1}
                ],
            },
        )

    def test_fresh_token_expires_after_the_claim_grace(self) -> None:
        token, _ = self.mint()
        device = self.device_row(token)
        self.assertIsNotNone(device.expires_at, "fresh token carries expiry")
        self.assertIsNone(device.device_id, "fresh token starts unbound")
        limit = utcnow() + UNBOUND_TOKEN_GRACE + timedelta(minutes=5)
        floor = utcnow() + timedelta(minutes=50)
        self.assertIsNotNone(device.expires_at)
        self.assertLessEqual(device.expires_at, limit, "grace is one hour")
        self.assertGreaterEqual(
            device.expires_at,
            floor,
            "the grace is long enough for the normal pair-then-sync flow",
        )

    def test_first_use_renews_to_the_full_window(self) -> None:
        from app.core.settings import settings

        token, device_id = self.mint()
        response = self.ingest(token, device_id)
        self.assertEqual(response.status_code, 200, response.text)
        device = self.device_row(token)
        self.assertEqual(device.device_id, device_id, "first use binds it")
        self.assertGreater(
            device.expires_at,
            utcnow() + timedelta(days=settings.DEVICE_TOKEN_DAYS - 1),
            "claiming restores the full inactivity window",
        )

    def test_expired_unbound_token_is_rejected(self) -> None:
        token, device_id = self.mint()
        with SessionLocal() as db:
            device = (
                db.query(Device)
                .filter(Device.token_hash == hash_token(token))
                .one()
            )
            device.expires_at = utcnow() - timedelta(minutes=1)
            db.commit()
        response = self.ingest(token, device_id)
        self.assertEqual(response.status_code, 401, response.text)
        device = self.device_row(token)
        self.assertIsNone(
            device.device_id, "an expired unbound token never binds"
        )


if __name__ == "__main__":
    unittest.main()
