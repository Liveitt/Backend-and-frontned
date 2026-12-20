"""HEAD must behave like GET minus the body.

RFC 9110 §9.3.2 requires general-purpose servers to support HEAD on any
GET resource — uptime monitors, crawlers and link unfurlers rely on it.
FastAPI registers only the declared methods, so without the app's
HeadToGetMiddleware every GET route answered HEAD with 405.

Run from `backend/`:

    .venv/bin/python -m unittest tests.test_head_requests
"""

import asyncio
import os
import tempfile
import unittest

_TMP = tempfile.mkdtemp(prefix="liveit-head-")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_TMP}/head.db")
os.environ.setdefault("AUDIT_LOG_ENABLED", "false")

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

_HTML = {"Accept": "text/html,application/xhtml+xml"}


class HeadRequestTest(unittest.TestCase):
    """HEAD returns the GET status and headers with no body."""

    def setUp(self) -> None:
        self.client = TestClient(app)

    def test_head_health_matches_get(self) -> None:
        get = self.client.get("/api/health")
        head = self.client.head("/api/health")
        self.assertEqual(get.status_code, 200)
        self.assertEqual(head.status_code, 200, head.text)
        self.assertEqual(head.headers.get("content-type"), get.headers.get("content-type"))
        # The body must be absent; Content-Length (when the response is not
        # gzipped) still describes the body a GET would return.
        self.assertEqual(head.content, b"")
        if "content-length" in get.headers:
            self.assertEqual(head.headers.get("content-length"), get.headers.get("content-length"))

    def test_head_public_page_is_not_405(self) -> None:
        head = self.client.head("/", headers=_HTML)
        self.assertEqual(head.status_code, 200, head.text)
        self.assertEqual(head.content, b"")

    def test_head_spa_deep_link_serves_the_shell(self) -> None:
        head = self.client.head("/app/browser", headers=_HTML)
        self.assertEqual(head.status_code, 200, head.text)
        self.assertEqual(head.content, b"")

    def test_head_unknown_api_matches_get(self) -> None:
        # The session gate answers unknown /api paths before routing does;
        # HEAD must still mirror GET's status instead of failing with 405.
        get = self.client.get("/api/definitely-not-a-route")
        head = self.client.head("/api/definitely-not-a-route")
        self.assertEqual(head.status_code, get.status_code)
        self.assertEqual(head.status_code, 401)
        self.assertEqual(head.content, b"")
        self.assertIn("json", head.headers.get("content-type", ""))

    def test_get_routes_are_unchanged(self) -> None:
        for path in ("/api/health", "/robots.txt", "/sitemap.xml"):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 200, path)
            self.assertTrue(response.content, path)

    def test_head_with_gzip_emits_zero_raw_body_bytes(self) -> None:
        """GZip must not emit gzip framing bytes on a HEAD response."""

        async def raw_head(path: str) -> tuple[int, int]:
            messages: list[dict] = []

            async def receive() -> dict:
                return {"type": "http.request", "body": b"", "more_body": False}

            async def send(message: dict) -> None:
                messages.append(message)

            scope = {
                "type": "http",
                "asgi": {"version": "3.0"},
                "http_version": "1.1",
                "method": "HEAD",
                "scheme": "http",
                "path": path,
                "raw_path": path.encode("ascii"),
                "query_string": b"",
                "root_path": "",
                "headers": [
                    (b"host", b"localhost:8180"),
                    (b"accept-encoding", b"gzip"),
                ],
                "client": ("127.0.0.1", 12345),
                "server": ("localhost", 8180),
            }
            await app(scope, receive, send)
            start = next(m for m in messages if m["type"] == "http.response.start")
            total_bytes = sum(
                len(m.get("body", b""))
                for m in messages
                if m["type"] == "http.response.body"
            )
            return int(start["status"]), total_bytes

        for path in ("/api/health", "/", "/robots.txt"):
            with self.subTest(path=path):
                status, raw_bytes = asyncio.run(raw_head(path))
                self.assertEqual(status, 200)
                self.assertEqual(raw_bytes, 0)


if __name__ == "__main__":
    unittest.main()
