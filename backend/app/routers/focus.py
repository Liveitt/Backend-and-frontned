import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..database import get_db
from ..models import Profile

router = APIRouter(prefix="/api", tags=["focus"])


class FocusLockUpdate(BaseModel):
    active: bool
    minutes: int = Field(default=25, ge=1, le=240)
    label: str = Field(default="Focus", max_length=80)


def _profile(db: Session) -> Profile:
    profile = db.get(Profile, 1)
    if profile is None:
        profile = Profile(id=1)
        db.add(profile)
        db.commit()
        db.refresh(profile)
    return profile


def _allowed(profile: Profile) -> list[str]:
    try:
        values = json.loads(profile.focus_allowed_packages or "[]")
    except (TypeError, ValueError):
        return []
    if not isinstance(values, list):
        return []
    return [value for value in values if isinstance(value, str)]


def _payload(profile: Profile) -> dict:
    now = datetime.utcnow()
    until = profile.focus_lock_until
    active = until is not None and until > now
    remaining = int((until - now).total_seconds()) if active else 0
    epoch_ms = (
        int(until.replace(tzinfo=timezone.utc).timestamp() * 1000) if until else None
    )
    return {
        "active": active,
        "ends_at": until.replace(tzinfo=timezone.utc).isoformat() if until else None,
        "ends_at_epoch_ms": epoch_ms,
        "remaining_seconds": max(0, remaining),
        "label": profile.focus_lock_label or "Focus",
        "allowed": _allowed(profile),
    }


@router.get("/focus/lock")
def get_focus_lock(db: Session = Depends(get_db)) -> dict:
    """The phone polls this to know whether to block apps right now."""
    return _payload(_profile(db))


@router.put("/focus/lock")
def set_focus_lock(
    payload: FocusLockUpdate,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    profile = _profile(db)
    if payload.active:
        profile.focus_lock_until = datetime.utcnow() + timedelta(
            minutes=payload.minutes
        )
        profile.focus_lock_label = payload.label.strip() or "Focus"
    else:
        profile.focus_lock_until = None
        profile.focus_lock_label = ""
    db.commit()
    db.refresh(profile)
    audit(
        "focus.lock.start" if payload.active else "focus.lock.stop",
        actor="workspace",
        minutes=payload.minutes if payload.active else 0,
        label=payload.label if payload.active else None,
        allowed=len(_allowed(profile)),
        client=request.client.host if request.client else None,
    )
    return _payload(profile)
