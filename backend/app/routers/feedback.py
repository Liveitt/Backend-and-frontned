"""User feedback: store it, then email it to the Liveit inbox.

The dashboard's Settings card and the one-time post-use prompt both post
here. A signed-in session is required so the note can be tied to an account
and a reply address, and so the public API cannot be used as an open relay.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.mailer import send_feedback_email
from ..core.validation import NoNulModel
from ..database import SessionLocal, get_db
from ..models import Feedback, User
from ..scope import maybe_user_id
from ..timeutil import utcnow

router = APIRouter(prefix="/api", tags=["feedback"])

# One address only: commas/semicolons would otherwise let the Reply-To header
# carry extra recipients when the operator replies.
EMAIL_PATTERN = re.compile(
    r"^[^@\s,;\x00-\x1f\x7f]+@[^@\s,;\x00-\x1f\x7f]+\.[^@\s,;\x00-\x1f\x7f]+$"
)

# A feedback form is a direct line to the operator's inbox. The IP limiter is
# shared with every other request; this per-account cap stops one signed-in
# user (or a script with a session) from flooding the mailbox or the SMTP
# quota. Five notes an hour is far above normal use.
FEEDBACK_WINDOW = timedelta(hours=1)
FEEDBACK_PER_WINDOW = 5


class FeedbackCreate(NoNulModel):
    message: str = Field(default="", max_length=4000)
    rating: int | None = Field(default=None, ge=1, le=5)
    email: str | None = Field(default=None, max_length=200)
    page: str = Field(default="", max_length=160)
    platform: str = Field(default="", max_length=120)


def _deliver(feedback_id: int) -> None:
    """Background: email a stored note and mark it once delivery succeeds."""
    with SessionLocal() as db:
        row = db.get(Feedback, feedback_id)
        if row is None:
            return
        sent = send_feedback_email(
            feedback_id=row.id,
            rating=row.rating,
            message=row.message,
            page=row.page,
            platform=row.platform,
            account=row.email,
        )
        if sent:
            row.emailed = True
            db.commit()


@router.post("/feedback", status_code=201)
def create_feedback(
    payload: FeedbackCreate,
    request: Request,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
) -> dict:
    user_id = maybe_user_id()
    if user_id is None:
        raise HTTPException(status_code=401, detail="Not authenticated")

    message = payload.message.strip()
    if not message and payload.rating is None:
        raise HTTPException(
            status_code=422, detail="Write a note or pick a star rating."
        )

    email = (payload.email or "").strip()
    if email and not EMAIL_PATTERN.fullmatch(email):
        raise HTTPException(status_code=422, detail="Enter a valid email address")

    recent = db.scalar(
        select(func.count())
        .select_from(Feedback)
        .where(
            Feedback.user_id == user_id,
            Feedback.created_at >= utcnow() - FEEDBACK_WINDOW,
        )
    )
    if (recent or 0) >= FEEDBACK_PER_WINDOW:
        raise HTTPException(
            status_code=429,
            detail="You've sent a lot of feedback already. Please try again later.",
        )

    user = db.get(User, user_id)
    account = email or (user.email if user is not None else "")
    row = Feedback(
        user_id=user_id,
        email=account,
        rating=payload.rating,
        message=message,
        page=payload.page.strip(),
        platform=payload.platform.strip(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)

    # Never put the message in logs — it may contain personal detail. This
    # event only records that feedback arrived and how it was classified.
    audit(
        "feedback.created",
        user_id=user_id,
        feedback_row=row.id,
        rating=row.rating,
        has_message=bool(message),
        page=row.page,
        platform=row.platform,
        client=request.client.host if request.client else None,
    )
    background.add_task(_deliver, row.id)
    return {"ok": True, "id": row.id}
