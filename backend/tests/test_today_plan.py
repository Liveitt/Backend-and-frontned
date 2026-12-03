"""Daily plan: add, complete, carry over and clear today's goals.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_today_plan
"""

import os
import tempfile
import unittest
from datetime import date, datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-plan-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/plan.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, Goal, User  # noqa: E402
from app.scope import hash_token  # noqa: E402


class TodayPlanTest(unittest.TestCase):
    def setUp(self) -> None:
        self.client_cm = TestClient(app)
        self.client = self.client_cm.__enter__()
        self.today = date.today()
        with SessionLocal() as db:
            user = User(google_sub="plan-test", email="plan@example.com")
            db.add(user)
            db.flush()
            db.add(
                AuthSession(
                    token=None,
                    token_hash=hash_token("plan-token"),
                    user_id=user.id,
                    expires_at=datetime.utcnow() + timedelta(days=1),
                )
            )
            db.add(
                Goal(
                    user_id=user.id,
                    day=self.today - timedelta(days=1),
                    title="Finish yesterday's draft",
                    category="Work",
                    position=0,
                )
            )
            db.commit()
        self.client.cookies.set("liveit_session", "plan-token")

    def tearDown(self) -> None:
        self.client_cm.__exit__(None, None, None)

    def test_plan_round_trip(self) -> None:
        r = self.client.get("/api/goals")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["progress"], {"done": 0, "total": 0})

        r = self.client.post(
            "/api/goals", json={"title": "Ship the plan", "category": "Today"}
        )
        self.assertEqual(r.status_code, 201)
        goal_id = r.json()["id"]

        r = self.client.patch(f"/api/goals/{goal_id}", json={"done": True})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["done"])

        r = self.client.put("/api/intention", json={"text": "One hard thing"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["intention"], "One hard thing")

        # Carry-over copies only the unfinished goal and skips duplicates.
        r = self.client.post("/api/goals/carry-over")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["copied"], 1)
        titles = [goal["title"] for goal in body["goals"]]
        self.assertIn("Finish yesterday's draft", titles)
        self.assertIn("Ship the plan", titles)

        r = self.client.post("/api/goals/carry-over")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["copied"], 0)

        r = self.client.delete(f"/api/goals/{goal_id}")
        self.assertEqual(r.status_code, 204)
        r = self.client.get("/api/goals")
        self.assertEqual(r.json()["progress"]["total"], 1)


if __name__ == "__main__":
    unittest.main()
