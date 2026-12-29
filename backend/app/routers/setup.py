from fastapi import APIRouter, Depends
from sqlalchemy import literal, select, union
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import AppUsage, BrowserUsage
from ..scope import current_user_id
from ..timeutil import client_today

router = APIRouter(prefix="/api", tags=["setup"])


@router.get("/setup/status")
def setup_status(db: Session = Depends(get_db)) -> dict:
    """Which tracking sources have synced data.

    The project tells phone tracking (Android app) apart from browser tracking
    (web extension) by the tables each one writes to — phone rows land in
    ``AppUsage``, extension rows in ``BrowserUsage``.
    """
    user_id = current_user_id()
    # One UNION roundtrip instead of two sequential DISTINCT queries.
    days_rows = db.execute(
        union(
            select(
                AppUsage.day.label("day"),
                literal("phone").label("kind"),
            ).where(AppUsage.user_id == user_id),
            select(
                BrowserUsage.day.label("day"),
                literal("browser").label("kind"),
            ).where(BrowserUsage.user_id == user_id),
        )
    ).all()
    phone_days = sorted({row.day for row in days_rows if row.kind == "phone"})
    browser_days = sorted(
        {row.day for row in days_rows if row.kind == "browser"}
    )
    return {
        "today": client_today().isoformat(),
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
