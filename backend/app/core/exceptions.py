"""Structured application errors without breaking Liveit's API shape."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from .logging import current_request_id, get_logger

logger = get_logger("errors")


class AppError(Exception):
    """An expected error with a stable machine-readable code."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or {}


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError) -> JSONResponse:
        request_id = current_request_id()
        logger.warning("app error %s: %s", exc.code, exc.message)
        return JSONResponse(
            status_code=exc.status_code,
            content={
                # `detail` keeps the existing frontend/API clients working.
                "detail": exc.message,
                "error": {
                    "code": exc.code,
                    "message": exc.message,
                    "details": exc.details,
                    "request_id": request_id or None,
                },
            },
            headers={"X-Request-ID": request_id} if request_id else None,
        )
