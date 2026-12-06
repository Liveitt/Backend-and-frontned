"""Liveness and readiness payloads for the local Liveit stack."""

from __future__ import annotations

import time
from datetime import datetime, timezone

from sqlalchemy import text
from sqlalchemy.orm import Session

from ..build_info import BUILD_SHA
from .settings import settings

_started_at = time.monotonic()
_booted_at = datetime.now(timezone.utc)


def health_payload() -> dict:
    return {
        "status": "ok",
        "app": "liveit",
        "version": settings.APP_VERSION,
        "env": settings.ENV,
        "build": BUILD_SHA or None,
        "uptime_seconds": int(time.monotonic() - _started_at),
        "started_at": _booted_at.isoformat(),
    }


def readiness_payload(db: Session) -> tuple[bool, dict]:
    checks: dict[str, str] = {}
    ok = True
    try:
        db.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception as exc:  # noqa: BLE001 -- readiness reports, never raises
        # The exception class can reveal infrastructure details, so the
        # public readiness payload stays generic in production.
        checks["database"] = (
            "error" if settings.is_prod else f"error: {type(exc).__name__}"
        )
        ok = False
    return ok, {
        "status": "ok" if ok else "degraded",
        "app": "liveit",
        "version": settings.APP_VERSION,
        "env": settings.ENV,
        "build": BUILD_SHA or None,
        "uptime_seconds": int(time.monotonic() - _started_at),
        "checks": checks,
    }
