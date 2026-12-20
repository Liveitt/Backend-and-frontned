"""OAuth must start and finish on the same hostname.

The app answers on a custom domain and on the platform default. Cookies are
host-scoped, so a callback sent to a different host can never see the state
cookie it issued and the first sign-in always fails. These tests pin the
host-aware redirect and the fallback that avoids that dead end.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_oauth_hosts
"""

import io
import os
import tempfile
import unittest
import urllib.error
from dataclasses import replace
from unittest import mock
from urllib.parse import parse_qs, urlparse

_TMP = tempfile.mkdtemp(prefix="liveit-oauth-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/oauth.db"
os.environ["AUDIT_LOG_ENABLED"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ["FRONTEND_URL"] = "https://liveit.fastapicloud.dev"
os.environ["GOOGLE_CLIENT_ID"] = "test-client"
os.environ["GOOGLE_CLIENT_SECRET"] = "test-secret"
os.environ.pop("OAUTH_REDIRECT_URI", None)

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.routers import auth  # noqa: E402

CANONICAL = "https://liveit.fastapicloud.dev"
CUSTOM = "https://liveit.site"
CALLBACK = "/api/auth/google/callback"
LOGIN = "/api/auth/google/login"


def _query(response) -> dict[str, list[str]]:
    return parse_qs(urlparse(response.headers["location"]).query)


class OAuthHostTest(unittest.TestCase):
    def setUp(self) -> None:
        self._registered = auth._redirect_uri_registered
        self._settings = auth.settings
        # A custom domain is trusted through the same env var that already
        # backs CORS and the CSRF origin check.
        auth.settings = replace(
            auth.settings, CORS_ORIGINS=(CANONICAL, CUSTOM)
        )
        auth._preflight_cache.clear()

    def tearDown(self) -> None:
        auth._redirect_uri_registered = self._registered
        auth.settings = self._settings
        auth._preflight_cache.clear()

    def _login(self, base: str, **kwargs):
        with TestClient(app, base_url=base) as client:
            response = client.get(LOGIN, follow_redirects=False, **kwargs)
        return client, response

    def test_canonical_host_uses_its_own_callback(self) -> None:
        auth._redirect_uri_registered = lambda redirect: True
        _, response = self._login(CANONICAL)

        self.assertEqual(response.status_code, 302)
        query = _query(response)
        self.assertEqual(query["redirect_uri"], [f"{CANONICAL}{CALLBACK}"])
        state = response.cookies.get("liveit_oauth_state")
        self.assertIsNotNone(state)
        self.assertEqual(query["state"], [state])

    def test_unregistered_custom_host_bounces_to_canonical_login(self) -> None:
        """The state cookie must land where Google will send the browser."""
        auth._redirect_uri_registered = lambda redirect: CUSTOM not in redirect
        _, response = self._login(CUSTOM)

        self.assertEqual(response.status_code, 302)
        self.assertEqual(
            response.headers["location"],
            f"{CANONICAL}{LOGIN}?host=canonical",
        )
        # No state cookie on the host that cannot finish the flow.
        self.assertIsNone(response.cookies.get("liveit_oauth_state"))

    def test_registered_custom_host_stays_on_custom_host(self) -> None:
        auth._redirect_uri_registered = lambda redirect: True
        _, response = self._login(CUSTOM)

        self.assertEqual(response.status_code, 302)
        query = _query(response)
        self.assertEqual(query["redirect_uri"], [f"{CUSTOM}{CALLBACK}"])
        self.assertIsNotNone(response.cookies.get("liveit_oauth_state"))

    def test_pinned_redirect_uri_owns_the_cookie(self) -> None:
        """An explicit OAUTH_REDIRECT_URI decides where cookies must live."""
        auth._redirect_uri_registered = lambda redirect: True
        with mock.patch.dict(
            os.environ, {"OAUTH_REDIRECT_URI": f"{CANONICAL}{CALLBACK}"}
        ):
            _, response = self._login(CUSTOM)

        self.assertEqual(response.status_code, 302)
        self.assertEqual(
            response.headers["location"],
            f"{CANONICAL}{LOGIN}?host=canonical",
        )
        self.assertIsNone(response.cookies.get("liveit_oauth_state"))

    def test_callback_on_custom_host_passes_state_check(self) -> None:
        auth._redirect_uri_registered = lambda redirect: True
        with TestClient(app, base_url=CUSTOM) as client:
            login = client.get(LOGIN, follow_redirects=False)
            state = login.cookies["liveit_oauth_state"]
            # Stop at the token exchange: reaching "error" instead of "state"
            # proves the host-scoped cookie was found.
            with mock.patch(
                "app.routers.auth.urllib.request.urlopen",
                side_effect=RuntimeError("offline"),
            ):
                response = client.get(
                    CALLBACK,
                    params={"code": "test-code", "state": state},
                    follow_redirects=False,
                )

        # The state check itself passed; the token exchange failed offline.
        # Failures return the person to the trusted host they were on.
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.headers["location"], f"{CUSTOM}/?auth=error")

    def test_callback_with_foreign_state_is_rejected(self) -> None:
        auth._redirect_uri_registered = lambda redirect: True
        with TestClient(app, base_url=CUSTOM) as client:
            client.get(LOGIN, follow_redirects=False)
            response = client.get(
                CALLBACK,
                params={"code": "test-code", "state": "not-the-state"},
                follow_redirects=False,
            )

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.headers["location"], f"{CUSTOM}/?auth=state")

    def test_failure_on_untrusted_host_returns_to_canonical(self) -> None:
        """A spoofed Host must not turn an auth failure into an open redirect."""
        with TestClient(app, base_url="https://evil.example") as client:
            response = client.get(
                CALLBACK,
                params={"error": "access_denied"},
                follow_redirects=False,
            )

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.headers["location"], f"{CANONICAL}/?auth=error")

    def test_proxy_headers_decide_the_origin(self) -> None:
        auth._redirect_uri_registered = lambda redirect: True
        _, response = self._login(
            CANONICAL,
            headers={
                "x-forwarded-proto": "https",
                "x-forwarded-host": "liveit.site",
            },
        )

        query = _query(response)
        self.assertEqual(query["redirect_uri"], [f"{CUSTOM}{CALLBACK}"])

    def test_malformed_host_falls_back_to_canonical(self) -> None:
        auth._redirect_uri_registered = lambda redirect: True
        _, response = self._login(
            CANONICAL,
            headers={"x-forwarded-host": "evil.example/../oops"},
        )

        query = _query(response)
        self.assertEqual(query["redirect_uri"], [f"{CANONICAL}{CALLBACK}"])

    def test_hosted_deployment_trusts_both_official_hosts(self) -> None:
        """liveit.site stays on liveit.site without extra CORS config."""
        auth._redirect_uri_registered = lambda redirect: True
        auth.settings = replace(auth.settings, CORS_ORIGINS=())
        _, response = self._login(CUSTOM)

        query = _query(response)
        self.assertEqual(query["redirect_uri"], [f"{CUSTOM}{CALLBACK}"])

    def test_self_hosted_deployment_does_not_trust_liveit_site(self) -> None:
        auth._redirect_uri_registered = lambda redirect: True
        with mock.patch.dict(
            os.environ, {"FRONTEND_URL": "https://selfhost.example"}
        ):
            auth.settings = replace(
                auth.settings, CORS_ORIGINS=("https://selfhost.example",)
            )
            _, response = self._login(CUSTOM)

        self.assertEqual(response.status_code, 302)
        self.assertEqual(
            response.headers["location"],
            f"https://selfhost.example{LOGIN}?host=canonical",
        )

    def test_untrusted_host_moves_to_canonical_before_cookies(self) -> None:
        """A hostname outside the trusted list must not own the state cookie."""
        auth._redirect_uri_registered = lambda redirect: True
        _, response = self._login("https://random.example")

        self.assertEqual(response.status_code, 302)
        self.assertEqual(
            response.headers["location"],
            f"{CANONICAL}{LOGIN}?host=canonical",
        )
        self.assertIsNone(response.cookies.get("liveit_oauth_state"))

    def test_host_rewriting_proxy_cannot_loop(self) -> None:
        """After one canonical hop, continue even if Host looks internal."""
        auth._redirect_uri_registered = lambda redirect: True
        with TestClient(app, base_url="http://10.0.0.7:8000") as client:
            response = client.get(
                f"{LOGIN}?host=canonical",
                follow_redirects=False,
            )

        self.assertEqual(response.status_code, 302)
        query = _query(response)
        self.assertEqual(query["redirect_uri"], [f"{CANONICAL}{CALLBACK}"])
        self.assertIsNotNone(response.cookies.get("liveit_oauth_state"))

    def test_preflight_detects_http_400_redirect_mismatch(self) -> None:
        """Google returns HTTP 400 on redirect_uri_mismatch; HTTPError must not fail open."""
        err = urllib.error.HTTPError(
            url="https://accounts.google.com/signin/oauth/error?authError=x",
            code=400,
            msg="Bad Request",
            hdrs=None,
            fp=io.BytesIO(b"Error 400: redirect_uri_mismatch"),
        )
        with mock.patch(
            "app.routers.auth.urllib.request.urlopen", side_effect=err
        ):
            self.assertFalse(
                auth._redirect_uri_registered(f"{CUSTOM}{CALLBACK}")
            )

    def test_empty_frontend_url_falls_back_to_default(self) -> None:
        with mock.patch.dict(os.environ, {"FRONTEND_URL": ""}, clear=False):
            self.assertEqual(auth.frontend_url(), "http://localhost:8180")


if __name__ == "__main__":
    unittest.main()
