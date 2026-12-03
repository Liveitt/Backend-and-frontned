import json
import re

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..database import get_db
from ..focus_split import recompute_daily_stats
from ..models import Profile
from ..scope import (
    ensure_profile,
    issue_device_token,
    resolve_request_user,
    set_user_scope,
)

router = APIRouter(prefix="/api", tags=["profile"])

PACKAGE_PATTERN = re.compile(r"^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$")
DOMAIN_PATTERN = re.compile(
    r"^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$"
)


def clean_domain(value: str) -> str:
    domain = str(value or "").strip().lower()
    if "://" in domain:
        domain = domain.split("://", 1)[1]
    domain = (
        domain.split("/", 1)[0]
        .split("?", 1)[0]
        .split("#", 1)[0]
        .split(":", 1)[0]
    )
    return domain.removeprefix("www.").rstrip(".")


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=80)
    handle: str | None = Field(default=None, max_length=80)
    daily_focus_goal: int | None = Field(default=None, ge=30, le=720)
    screen_budget: int | None = Field(default=None, ge=30, le=1440)
    late_night_start: int | None = Field(default=None, ge=0, le=23)
    late_night_end: int | None = Field(default=None, ge=0, le=23)
    week_start: int | None = Field(default=None, ge=0, le=6)
    track_apps: bool | None = None
    track_opens: bool | None = None
    track_touches: bool | None = None
    track_reels: bool | None = None
    overlay_bubble: bool | None = None
    sync_interval_minutes: int | None = Field(default=None, ge=5, le=120)
    focus_allowed_packages: list[str] | None = Field(default=None, max_length=200)
    focus_allowed_domains: list[str] | None = Field(default=None, max_length=200)


def _allowed(profile: Profile) -> list[str]:
    try:
        values = json.loads(profile.focus_allowed_packages or "[]")
    except (TypeError, ValueError):
        return []
    if not isinstance(values, list):
        return []
    return [value for value in values if isinstance(value, str)]


def _allowed_domains(profile: Profile) -> list[str]:
    try:
        values = json.loads(profile.focus_allowed_domains or "[]")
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
        "late_night_start": profile.late_night_start,
        "late_night_end": profile.late_night_end,
        "week_start": profile.week_start,
        "track_apps": profile.track_apps,
        "track_opens": profile.track_opens,
        "track_touches": profile.track_touches,
        "track_reels": profile.track_reels,
        "overlay_bubble": profile.overlay_bubble,
        "sync_interval_minutes": profile.sync_interval_minutes,
        "focus_allowed_packages": _allowed(profile),
        "focus_allowed_domains": _allowed_domains(profile),
        "ingest_token_hint": profile.ingest_token_hint or "",
        "has_ingest_token": bool(profile.ingest_token_hash),
    }


@router.get("/profile")
def get_profile(request: Request, db: Session = Depends(get_db)) -> dict:
    user = resolve_request_user(request, db)
    set_user_scope(user.id)
    return _payload(ensure_profile(db))


@router.patch("/profile")
def update_profile(
    payload: ProfileUpdate,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    profile = ensure_profile(db)
    changes = payload.model_dump(exclude_unset=True)
    focus_changed = False
    allowed_count = 0
    allowed_domains_count = 0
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
        elif key == "focus_allowed_domains":
            if value is None:
                continue
            cleaned_domains: list[str] = []
            for raw in value:
                domain = clean_domain(raw) if isinstance(raw, str) else ""
                if (
                    domain
                    and len(domain) <= 180
                    and (domain == "localhost" or DOMAIN_PATTERN.fullmatch(domain))
                    and domain not in cleaned_domains
                ):
                    cleaned_domains.append(domain)
            profile.focus_allowed_domains = json.dumps(cleaned_domains)
            focus_changed = True
            allowed_domains_count = len(cleaned_domains)
        elif value is not None:
            setattr(profile, key, value)
    db.commit()
    if focus_changed:
        recompute_daily_stats(db, profile.user_id)
        audit(
            "profile.focus_allowlist",
            actor="workspace",
            allowed=allowed_count,
            allowed_domains=allowed_domains_count,
            client=request.client.host if request.client else None,
        )
    db.refresh(profile)
    return _payload(profile)


@router.post("/profile/token")
def rotate_ingest_token(request: Request, db: Session = Depends(get_db)) -> dict:
    """Rotate the token used by the Android app and browser extension."""
    profile = ensure_profile(db)
    raw = issue_device_token(profile)
    db.commit()
    db.refresh(profile)
    audit(
        "profile.ingest_token_rotated",
        actor="workspace",
        user_id=profile.user_id,
        client=request.client.host if request.client else None,
    )
    return {
        "ingest_token": raw,
        "ingest_token_hint": profile.ingest_token_hint,
    }
