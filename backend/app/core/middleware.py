"""Production infrastructure middleware adapted for Liveit's local stack."""

from __future__ import annotations

import hashlib
import json
import re
import time
import uuid
from collections import deque
from typing import Any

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
_RATE_EXCLUDED = frozenset(
    {
        "/api/health",
        "/api/ready",
        "/ready",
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


def _client_ip(scope: Scope) -> str:
    if settings.TRUST_PROXY_HEADERS:
        forwarded = _raw_header(scope, "x-forwarded-for")
        if forwarded:
            return forwarded.split(",", 1)[0].strip()
    client = scope.get("client")
    return str(client[0]) if client else "unknown"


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


class RequestContextMiddleware:
    """Request id, timing, one access line, and a safe 500 envelope."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = _request_id(scope)
        token = bind_request_id(request_id)
        started = time.perf_counter()
        status = {"code": 0, "started": started, "sent": False}

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                status["sent"] = True
                status["code"] = int(message.get("status") or 0)
                _send_header(message, "X-Request-ID", request_id)
                elapsed = (time.perf_counter() - started) * 1000
                _send_header(message, "X-Process-Time-Ms", f"{elapsed:.1f}")
            await send(message)

        try:
            await self.app(scope, receive, send_with_headers)
        except Exception as exc:  # noqa: BLE001 -- last-resort 500 envelope
            elapsed = (time.perf_counter() - started) * 1000
            logger.exception(
                "unhandled error method=%s path=%s in %.1fms: %s",
                scope.get("method"),
                scope.get("path"),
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
            await send({"type": "http.response.body", "body": response["body"]})
            status["code"] = 500
        finally:
            duration_ms = (time.perf_counter() - started) * 1000
            path = str(scope.get("path") or "/")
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
                    "duration_ms": round(duration_ms, 1),
                    "client": _client_ip(scope),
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
                    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
                    "font-src 'self' https://fonts.gstatic.com data:; "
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
    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window = window_seconds
        self._buckets: dict[str, deque[float]] = {}
        self._last_cleanup = time.monotonic()

    def hit(self, key: str) -> tuple[bool, int, int]:
        now = time.monotonic()
        bucket = self._buckets.setdefault(key, deque())
        cutoff = now - self.window
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        allowed = len(bucket) < self.limit
        if allowed:
            bucket.append(now)
        remaining = max(0, self.limit - len(bucket))
        reset = int(self.window - (now - bucket[0])) if bucket else self.window
        if now - self._last_cleanup > 60:
            self._last_cleanup = now
            empty = [name for name, value in self._buckets.items() if not value]
            for name in empty:
                self._buckets.pop(name, None)
        return allowed, remaining, max(1, reset)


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
        keys = [f"{'sensitive' if sensitive else 'global'}:{_client_ip(scope)}"]
        credential = _device_token_key(scope) if sensitive else None
        if credential:
            # A single token gets its own bucket too, so one abusive device
            # cannot spend the whole IP's budget or hide behind NAT.
            keys.append(f"sensitive:{credential}")

        allowed = True
        remaining = limit
        reset = settings.RATE_LIMIT_WINDOW_SECONDS
        for key in keys:
            bucket_allowed, bucket_remaining, bucket_reset = limiter.hit(key)
            allowed = allowed and bucket_allowed
            remaining = min(remaining, bucket_remaining)
            reset = min(reset, bucket_reset)
        if not allowed:
            key = ",".join(keys)
            request_id = _raw_header(scope, "x-request-id") or uuid.uuid4().hex
            logger.warning(
                "rate limit exceeded client=%s path=%s",
                key,
                path,
                extra={
                    "event": "http.rate_limited",
                    "client": key,
                    "path": path,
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


def configure_middleware(app: FastAPI) -> None:
    """Wire core middleware. CORS is added last by the app factory."""
    app.add_middleware(GZipMiddleware, minimum_size=settings.GZIP_MIN_BYTES)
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
