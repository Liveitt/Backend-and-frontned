from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Profile

router = APIRouter(prefix="/api", tags=["profile"])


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
def update_profile(payload: ProfileUpdate, db: Session = Depends(get_db)) -> dict:
    profile = db.get(Profile, 1) or Profile(id=1)
    db.add(profile)
    for key, value in payload.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(profile, key, value)
    db.commit()
    db.refresh(profile)
    return _payload(profile)
