import threading
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.validation import NoNulModel
from ..database import get_db
from ..models import Device, User
from ..scope import current_user_id, issue_device_token
from ..timeutil import utcnow

router = APIRouter(prefix="/api", tags=["devices"])
_create_lock = threading.Lock()

# Cap active (non-revoked, unexpired) device tokens per account. Minting is a
# normal session-auth action, so a dashboard XSS (or a user with many installs)
# could otherwise create unbounded unbound-token footholds and bloat
# /api/devices. Expired tokens no longer authenticate, so they must not block
# re-pairing after the inactivity window.
MAX_DEVICES_PER_USER = 25

# A freshly minted token is unbound until the first sync claims it from
# one install id. Leaving it valid for the full inactivity window would
# let a stolen copy bind first — and read or poison the account — for
# months; give it one hour to be claimed instead. The first successful
# use renews it to the full DEVICE_TOKEN_DAYS window in
# scope.device_from_token.
UNBOUND_TOKEN_GRACE = timedelta(minutes=60)


class DeviceCreate(NoNulModel):
    name: str = Field(default="Device", max_length=80)


def _iso_utc(value: datetime | None) -> str | None:
    """Serialise a naive-UTC device timestamp with an explicit offset.

    ``created_at``/``last_seen`` are written with ``utcnow()`` (no
    tzinfo); without the ``Z`` the browser parses them as local time and the
    Settings "last seen" line is shifted by the client's UTC offset.
    """
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def _payload(device: Device) -> dict:
    return {
        "id": device.public_id,
        "name": device.name,
        "token_hint": device.token_hint,
        "bound": bool(device.device_id),
        "created_at": _iso_utc(device.created_at),
        "last_seen": _iso_utc(device.last_seen),
        "revoked": device.revoked,
        "revoked_reason": device.revoked_reason,
    }


@router.get("/devices")
def list_devices(db: Session = Depends(get_db)) -> dict:
    devices = db.scalars(select(Device).order_by(Device.created_at)).all()
    return {"devices": [_payload(device) for device in devices]}


@router.post("/devices", status_code=201)
def create_device(
    payload: DeviceCreate,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    user_id = current_user_id()
    # Serialize the active-device cap check + insert per account:
    # SELECT ... FOR UPDATE locks across workers on PostgreSQL, while the
    # process lock covers SQLite (which ignores FOR UPDATE) under concurrent
    # requests.
    with _create_lock:
        db.scalar(
            select(User.id).where(User.id == user_id).with_for_update()
        )
        now = utcnow()
        active_devices = (
            db.scalar(
                select(func.count())
                .select_from(Device)
                .where(
                    Device.user_id == user_id,
                    Device.revoked.is_(False),
                    or_(Device.expires_at.is_(None), Device.expires_at >= now),
                )
            )
            or 0
        )
        if active_devices >= MAX_DEVICES_PER_USER:
            raise HTTPException(
                status_code=429,
                detail="Too many devices. Revoke one before connecting another.",
            )
        # Narrow the unbound window atomically on insert: see UNBOUND_TOKEN_GRACE.
        device, raw = issue_device_token(
            db, user_id, payload.name, expires_in=UNBOUND_TOKEN_GRACE
        )
    audit(
        "device.created",
        user_id=user_id,
        device_row=device.id,
        name=device.name,
        client=request.client.host if request.client else None,
    )
    return {"device": _payload(device), "token": raw}


@router.post("/devices/{device_id}/revoke")
def revoke_device(
    device_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    if "\x00" in device_id:
        raise HTTPException(
            status_code=422, detail="Device id cannot contain NUL bytes"
        )
    device = db.scalar(
        select(Device).where(
            Device.public_id == device_id, Device.user_id == current_user_id()
        )
    )
    if device is None:
        raise HTTPException(status_code=404, detail="Device not found")
    if device.revoked:
        # Preserve prior forensic reasons (e.g. device_mismatch, logout_all).
        return {"device": _payload(device)}
    device.revoked = True
    device.revoked_reason = "revoked_by_user"
    db.commit()
    audit(
        "device.revoked",
        user_id=device.user_id,
        device_row=device.id,
        reason="revoked_by_user",
        client=request.client.host if request.client else None,
    )
    return {"device": _payload(device)}


@router.post("/devices/revoke-all")
def revoke_all_devices(
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    user_id = current_user_id()
    result = db.execute(
        update(Device)
        .where(Device.user_id == user_id, Device.revoked.is_(False))
        .values(revoked=True, revoked_reason="revoked_by_user")
    )
    db.commit()
    audit(
        "device.revoked_all",
        user_id=user_id,
        count=result.rowcount,
        client=request.client.host if request.client else None,
    )
    return {"revoked": result.rowcount}
