from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import AppUsage, BrowserUsage

router = APIRouter(prefix="/api", tags=["setup"])


@router.get("/setup/status")
def setup_status(db: Session = Depends(get_db)) -> dict:
    """Which tracking sources have synced data.

    The project tells phone tracking (Android app) apart from browser tracking
    (web extension) by the tables each one writes to — phone rows land in
    ``AppUsage``, extension rows in ``BrowserUsage``.
    """
    phone_days = sorted(db.scalars(select(AppUsage.day).distinct()).all())
    browser_days = sorted(db.scalars(select(BrowserUsage.day).distinct()).all())
    return {
        "phone": {
            "connected": len(phone_days) > 0,
            "days": len(phone_days),
            "last_day": phone_days[-1].isoformat() if phone_days else None,
        },
        "browser": {
            "connected": len(browser_days) > 0,
            "days": len(browser_days),
            "last_day": browser_days[-1].isoformat() if browser_days else None,
        },
    }
