"""Shared Pydantic input validation helpers."""

from __future__ import annotations

from pydantic import BaseModel, model_validator


class NoNulModel(BaseModel):
    """Reject NUL bytes in string fields so PostgreSQL text columns never 500."""

    @model_validator(mode="after")
    def _reject_nul_bytes(self) -> NoNulModel:
        for name in type(self).model_fields:
            value = getattr(self, name, None)
            if isinstance(value, str) and "\x00" in value:
                raise ValueError(f"{name} cannot contain NUL bytes")
            if isinstance(value, list):
                for item in value:
                    if isinstance(item, str) and "\x00" in item:
                        raise ValueError(f"{name} cannot contain NUL bytes")
        return self
