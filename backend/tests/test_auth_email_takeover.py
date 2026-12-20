"""OAuth email-linking must not let a different Google identity take over an
existing account. A recycled/reassigned verified email could otherwise inherit
the victim's workspace and silently rotate their google_sub (takeover + lockout
primitive). Confirmed by the auth audit; this locks the fix.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_auth_email_takeover
"""

import json
import os
import tempfile
import unittest
import uuid
from datetime import datetime

_TMP = tempfile.mkdtemp(prefix="liveit-auth-takeover-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/auth.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ["GOOGLE_CLIENT_ID"] = "client-id"
os.environ["GOOGLE_CLIENT_SECRET"] = "client-secret"

from unittest import mock  # noqa: E402

from fastapi.testclient import TestClient  # noqa: E402

from app.database import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import BrowserUsage, User  # noqa: E402
from app.routers import auth as auth_mod  # noqa: E402

STATE = "stateval-xyz"
CODE = "auth-code"
EMAIL = "owner@example.com"
VICTIM_SUB = "google-sub-victim-original"


class _Resp:
    def __init__(self, data: dict) -> None:
        self._data = data

    def read(self) -> bytes:
        return json.dumps(self._data).encode("utf-8")

    def __enter__(self) -> "_Resp":
        return self

    def __exit__(self, *exc) -> bool:
        return False


def _fake_urlopen(info: dict):
    def run(request, timeout=None):
        if request.full_url == auth_mod.GOOGLE_TOKEN:
            return _Resp({"access_token": "ya29.fake"})
        if request.full_url == auth_mod.GOOGLE_USERINFO:
            return _Resp(info)
        raise AssertionError(f"unexpected url {request.full_url}")

    return run


class EmailTakeoverTest(unittest.TestCase):
    def setUp(self) -> None:
        Base.metadata.drop_all(bind=engine)
        Base.metadata.create_all(bind=engine)
        self.suffix = uuid.uuid4().hex
        with SessionLocal() as db:
            victim = User(google_sub=VICTIM_SUB, email=EMAIL, name="Owner")
            db.add(victim)
            db.commit()
            db.refresh(victim)
            db.add(
                BrowserUsage(
                    user_id=victim.id,
                    day=datetime.utcnow().date(),
                    browser="Chrome",
                    device="victim-device",
                    domain="secret.corp",
                    label="secret.corp",
                    category="Work",
                    minutes=10,
                    seconds=600,
                    opens=1,
                )
            )
            db.commit()

        self.client = TestClient(app)
        self.client.cookies.set(auth_mod.STATE_COOKIE, STATE)

    def _callback(self, info: dict):
        with mock.patch.object(
            auth_mod.urllib.request, "urlopen", _fake_urlopen(info)
        ):
            return self.client.get(
                "/api/auth/google/callback",
                params={"code": CODE, "state": STATE},
                follow_redirects=False,
            )

    def _victim_sub(self) -> str:
        with SessionLocal() as db:
            return db.query(User).filter(User.email == EMAIL).one().google_sub

    def test_different_sub_same_email_is_refused_and_not_relinked(self) -> None:
        response = self._callback(
            {
                "sub": "google-sub-ATTACKER",
                "email": EMAIL,
                "email_verified": True,
                "name": "Attacker",
            }
        )
        self.assertEqual(response.status_code, 302, response.text)
        self.assertTrue(
            response.headers["location"].endswith("/?auth=email_taken"),
            response.headers["location"],
        )
        # No session issued to the attacker.
        self.assertNotIn(
            auth_mod.COOKIE,
            response.cookies,
            "a refused takeover must not set a session cookie",
        )
        # Victim's federated identity is untouched.
        self.assertEqual(self._victim_sub(), VICTIM_SUB)
        # And the attacker's cookie jar still cannot read the victim's data.
        anon = TestClient(app)
        self.assertEqual(anon.get("/api/browser").status_code, 401)

    def test_matching_sub_still_logs_in(self) -> None:
        response = self._callback(
            {
                "sub": VICTIM_SUB,
                "email": EMAIL,
                "email_verified": True,
                "name": "Owner",
            }
        )
        self.assertEqual(response.status_code, 302, response.text)
        self.assertTrue(
            response.headers["location"].endswith("/app"),
            response.headers["location"],
        )
        self.assertIn(auth_mod.COOKIE, response.cookies)
        self.assertEqual(self._victim_sub(), VICTIM_SUB)

    def test_known_account_cannot_claim_another_accounts_email(self) -> None:
        # A signed-in Google identity whose Google email changed to an address
        # another account already owns must be refused, not hit a 500 on the
        # unique email constraint.
        other_email = f"other-{self.suffix}@example.com"
        with SessionLocal() as db:
            db.add(
                User(
                    google_sub=f"google-sub-other-{self.suffix}",
                    email=other_email,
                    name="Other",
                )
            )
            db.commit()
        response = self._callback(
            {
                "sub": VICTIM_SUB,
                "email": other_email,
                "email_verified": True,
                "name": "Owner",
            }
        )
        self.assertEqual(response.status_code, 302, response.text)
        self.assertTrue(
            response.headers["location"].endswith("/?auth=email_taken"),
            response.headers["location"],
        )
        self.assertNotIn(auth_mod.COOKIE, response.cookies)
        with SessionLocal() as db:
            victim = db.query(User).filter(User.google_sub == VICTIM_SUB).one()
            self.assertEqual(victim.email, EMAIL)
            other = db.query(User).filter(User.email == other_email).one()
            self.assertEqual(other.google_sub, f"google-sub-other-{self.suffix}")

    def test_new_identity_creates_account(self) -> None:
        new_email = f"fresh-{self.suffix}@example.com"
        response = self._callback(
            {
                "sub": f"google-sub-new-{self.suffix}",
                "email": new_email,
                "email_verified": True,
                "name": "Fresh",
            }
        )
        self.assertEqual(response.status_code, 302, response.text)
        self.assertTrue(response.headers["location"].endswith("/app"))
        with SessionLocal() as db:
            self.assertIsNotNone(
                db.query(User).filter(User.email == new_email).one_or_none()
            )


if __name__ == "__main__":
    unittest.main()
