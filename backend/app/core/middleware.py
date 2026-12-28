"""Production infrastructure middleware adapted for Liveit's local stack."""

from __future__ import annotations

import hashlib
import ipaddress
import json
import re
import time
import uuid
from collections import deque
from typing import Any

from ..rounding import round_half_up
from fastapi import FastAPI
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.types import Message, Receive, Scope, Send

from .logging import (
    bind_request_id,
    get_logger,
    reset_request_id,
)
from .settings import settings

logger = get_logger("http")

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
# Readiness performs a database query, so it keeps a rate-limit budget: an
# unauthenticated caller must not be able to exhaust the pool with /api/ready.
# Liveness (/api/health) is cheap and stays exempt for orchestrator probes.
_RATE_EXCLUDED = frozenset(
    {
        "/api/health",
        "/docs",
        "/redoc",
        "/openapi.json",
        "/favicon.ico",
    }
)
_RATE_QUIET = frozenset({"/api/health", "/api/ready", "/ready"})
_SENSITIVE_PREFIXES = (
    "/api/ingest",
    "/api/auth",
    "/api/devices",
    "/api/feedback",
    "/api/export",
    "/api/profile/token",
)


def _raw_header(scope: Scope, name: str) -> str:
    target = name.lower().encode("latin-1")
    for key, value in scope.get("headers") or ():
        if key.lower() == target:
            return value.decode("latin-1")
    return ""


def _request_id(scope: Scope) -> str:
    incoming = _raw_header(scope, "x-request-id")
    if incoming and _REQUEST_ID_RE.fullmatch(incoming):
        return incoming
    return uuid.uuid4().hex


def _log_path(scope: Scope) -> str:
    """Path safe for log lines: no control characters, bounded length."""
    raw = str(scope.get("path") or "/")
    clean = "".join(ch if 32 <= ord(ch) < 127 else "?" for ch in raw)[:300]
    return clean or "/"


def _valid_ip(value: str) -> str | None:
    """Normalise one address, or return None for anything that is not an IP."""
    try:
        return str(ipaddress.ip_address(value.strip()))
    except ValueError:
        return None


def _client_ips(scope: Scope) -> list[str]:
    """Resolve the caller without trusting client-controlled proxy headers.

    When ``TRUST_CF_HEADERS`` is enabled (deployed exclusively behind
    Cloudflare), ``CF-Connecting-IP`` identifies the real client without
    collapsing users onto Cloudflare's shared edge proxy IPs.

    Otherwise, when ``TRUST_PROXY_HEADERS`` is enabled, only the rightmost
    ``X-Forwarded-For`` hop (appended by our proxy) is trusted — never the
    client-controlled left edge, and never a spoofable ``CF-Connecting-IP``.
    """
    addresses: list[str] = []
    if getattr(settings, "TRUST_CF_HEADERS", False):
        cloudflare = _valid_ip(_raw_header(scope, "cf-connecting-ip"))
        if cloudflare:
            return [cloudflare]
    if settings.TRUST_PROXY_HEADERS:
        forwarded = _raw_header(scope, "x-forwarded-for")
        if forwarded:
            for candidate in reversed(forwarded.split(",")):
                address = _valid_ip(candidate)
                if address:
                    addresses.append(address)
                    break
    if not addresses:
        client = scope.get("client")
        addresses.append(str(client[0]) if client else "unknown")
    return addresses


def _device_token_key(scope: Scope) -> str | None:
    token = _raw_header(scope, "x-liveit-token").strip()
    if not token:
        authorization = _raw_header(scope, "authorization").strip()
        if authorization.lower().startswith("bearer "):
            token = authorization[7:].strip()
    if not token:
        return None
    digest = hashlib.sha256(token.encode("utf-8")).hexdigest()[:24]
    return f"token:{digest}"


def _send_header(message: Message, name: str, value: str) -> None:
    headers = list(message.get("headers") or [])
    key = name.lower().encode("latin-1")
    if not any(header_key.lower() == key for header_key, _ in headers):
        headers.append((key, value.encode("latin-1")))
        message["headers"] = headers


def _json_response(
    status: int,
    *,
    code: str,
    message: str,
    request_id: str,
    extra_headers: dict[str, str] | None = None,
) -> Message:
    body = json.dumps(
        {
            "detail": message,
            "error": {
                "code": code,
                "message": message,
                "request_id": request_id,
            },
        }
    ).encode("utf-8")
    headers = [
        (b"content-type", b"application/json"),
        (b"content-length", str(len(body)).encode("latin-1")),
        (b"x-request-id", request_id.encode("latin-1")),
    ]
    for name, value in (extra_headers or {}).items():
        headers.append((name.lower().encode("latin-1"), value.encode("latin-1")))
    return {
        "type": "http.response.start",
        "status": status,
        "headers": headers,
    } | {"body": body}


# The largest legitimate write is an Android/browser ingest day: roughly
# 2,000 sessions plus 600 apps, well under 1 MB. Rejecting oversized bodies
# before FastAPI reads and parses them keeps one request from buffering an
# arbitrary payload in the single worker. Chunked bodies without a length are
# still bounded by the upstream proxy; this covers the common case.
MAX_REQUEST_BYTES = 2_000_000


class _PayloadTooLarge(Exception):
    """Raised when a streamed request body exceeds MAX_REQUEST_BYTES."""


class RequestContextMiddleware:
    """Request id, timing, one access line, and a safe 500 envelope."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = _request_id(scope)
        declared = _raw_header(scope, "content-length").strip()
        if declared:
            try:
                too_large = int(declared) > MAX_REQUEST_BYTES
            except ValueError:
                too_large = True
            if too_large:
                logger.warning(
                    "request body too large path=%s declared=%s",
                    _log_path(scope),
                    declared[:20],
                )
                response = _json_response(
                    413,
                    code="payload_too_large",
                    message="The request body is too large.",
                    request_id=request_id,
                )
                await send(
                    {
                        "type": "http.response.start",
                        "status": 413,
                        "headers": response["headers"],
                    }
                )
                await send({"type": "http.response.body", "body": response["body"]})
                return
        elif "chunked" in _raw_header(scope, "transfer-encoding").lower():
            # A chunked body declares no size, so the check above cannot
            # bound it and request.json() would buffer the whole stream.
            # Every first-party client sets Content-Length; require one
            # instead of trusting an upstream proxy that may not exist
            # (the Docker image can be exposed directly).
            logger.warning(
                "chunked request body rejected path=%s", _log_path(scope)
            )
            response = _json_response(
                411,
                code="length_required",
                message="A Content-Length header is required.",
                request_id=request_id,
            )
            await send(
                {
                    "type": "http.response.start",
                    "status": 411,
                    "headers": response["headers"],
                }
            )
            await send({"type": "http.response.body", "body": response["body"]})
            return
        token = bind_request_id(request_id)
        started = time.perf_counter()
        status = {"code": 0, "started": started, "sent": False}
        too_large_stream = False

        async def send_with_headers(message: Message) -> None:
            if too_large_stream:
                # Suppress any 400/500 emitted by an inner body parser that
                # caught _PayloadTooLarge; we emit the canonical 413 below.
                return
            if message["type"] == "http.response.start":
                status["sent"] = True
                status["code"] = int(message.get("status") or 0)
                _send_header(message, "X-Request-ID", request_id)
                elapsed = (time.perf_counter() - started) * 1000
                _send_header(message, "X-Process-Time-Ms", f"{elapsed:.1f}")
            await send(message)

        received_bytes = 0

        async def bounded_receive() -> Message:
            nonlocal received_bytes, too_large_stream
            message = await receive()
            if message.get("type") == "http.request":
                body = message.get("body") or b""
                received_bytes += len(body)
                if received_bytes > MAX_REQUEST_BYTES:
                    too_large_stream = True
                    raise _PayloadTooLarge()
            return message

        async def send_too_large() -> None:
            logger.warning(
                "request body too large (streamed) path=%s received=%s",
                _log_path(scope),
                received_bytes,
            )
            if status["sent"]:
                return
            response = _json_response(
                413,
                code="payload_too_large",
                message="The request body is too large.",
                request_id=request_id,
            )
            elapsed = (time.perf_counter() - started) * 1000
            start_msg: Message = {
                "type": "http.response.start",
                "status": 413,
                "headers": response["headers"],
            }
            _send_header(start_msg, "X-Process-Time-Ms", f"{elapsed:.1f}")
            status["sent"] = True
            status["code"] = 413
            await send(start_msg)
            await send({"type": "http.response.body", "body": response["body"]})

        try:
            await self.app(scope, bounded_receive, send_with_headers)
        except _PayloadTooLarge:
            await send_too_large()
        except Exception as exc:  # noqa: BLE001 -- last-resort 500 envelope
            if too_large_stream:
                await send_too_large()
            else:
                elapsed = (time.perf_counter() - started) * 1000
                logger.exception(
                    "unhandled error method=%s path=%s in %.1fms: %s",
                    scope.get("method"),
                    _log_path(scope),
                    elapsed,
                    exc,
                )
                if status["sent"]:
                    raise
                response = _json_response(
                    500,
                    code="internal_error",
                    message="Internal server error",
                    request_id=request_id,
                )
                await send(
                    {
                        "type": "http.response.start",
                        "status": 500,
                        "headers": response["headers"],
                    }
                )
                await send(
                    {"type": "http.response.body", "body": response["body"]}
                )
                status["code"] = 500
        else:
            if too_large_stream and not status["sent"]:
                await send_too_large()
        finally:
            duration_ms = (time.perf_counter() - started) * 1000
            path = _log_path(scope)
            quiet = path in _RATE_QUIET
            level = (
                30
                if status["code"] >= 500 or duration_ms >= settings.LOG_SLOW_MS
                else (10 if quiet else 20)
            )
            logger.log(
                level,
                "%s %s -> %s in %.1fms",
                scope.get("method", "-"),
                path,
                status["code"] or "-",
                duration_ms,
                extra={
                    "event": "http.request",
                    "method": scope.get("method"),
                    "path": path,
                    "status": status["code"] or None,
                    "duration_ms": round_half_up(duration_ms, 1),
                    "slow": duration_ms >= settings.LOG_SLOW_MS,
                },
            )
            reset_request_id(token)


class SecurityHeadersMiddleware:
    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                _send_header(message, "X-Content-Type-Options", "nosniff")
                _send_header(message, "X-Frame-Options", "DENY")
                _send_header(message, "Referrer-Policy", "no-referrer")
                # API bodies carry per-user data and, on device creation, a
                # raw token. Keep them out of browser and proxy caches.
                if str(scope.get("path") or "").startswith("/api/"):
                    _send_header(message, "Cache-Control", "no-store")
                _send_header(
                    message,
                    "Permissions-Policy",
                    "camera=(), microphone=(), geolocation=(), "
                    "payment=(), usb=(), interest-cohort=()",
                )
                _send_header(
                    message,
                    "Content-Security-Policy",
                    "default-src 'self' blob:; "
                    "script-src 'self'; "
                    "style-src 'self' 'unsafe-inline'; "
                    "font-src 'self' data:; "
                    "img-src 'self' data: blob: https://*.googleusercontent.com; "
                    "connect-src 'self'; "
                    "object-src 'none'; "
                    "base-uri 'self'; "
                    "form-action 'self'; "
                    "frame-ancestors 'none'; "
                    "frame-src 'none'",
                )
                _send_header(
                    message, "X-Permitted-Cross-Domain-Policies", "none"
                )
                _send_header(
                    message, "Cross-Origin-Opener-Policy", "same-origin"
                )
                _send_header(
                    message, "Cross-Origin-Resource-Policy", "same-origin"
                )
                if settings.HSTS_ENABLED:
                    _send_header(
                        message,
                        "Strict-Transport-Security",
                        "max-age=31536000; includeSubDomains",
                    )
            await send(message)

        await self.app(scope, receive, send_with_headers)


class _SlidingWindow:
    _MAX_BUCKETS = 10_000

    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window = window_seconds
        self._buckets: dict[str, deque[float]] = {}
        self._last_cleanup = time.monotonic()

    def _cleanup(self, now: float, cutoff: float, *, force: bool = False) -> None:
        if not force and now - self._last_cleanup <= 60:
            return
        self._last_cleanup = now
        expired = [
            name
            for name, value in self._buckets.items()
            if not value or value[-1] <= cutoff
        ]
        for name in expired:
            self._buckets.pop(name, None)
        while len(self._buckets) >= self._MAX_BUCKETS:
            oldest_key = min(
                self._buckets,
                key=lambda name: self._buckets[name][-1]
                if self._buckets[name]
                else 0.0,
            )
            self._buckets.pop(oldest_key, None)

    def hit(self, key: str) -> tuple[bool, int, int]:
        return self.hit_all([key])

    def hit_all(self, keys: list[str]) -> tuple[bool, int, int]:
        """Atomically check all keys before recording a hit.

        Checking every key up front ensures a rate-limited IP cannot grow
        ``_buckets`` unboundedly by sending random bearer tokens on rejected
        429s, and an over-limit token cannot drain a shared NAT IP's budget.
        """
        now = time.monotonic()
        cutoff = now - self.window
        allowed = True
        reset = self.window
        for key in keys:
            bucket = self._buckets.get(key)
            if bucket is None:
                continue
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if not bucket:
                self._buckets.pop(key, None)
                continue
            if len(bucket) >= self.limit:
                allowed = False
                bucket_reset = int(self.window - (now - bucket[0]))
                reset = min(reset, max(1, bucket_reset))

        if not allowed:
            self._cleanup(now, cutoff)
            return False, 0, max(1, reset)

        self._cleanup(
            now, cutoff, force=len(self._buckets) + len(keys) > self._MAX_BUCKETS
        )
        remaining = self.limit
        for key in keys:
            bucket = self._buckets.setdefault(key, deque())
            bucket.append(now)
            remaining = min(remaining, max(0, self.limit - len(bucket)))
            bucket_reset = int(self.window - (now - bucket[0]))
            reset = min(reset, max(1, bucket_reset))
        return True, remaining, max(1, reset)


class RateLimitMiddleware:
    def __init__(self, app: Any) -> None:
        self.app = app
        self.limiter = _SlidingWindow(
            settings.RATE_LIMIT_PER_MINUTE,
            settings.RATE_LIMIT_WINDOW_SECONDS,
        )
        self.sensitive_limiter = _SlidingWindow(
            settings.RATE_LIMIT_SENSITIVE_PER_MINUTE,
            settings.RATE_LIMIT_WINDOW_SECONDS,
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not settings.RATE_LIMIT_ENABLED:
            await self.app(scope, receive, send)
            return

        path = str(scope.get("path") or "/")
        if path in _RATE_EXCLUDED or path.startswith("/assets/"):
            await self.app(scope, receive, send)
            return

        sensitive = path.startswith(_SENSITIVE_PREFIXES)
        limiter = self.sensitive_limiter if sensitive else self.limiter
        limit = (
            settings.RATE_LIMIT_SENSITIVE_PER_MINUTE
            if sensitive
            else settings.RATE_LIMIT_PER_MINUTE
        )
        kind = "sensitive" if sensitive else "global"
        keys = [f"{kind}:{address}" for address in _client_ips(scope)]
        credential = _device_token_key(scope) if sensitive else None
        if credential:
            # A single token gets its own bucket too, so one abusive device
            # cannot spend the whole IP's budget or hide behind NAT.
            keys.append(f"sensitive:{credential}")

        allowed, remaining, reset = limiter.hit_all(keys)
        if not allowed:
            key = ",".join(keys)
            # Never log a raw IP: a short one-way reference is enough to
            # correlate repeated 429s without storing the address.
            client_ref = hashlib.sha256(key.encode("utf-8")).hexdigest()[:12]
            request_id = _request_id(scope)
            logger.warning(
                "rate limit exceeded client_ref=%s path=%s",
                client_ref,
                _log_path(scope),
                extra={
                    "event": "http.rate_limited",
                    "client_ref": client_ref,
                    "path": _log_path(scope),
                },
            )
            response = _json_response(
                429,
                code="rate_limited",
                message="Too many requests. Slow down and try again.",
                request_id=request_id,
                extra_headers={
                    "Retry-After": str(reset),
                    "X-RateLimit-Limit": str(limit),
                    "X-RateLimit-Remaining": "0",
                    "X-RateLimit-Reset": str(reset),
                },
            )
            await send(
                {
                    "type": "http.response.start",
                    "status": 429,
                    "headers": response["headers"],
                }
            )
            await send({"type": "http.response.body", "body": response["body"]})
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                _send_header(message, "X-RateLimit-Limit", str(limit))
                _send_header(message, "X-RateLimit-Remaining", str(remaining))
                _send_header(message, "X-RateLimit-Reset", str(reset))
            await send(message)

        await self.app(scope, receive, send_with_headers)


class HeadToGetMiddleware:
    """Serve HEAD through the GET handlers, with the body dropped.

    FastAPI only registers the methods a route declares, so every GET
    route would answer HEAD with 405 — but RFC 9110 §9.3.2 requires
    general-purpose servers to support HEAD, which uptime monitors,
    crawlers and link unfurlers rely on. Rewriting the method before the
    route is matched lets the real handler emit the exact status and
    headers a GET would return; only the body chunks are removed on the
    way out, so Content-Length still describes the body a GET would send.
    """

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("method") != "HEAD":
            await self.app(scope, receive, send)
            return

        get_scope = dict(scope, method="GET")

        async def send_without_body(message: Message) -> None:
            if message["type"] == "http.response.body":
                if message.get("more_body", False):
                    return
                message = {**message, "body": b"", "more_body": False}
            await send(message)

        await self.app(get_scope, receive, send_without_body)


def configure_middleware(app: FastAPI) -> None:
    """Wire core middleware. CORS is added last by the app factory."""
    # GZip runs inside HeadToGet so HEAD sees the exact headers GET would
    # emit (including Content-Encoding) while HeadToGet strips every body
    # byte — including any gzip header/trailer from streamed responses.
    app.add_middleware(GZipMiddleware, minimum_size=settings.GZIP_MIN_BYTES)
    app.add_middleware(HeadToGetMiddleware)
    if settings.TRUSTED_HOSTS:
        app.add_middleware(
            TrustedHostMiddleware,
            allowed_hosts=list(settings.TRUSTED_HOSTS),
        )
    if settings.RATE_LIMIT_ENABLED:
        app.add_middleware(RateLimitMiddleware)
    app.add_middleware(RequestContextMiddleware)
    if settings.SECURITY_HEADERS:
        app.add_middleware(SecurityHeadersMiddleware)
