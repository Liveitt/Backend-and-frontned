"""Email notifications for feedback.

Feedback is always stored in the database first. Email is best-effort: a
missing SMTP configuration (the default) or a transient mail failure must
never fail the user's request or lose the note.

Gmail requires an App Password (2-Step Verification must be on):
``SMTP_HOST=smtp.gmail.com``, ``SMTP_PORT=587``, ``SMTP_USER=<address>``,
``SMTP_PASSWORD=<16-character app password>``.
"""

from __future__ import annotations

import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

from .logging import get_logger
from .settings import settings

logger = get_logger("mailer")


def smtp_configured() -> bool:
    return bool(
        settings.SMTP_HOST and settings.SMTP_USER and settings.SMTP_PASSWORD
    )


def _one_line(value: str | None, limit: int = 200) -> str:
    return " ".join(str(value or "").split())[:limit]


def send_feedback_email(
    *,
    feedback_id: int,
    rating: int | None,
    message: str,
    page: str,
    platform: str,
    account: str,
) -> bool:
    """Send one feedback note to FEEDBACK_EMAIL_TO. Returns True if sent."""
    if not smtp_configured():
        logger.info(
            "feedback email skipped (SMTP not configured) id=%s", feedback_id
        )
        return False

    rating_line = (
        f"{'★' * rating}{'☆' * (5 - rating)}  {rating}/5"
        if rating
        else "No star rating"
    )
    lines = [
        f"New Liveit feedback #{feedback_id}",
        "",
        f"Rating: {rating_line}",
        f"Account: {account or 'unknown'}",
        f"Page: {page or 'unknown'}",
        f"Platform: {platform or 'unknown'}",
        "",
        "Message:",
        message.strip() or "(no note)",
    ]
    subject = f"Liveit feedback #{feedback_id}"
    if rating:
        subject += f" · {rating}/5"

    mail = EmailMessage()
    mail["Subject"] = subject
    mail["From"] = formataddr(
        ("Liveit feedback", settings.SMTP_FROM or settings.SMTP_USER)
    )
    mail["To"] = settings.FEEDBACK_EMAIL_TO
    if account:
        mail["Reply-To"] = account
    mail.set_content("\n".join(lines))

    try:
        with smtplib.SMTP(
            settings.SMTP_HOST, settings.SMTP_PORT, timeout=12
        ) as client:
            client.ehlo()
            if settings.SMTP_STARTTLS:
                client.starttls(context=ssl.create_default_context())
                client.ehlo()
            client.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            client.send_message(mail)
    except Exception as exc:  # noqa: BLE001 - never fail the feedback request
        # Log only the exception type: a server reply can echo the mailbox.
        logger.warning(
            "feedback email failed id=%s error=%s",
            feedback_id,
            type(exc).__name__,
        )
        return False

    logger.info("feedback email sent id=%s", feedback_id)
    return True
