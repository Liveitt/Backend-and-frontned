"""The legacy quarantine must never touch rows a real account already owns.

`_ensure_user_isolation` used to claim every `user_id IS NULL` row for the
most recently active account and then hand that same account to
`_quarantine_legacy_data`, which moved **all** of the account's rows to
`user_id = -1`. On a database that reached this migration after per-account
writes already existed, that silently hid the account's whole history behind
a quarantined id no login can match.

The migration now claims legacy (NULL) rows straight into -1 and leaves
anything with a real `user_id` alone. This test rebuilds the pre-isolation
shape (nullable `user_id`) on a scratch database and proves both halves.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_legacy_quarantine
"""

import os
import tempfile
import unittest
import uuid
from datetime import date

_TMP = tempfile.mkdtemp(prefix="liveit-quarantine-")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_TMP}/shared.db")
os.environ.setdefault("AUDIT_LOG_ENABLED", "false")

from sqlalchemy import create_engine, text  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

import app.main as main  # noqa: E402
from app.database import Base  # noqa: E402
from app.models import Goal, Profile, User  # noqa: E402


def _make_user_id_nullable(engine, table: str) -> None:
    """Rebuild `table` with a nullable `user_id`, the pre-isolation shape.

    The isolation migration adds the column as nullable INTEGER on real
    legacy databases; tables created from the models have it NOT NULL, so
    the test recreates that older shape column-for-column.
    """
    with engine.begin() as connection:
        columns = connection.execute(
            text(f'PRAGMA table_info("{table}")')
        ).mappings().all()
        definitions = []
        for column in columns:
            if column["name"] == "user_id":
                definitions.append('"user_id" INTEGER')
                continue
            declaration = f'"{column["name"]}" {column["type"] or "TEXT"}'
            if column["pk"]:
                declaration += " PRIMARY KEY"
            if column["notnull"]:
                declaration += " NOT NULL"
            if column["dflt_value"] is not None:
                declaration += f" DEFAULT {column['dflt_value']}"
            definitions.append(declaration)
        connection.execute(text(f'DROP TABLE IF EXISTS "{table}_legacy"'))
        connection.execute(
            text(f'CREATE TABLE "{table}_legacy" ({", ".join(definitions)})')
        )
        connection.execute(
            text(f'INSERT INTO "{table}_legacy" SELECT * FROM "{table}"')
        )
        connection.execute(text(f'DROP TABLE "{table}"'))
        connection.execute(
            text(f'ALTER TABLE "{table}_legacy" RENAME TO "{table}"')
        )


class LegacyQuarantineTest(unittest.TestCase):
    """Legacy rows go to -1; a real account's rows never move."""

    def setUp(self) -> None:
        self.engine = create_engine(
            f"sqlite:///{_TMP}/legacy-{uuid.uuid4().hex}.db"
        )
        Base.metadata.create_all(self.engine)
        _make_user_id_nullable(self.engine, "goals")
        _make_user_id_nullable(self.engine, "profile")
        with Session(self.engine) as db:
            account_a = User(google_sub="a", email="a@example.com")
            account_b = User(google_sub="b", email="b@example.com")
            db.add_all([account_a, account_b])
            db.commit()
            db.refresh(account_a)
            db.refresh(account_b)
            db.add_all(
                [
                    Goal(user_id=None, day=date(2026, 1, 1), title="legacy"),
                    Goal(
                        user_id=account_a.id,
                        day=date(2026, 1, 2),
                        title="a-own-goal",
                    ),
                    Goal(
                        user_id=account_b.id,
                        day=date(2026, 1, 3),
                        title="b-own-goal",
                    ),
                    Profile(user_id=None, name="Legacy", handle="legacy"),
                    Profile(user_id=account_a.id, name="A", handle="a"),
                ]
            )
            db.commit()
            self.account_a = account_a.id
            self.account_b = account_b.id
        self._previous_engine = main.engine
        main.engine = self.engine

    def tearDown(self) -> None:
        main.engine = self._previous_engine
        self.engine.dispose()

    def owner_of_goal(self, title: str):
        with self.engine.connect() as connection:
            return connection.execute(
                text("SELECT user_id FROM goals WHERE title = :title"),
                {"title": title},
            ).scalar()

    def owner_of_profile(self, handle: str):
        with self.engine.connect() as connection:
            return connection.execute(
                text("SELECT user_id FROM profile WHERE handle = :handle"),
                {"handle": handle},
            ).scalar()

    def assert_owners_intact(self) -> None:
        self.assertEqual(
            self.owner_of_goal("legacy"), -1, "legacy row is quarantined"
        )
        self.assertEqual(
            self.owner_of_goal("a-own-goal"),
            self.account_a,
            "account A keeps its own rows (the old flow moved them to -1)",
        )
        self.assertEqual(
            self.owner_of_goal("b-own-goal"),
            self.account_b,
            "account B keeps its own rows",
        )
        self.assertEqual(
            self.owner_of_profile("legacy"), -1, "legacy profile quarantined"
        )
        self.assertEqual(
            self.owner_of_profile("a"),
            self.account_a,
            "account A keeps its own profile",
        )

    def test_quarantine_never_moves_real_accounts_rows(self) -> None:
        main._ensure_user_isolation()
        self.assert_owners_intact()

        main._quarantine_legacy_data()
        self.assert_owners_intact()
        with self.engine.connect() as connection:
            marker = connection.execute(
                text(
                    "SELECT value FROM schema_meta "
                    "WHERE key = 'legacy_quarantine_v1'"
                )
            ).scalar()
            self.assertEqual(marker, "1", "quarantine marker is recorded")
            token = connection.execute(
                text(
                    "SELECT ingest_token FROM profile "
                    "WHERE handle = 'a' AND ingest_token IS NOT NULL"
                )
            ).scalar()
            self.assertTrue(token, "legacy ingest token upgrade still runs")

        # Both steps are one-time: a second run must change nothing.
        main._ensure_user_isolation()
        main._quarantine_legacy_data()
        self.assert_owners_intact()


if __name__ == "__main__":
    unittest.main()
