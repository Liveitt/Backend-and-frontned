import json
import re

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..database import get_db
from ..focus_split import recompute_daily_stats
from ..models import Profile

router = APIRouter(prefix="/api", tags=["profile"])

PACKAGE_PATTERN = re.compile(r"^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$")


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=80)
    handle: str | None = Field(default=None, max_length=80)
    daily_focus_goal: int | None = Field(default=None, ge=30, le=720)
    screen_budget: int | None = Field(default=None, ge=30, le=1440)
    track_apps: bool | None = None
    track_opens: bool | None = None
    track_touches: bool | None = None
    track_reels: bool | None = None
    overlay_bubble: bool | None = None
    sync_interval_minutes: int | None = Field(default=None, ge=5, le=120)
    focus_allowed_packages: list[str] | None = Field(default=None, max_length=200)


def _allowed(profile: Profile) -> list[str]:
    try:
        values = json.loads(profile.focus_allowed_packages or "[]")
    except (TypeError, ValueError):
        return []
    if not isinstance(values, list):
        return []
    return [value for value in values if isinstance(value, str)]


def _payload(profile: Profile) -> dict:
    return {
        "name": profile.name,
        "handle": profile.handle,
        "daily_focus_goal": profile.daily_focus_goal,
        "screen_budget": profile.screen_budget,
        "track_apps": profile.track_apps,
        "track_opens": profile.track_opens,
        "track_touches": profile.track_touches,
        "track_reels": profile.track_reels,
        "overlay_bubble": profile.overlay_bubble,
        "sync_interval_minutes": profile.sync_interval_minutes,
        "focus_allowed_packages": _allowed(profile),
    }


@router.get("/profile")
def get_profile(db: Session = Depends(get_db)) -> dict:
    profile = db.get(Profile, 1)
    if profile is None:
        profile = Profile(id=1)
        db.add(profile)
        db.commit()
        db.refresh(profile)
    return _payload(profile)


@router.patch("/profile")
def update_profile(
    payload: ProfileUpdate,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    profile = db.get(Profile, 1) or Profile(id=1)
    db.add(profile)
    changes = payload.model_dump(exclude_unset=True)
    focus_changed = False
    allowed_count = 0
    for key, value in changes.items():
        if key == "focus_allowed_packages":
            if value is None:
                continue
            cleaned: list[str] = []
            for raw in value:
                package = raw.strip() if isinstance(raw, str) else ""
                if (
                    package
                    and len(package) <= 120
                    and PACKAGE_PATTERN.fullmatch(package)
                    and package not in cleaned
                ):
                    cleaned.append(package)
            profile.focus_allowed_packages = json.dumps(cleaned)
            focus_changed = True
            allowed_count = len(cleaned)
        elif value is not None:
            setattr(profile, key, value)
    db.commit()
    if focus_changed:
        recompute_daily_stats(db)
        audit(
            "profile.focus_allowlist",
            actor="workspace",
            allowed=allowed_count,
            client=request.client.host if request.client else None,
        )
    db.refresh(profile)
    return _payload(profile)
