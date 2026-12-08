"""Goal progress must follow the goals themselves.

A goal list is only useful if "1 of 3 done" stays true while a mutation is in
flight. This test pins the server's progress arithmetic at every step so the
Today's plan card cannot jump to "all done" before the last goal is checked.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_goal_progress
"""

import os
import tempfile
import unittest
from datetime import datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-goal-progress-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/goals.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthSession, User  # noqa: E402
from app.scope import hash_token  # noqa: E402


class GoalProgressTest(unittest.TestCase):
    def setUp(self) -> None:
        self.client_cm = TestClient(app)
        self.client = self.client_cm.__enter__()
        suffix = self._testMethodName
        token = f"progress-token-{suffix}"
        with SessionLocal() as db:
            user = User(
                google_sub=f"goal-progress-{suffix}",
                email=f"{suffix}@example.com",
            )
            db.add(user)
            db.flush()
            db.add(
                AuthSession(
                    token=None,
                    token_hash=hash_token(token),
                    user_id=user.id,
                    expires_at=datetime.utcnow() + timedelta(days=1),
                )
            )
            db.commit()
        self.client.cookies.set("liveit_session", token)

    def tearDown(self) -> None:
        self.client_cm.__exit__(None, None, None)

    def _add(self, title: str) -> int:
        response = self.client.post(
            "/api/goals", json={"title": title, "category": "Today"}
        )
        self.assertEqual(response.status_code, 201)
        return response.json()["id"]

    def test_progress_tracks_each_goal(self) -> None:
        self.assertEqual(
            self.client.get("/api/goals").json()["progress"],
            {"done": 0, "total": 0},
        )

        first = self._add("Draft the release note")
        second = self._add("Review the diff")
        third = self._add("Send the update")
        self.assertEqual(
            self.client.get("/api/goals").json()["progress"],
            {"done": 0, "total": 3},
        )

        # One checked goal out of three must never read as "all done".
        self.client.patch(f"/api/goals/{first}", json={"done": True})
        body = self.client.get("/api/goals").json()
        self.assertEqual(body["progress"], {"done": 1, "total": 3})
        self.assertEqual(
            {goal["id"]: goal["done"] for goal in body["goals"]},
            {first: True, second: False, third: False},
        )

        self.client.patch(f"/api/goals/{second}", json={"done": True})
        self.assertEqual(
            self.client.get("/api/goals").json()["progress"],
            {"done": 2, "total": 3},
        )

        self.client.patch(f"/api/goals/{third}", json={"done": True})
        self.assertEqual(
            self.client.get("/api/goals").json()["progress"],
            {"done": 3, "total": 3},
        )

        # Unchecking the last goal must reopen the plan.
        self.client.patch(f"/api/goals/{third}", json={"done": False})
        self.assertEqual(
            self.client.get("/api/goals").json()["progress"],
            {"done": 2, "total": 3},
        )

        # Deleting a completed goal adjusts both sides of the fraction.
        self.client.delete(f"/api/goals/{first}")
        self.assertEqual(
            self.client.get("/api/goals").json()["progress"],
            {"done": 1, "total": 2},
        )

    def test_new_goal_keeps_a_stable_position_after_delete(self) -> None:
        first = self._add("First")
        second = self._add("Second")
        third = self._add("Third")
        self.client.delete(f"/api/goals/{second}")

        fourth = self._add("Fourth")
        body = self.client.get("/api/goals").json()
        self.assertEqual(
            [goal["title"] for goal in body["goals"]],
            ["First", "Third", "Fourth"],
        )
        self.assertGreater(
            next(goal["position"] for goal in body["goals"] if goal["id"] == fourth),
            next(goal["position"] for goal in body["goals"] if goal["id"] == third),
        )
        self.assertEqual(first, body["goals"][0]["id"])

    def test_blank_titles_are_rejected(self) -> None:
        self.assertEqual(
            self.client.post(
                "/api/goals", json={"title": "   ", "category": "Today"}
            ).status_code,
            422,
        )
        goal_id = self._add("Real goal")
        self.assertEqual(
            self.client.patch(
                f"/api/goals/{goal_id}", json={"title": "   "}
            ).status_code,
            422,
        )


if __name__ == "__main__":
    unittest.main()
