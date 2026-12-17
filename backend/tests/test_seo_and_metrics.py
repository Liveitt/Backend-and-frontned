"""Public discovery surface: robots, sitemap, pre-rendered pages and metrics.

These routes are deliberately outside the account boundary, so the tests also
assert that nothing personal leaks through them.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_seo_and_metrics
"""

import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta

_TMP = tempfile.mkdtemp(prefix="liveit-seo-")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_TMP}/seo.db")
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import (  # noqa: E402
    AuthSession,
    BrowserUsage,
    DailyStat,
    Device,
    FocusSession,
    User,
)
from app.scope import hash_token  # noqa: E402
from app.timeutil import utcnow  # noqa: E402


class SeoAndMetricsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.cm = TestClient(app)
        self.root = self.cm.__enter__()
        self.client = TestClient(app)
        self.suffix = uuid.uuid4().hex
        self.session = f"seo-session-{self.suffix}"
        with SessionLocal() as db:
            self.user = User(
                google_sub=f"seo-{self.suffix}",
                email=f"seo-{self.suffix}@example.com",
                name="SEO User",
                last_login=datetime.utcnow(),
            )
            db.add(self.user)
            db.commit()
            db.refresh(self.user)
            self.user_id = self.user.id
            self.public_id = self.user.public_id
            db.add_all(
                [
                    Device(
                        user_id=self.user_id,
                        name="Browser",
                        token_hash=hash_token(f"tok-{self.suffix}"),
                        token_hint="lv1_seo…",
                    ),
                    DailyStat(
                        user_id=self.user_id,
                        day=utcnow().date(),
                        screen_minutes=120,
                        focus_minutes=25,
                    ),
                    BrowserUsage(
                        user_id=self.user_id,
                        day=utcnow().date(),
                        domain="example.com",
                        label="Example",
                        minutes=45,
                        opens=2,
                    ),
                    FocusSession(
                        user_id=self.user_id,
                        minutes=25,
                        started_at=datetime.utcnow() - timedelta(hours=1),
                    ),
                    AuthSession(
                        token=None,
                        token_hash=hash_token(self.session),
                        user_id=self.user_id,
                        expires_at=datetime.utcnow() + timedelta(days=1),
                    ),
                ]
            )
            db.commit()
        self.client.cookies.set("liveit_session", self.session)

    def tearDown(self) -> None:
        self.cm.__exit__(None, None, None)

    def test_robots_points_at_the_sitemap(self) -> None:
        response = self.client.get("/robots.txt")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["content-type"].startswith("text/plain"))
        self.assertIn("Sitemap:", response.text)
        self.assertIn("Disallow: /app/", response.text)
        self.assertIn("Disallow: /api/", response.text)

    def test_sitemap_lists_public_pages_only(self) -> None:
        response = self.client.get("/sitemap.xml")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["content-type"].startswith("application/xml"))
        self.assertIn("<urlset", response.text)
        self.assertIn("/privacy", response.text)
        self.assertIn("/terms", response.text)
        self.assertNotIn("/app", response.text)

    def test_landing_is_prerendered_with_structured_data(self) -> None:
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["content-type"].startswith("text/html"))
        self.assertIn("application/ld+json", response.text)
        self.assertIn("SoftwareApplication", response.text)
        self.assertIn("<noscript>", response.text)
        self.assertIn("Know where your attention goes.", response.text)
        self.assertIn('rel="canonical"', response.text)

    def test_legal_page_has_its_own_metadata(self) -> None:
        response = self.client.get("/privacy")
        self.assertEqual(response.status_code, 200)
        self.assertIn("<title>Privacy Policy — Liveit</title>", response.text)
        self.assertIn("What Liveit records", response.text)
        self.assertNotIn("SoftwareApplication", response.text)

    def test_app_and_api_are_not_indexable(self) -> None:
        for path in ("/app", "/api/health"):
            response = self.client.get(path)
            self.assertEqual(
                response.headers.get("x-robots-tag"),
                "noindex, nofollow, noarchive",
                path,
            )

    def test_hosted_hosts_advertise_liveit_site_as_canonical(self) -> None:
        """Both hosted names must point crawlers and unfurlers at one home."""
        from unittest import mock

        real_getenv = os.getenv

        def no_base_env(name, default=None):
            if name in {"PUBLIC_BASE_URL", "SITE_URL", "FRONTEND_URL"}:
                return ""
            return real_getenv(name, default)

        with mock.patch("app.seo.os.getenv", side_effect=no_base_env):
            for host in ("https://liveit.site", "https://liveit.fastapicloud.dev"):
                with TestClient(app, base_url=host) as client:
                    robots = client.get("/robots.txt").text
                    self.assertIn(
                        "Sitemap: https://liveit.site/sitemap.xml", robots, host
                    )
                    sitemap = client.get("/sitemap.xml").text
                    self.assertIn("<loc>https://liveit.site/</loc>", sitemap, host)
                    landing = client.get("/").text
                    self.assertIn(
                        '<link rel="canonical" href="https://liveit.site/"',
                        landing,
                        host,
                    )
                    self.assertIn(
                        '<meta property="og:url" content="https://liveit.site/"',
                        landing,
                        host,
                    )
                    self.assertIn(
                        "https://liveit.site/tour-browser.png", landing, host
                    )

    def test_spoofed_host_never_becomes_canonical_in_prod(self) -> None:
        # A foreign Host header (forgotten CNAME, attacker A record) must not
        # be echoed into canonical/OG/sitemap once the site runs in prod; it
        # falls back to the canonical origin. Dev still trusts the request so
        # local tooling and this suite's other tests are unaffected.
        import app.seo as seo
        from unittest import mock

        real_getenv = os.getenv

        def no_base_env(name, default=None):
            if name in {"PUBLIC_BASE_URL", "SITE_URL", "FRONTEND_URL"}:
                return ""
            return real_getenv(name, default)

        class _Foreign:
            base_url = "https://attacker.test/"

        class _Hosted:
            base_url = "https://liveit.fastapicloud.dev/"

        with mock.patch("app.seo.os.getenv", side_effect=no_base_env):
            for flag in (True, False):
                with mock.patch.object(
                    type(seo.settings),
                    "is_prod",
                    new_callable=mock.PropertyMock,
                    return_value=flag,
                ):
                    # A hosted origin always canonicalises regardless of env.
                    self.assertEqual(seo.base_url(_Hosted()), "https://liveit.site")
                    # The foreign host is vouched for only outside production.
                    self.assertEqual(
                        seo.base_url(_Foreign()),
                        "https://liveit.site" if flag else "https://attacker.test",
                    )

    def test_www_redirects_to_canonical_apex(self) -> None:
        with TestClient(app, base_url="https://www.liveit.site") as client:
            response = client.get("/privacy?ref=1", follow_redirects=False)
        self.assertEqual(response.status_code, 301)
        self.assertEqual(
            response.headers["location"], "https://liveit.site/privacy?ref=1"
        )

    def test_security_txt_is_public(self) -> None:
        response = self.client.get("/.well-known/security.txt")
        self.assertEqual(response.status_code, 200)
        self.assertIn("Contact: mailto:crzyfprojects@gmail.com", response.text)
        self.assertIn("/contact", response.text)

    def test_metrics_require_a_session_and_are_aggregate_only(self) -> None:
        anonymous = TestClient(app).get("/api/metrics/summary?days=30")
        self.assertEqual(anonymous.status_code, 401, anonymous.text)

        response = self.client.get("/api/metrics/summary?days=30")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        totals = payload["totals"]
        self.assertGreaterEqual(totals["users"], 1)
        self.assertGreaterEqual(totals["active_users"], 1)
        self.assertGreaterEqual(totals["browser_minutes"], 45)
        self.assertGreaterEqual(totals["focus_minutes"], 25)
        self.assertGreaterEqual(totals["screen_minutes"], 120)
        self.assertGreaterEqual(totals["paired_devices"], 1)
        self.assertEqual(len(payload["daily"]), 30)
        self.assertEqual(payload["daily"][-1]["date"], utcnow().date().isoformat())

        # Nothing personal may cross this boundary.
        body = response.text
        self.assertNotIn("@example.com", body)
        self.assertNotIn(self.public_id, body)
        self.assertNotIn("example.com", body)
        self.assertIn("Aggregate counts only", payload["privacy"])

    def test_metrics_are_platform_wide_and_shared_safely(self) -> None:
        # A second account's rows must count toward the platform totals, and
        # the cached snapshot must be identical for every signed-in caller.
        other_session = f"seo-other-{self.suffix}"
        with SessionLocal() as db:
            other = User(
                google_sub=f"seo-other-{self.suffix}",
                email=f"seo-other-{self.suffix}@example.com",
                name="Other",
                last_login=datetime.utcnow(),
            )
            db.add(other)
            db.commit()
            db.refresh(other)
            db.add_all(
                [
                    DailyStat(
                        user_id=other.id,
                        day=utcnow().date(),
                        screen_minutes=500,
                        focus_minutes=0,
                    ),
                    AuthSession(
                        token=None,
                        token_hash=hash_token(other_session),
                        user_id=other.id,
                        expires_at=datetime.utcnow() + timedelta(days=1),
                    ),
                ]
            )
            db.commit()
        other_client = TestClient(app)
        other_client.cookies.set("liveit_session", other_session)

        mine = self.client.get("/api/metrics/summary?days=17").json()["totals"]
        theirs = other_client.get("/api/metrics/summary?days=17").json()["totals"]
        self.assertGreaterEqual(mine["screen_minutes"], 120 + 500)
        self.assertEqual(mine["screen_minutes"], theirs["screen_minutes"])
        self.assertGreaterEqual(mine["users"], 2)

    def test_metrics_validate_the_window(self) -> None:
        self.assertEqual(
            self.client.get("/api/metrics/summary?days=0").status_code, 422
        )
        self.assertEqual(
            self.client.get("/api/metrics/summary?days=400").status_code, 422
        )


if __name__ == "__main__":
    unittest.main()
