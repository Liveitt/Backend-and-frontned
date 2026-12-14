"""Feedback endpoint: auth, validation, storage and reply address."""

import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-feedback-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/feedback.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"
# Keep the background email task offline; the note must still be stored.
os.environ["SMTP_HOST"] = ""

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, Feedback, User  # noqa: E402
from app.scope import hash_token  # noqa: E402


class FeedbackTest(unittest.TestCase):
    def setUp(self) -> None:
        self.cm = TestClient(app)
        self.cm.__enter__()

        suffix = uuid.uuid4().hex
        self.session = f"feedback-session-{suffix}"
        self.email = f"feedback-{suffix}@example.com"
        with SessionLocal() as db:
            user = User(
                google_sub=f"feedback-{suffix}",
                email=self.email,
                name="Feedback Tester",
            )
            db.add(user)
            db.commit()
            db.refresh(user)
            self.user_id = user.id
            db.add(
                AuthSession(
                    token=None,
                    token_hash=hash_token(self.session),
                    user_id=user.id,
                    expires_at=datetime.utcnow() + timedelta(days=1),
                )
            )
            db.commit()

        self.client = TestClient(app)
        self.client.cookies.set("liveit_session", self.session)

    def tearDown(self) -> None:
        self.cm.__exit__(None, None, None)

    def test_requires_a_signed_in_session(self) -> None:
        response = TestClient(app).post(
            "/api/feedback", json={"message": "Hello"}
        )
        self.assertEqual(response.status_code, 401, response.text)

    def test_stores_note_and_uses_account_email(self) -> None:
        response = self.client.post(
            "/api/feedback",
            json={
                "message": "  Add a weekly digest  ",
                "rating": 5,
                "page": "/app",
                "platform": "Firefox · desktop",
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        with SessionLocal() as db:
            row = db.get(Feedback, response.json()["id"])
            self.assertIsNotNone(row)
            assert row is not None
            self.assertEqual(row.user_id, self.user_id)
            self.assertEqual(row.email, self.email)
            self.assertEqual(row.message, "Add a weekly digest")
            self.assertEqual(row.rating, 5)
            self.assertEqual(row.page, "/app")
            self.assertFalse(row.emailed)

    def test_rating_alone_is_enough(self) -> None:
        response = self.client.post("/api/feedback", json={"rating": 4})
        self.assertEqual(response.status_code, 201, response.text)

    def test_empty_note_and_rating_is_rejected(self) -> None:
        response = self.client.post(
            "/api/feedback", json={"message": "   "}
        )
        self.assertEqual(response.status_code, 422, response.text)

    def test_one_account_cannot_flood_the_inbox(self) -> None:
        for _ in range(5):
            response = self.client.post("/api/feedback", json={"rating": 5})
            self.assertEqual(response.status_code, 201, response.text)
        blocked = self.client.post("/api/feedback", json={"rating": 5})
        self.assertEqual(blocked.status_code, 429, blocked.text)

    def test_oversized_request_body_is_rejected(self) -> None:
        response = self.client.post(
            "/api/feedback",
            content=b"x" * 2_000_001,
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(response.status_code, 413, response.text)

    def test_bad_reply_email_is_rejected(self) -> None:
        for bad in ("not-an-email", "one@example.com,two@example.com"):
            response = self.client.post(
                "/api/feedback",
                json={"message": "Hi", "email": bad},
            )
            self.assertEqual(response.status_code, 422, response.text)


if __name__ == "__main__":
    unittest.main()
