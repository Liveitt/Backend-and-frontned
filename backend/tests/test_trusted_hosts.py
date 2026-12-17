"""Production TrustedHost defaults derive from configured public origins."""

import os
import unittest
from unittest.mock import patch

from app.core.settings import _trusted_hosts


class TrustedHostsDefaultTest(unittest.TestCase):
    def test_explicit_env_wins(self) -> None:
        with patch.dict(
            os.environ,
            {"TRUSTED_HOSTS": "example.com, api.example.com"},
            clear=False,
        ):
            self.assertEqual(
                _trusted_hosts(
                    "https://example.com", "prod", ("https://example.com",)
                ),
                ("example.com", "api.example.com"),
            )

    def test_explicit_empty_env_disables_in_production(self) -> None:
        with patch.dict(
            os.environ,
            {"TRUSTED_HOSTS": "", "FRONTEND_URL": "https://liveit.site"},
            clear=False,
        ):
            self.assertEqual(
                _trusted_hosts(
                    "https://liveit.site", "prod", ("https://liveit.site",)
                ),
                (),
            )

    def test_prod_without_public_origin_stays_disabled(self) -> None:
        env = {
            key: value
            for key, value in os.environ.items()
            if key not in {"TRUSTED_HOSTS", "FRONTEND_URL", "PUBLIC_BASE_URL"}
        }
        with patch.dict(os.environ, env, clear=True):
            self.assertEqual(
                _trusted_hosts("http://localhost:8180", "prod", ()), ()
            )

    def test_dev_stays_disabled(self) -> None:
        with patch.dict(os.environ, {"TRUSTED_HOSTS": ""}, clear=False):
            self.assertEqual(
                _trusted_hosts(
                    "http://localhost:8180", "dev", ("http://localhost:8180",)
                ),
                (),
            )

    def test_prod_derives_apex_www_and_legacy_alias(self) -> None:
        env = {
            key: value
            for key, value in os.environ.items()
            if key not in {"TRUSTED_HOSTS"}
        }
        env["FRONTEND_URL"] = "https://liveit.site"
        env["PUBLIC_BASE_URL"] = "https://liveit.site"
        with patch.dict(os.environ, env, clear=True):
            hosts = _trusted_hosts(
                "https://liveit.site", "prod", ("https://liveit.site",)
            )
        self.assertIn("liveit.site", hosts)
        self.assertIn("www.liveit.site", hosts)
        self.assertIn("liveit.fastapicloud.dev", hosts)
        self.assertIn("*.fastapicloud.dev", hosts)
        # Container/platform health probes use loopback, while arbitrary
        # attacker-supplied Host headers remain rejected.
        self.assertIn("localhost", hosts)
        self.assertIn("127.0.0.1", hosts)
        self.assertIn("[::1]", hosts)
        self.assertNotIn("evil.example", hosts)


if __name__ == "__main__":
    unittest.main()
