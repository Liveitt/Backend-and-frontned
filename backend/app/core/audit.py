"""Append-only security/audit events for the single Liveit workspace."""

from __future__ import annotations

import hashlib
import json
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .logging import current_request_id, get_logger
from .settings import settings

logger = get_logger("audit")
_lock = threading.Lock()
_file_warning_emitted = False


def audit(
    event: str,
    *,
    actor: str | None = None,
    user_id: int | str | None = None,
    client: str | None = None,
    **fields: Any,
) -> None:
    """Record one event to structured logs and, when enabled, JSONL.

    Events are deliberately low-volume: sign-in/out, focus locks, allowlist
    changes. Never pass tokens, cookies, OAuth codes or raw usage payloads.
    """
    payload: dict[str, Any] = {
        "time": datetime.now(timezone.utc).isoformat(),
        "event": event,
    }
    request_id = current_request_id()
    if request_id:
        payload["request_id"] = request_id
    if actor:
        payload["actor"] = actor
    if user_id is not None:
        payload["user_id"] = user_id
    # Never persist a raw IP: a short one-way reference keeps events from
    # the same source correlatable without storing personal data.
    client_ref = (
        hashlib.sha256(str(client).encode("utf-8")).hexdigest()[:12]
        if client
        else None
    )
    if client_ref:
        payload["client"] = client_ref
    payload.update(fields)

    # The JSONL audit file keeps the real actor (it is the security trail
    # the operator reads); the stdout log gets a short one-way reference
    # instead, because shipped logs are usually retained more broadly than
    # the audit file and the account email is personal data.
    actor_ref = (
        hashlib.sha256(str(actor).encode("utf-8")).hexdigest()[:12]
        if actor
        else None
    )

    logger.info(
        "audit %s",
        event,
        extra={
            "event": event,
            "audit": True,
            "actor": actor_ref,
            "user_id": user_id,
            "client": client_ref,
        },
    )

    if not settings.AUDIT_LOG_ENABLED:
        return

    global _file_warning_emitted
    try:
        path = Path(settings.AUDIT_LOG_PATH)
        path.parent.mkdir(parents=True, exist_ok=True)
        line = json.dumps(payload, ensure_ascii=False, default=str)
        with _lock, path.open("a", encoding="utf-8") as handle:
            handle.write(line + "\n")
    except OSError:
        if not _file_warning_emitted:
            _file_warning_emitted = True
            logger.warning(
                "audit file unavailable at %s; continuing with structured logs",
                settings.AUDIT_LOG_PATH,
            )
