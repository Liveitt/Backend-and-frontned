"""Time normalisation and the requesting client's calendar day.

Clients may send session timestamps either as legacy naive wall-clock values
(the phone and extension builds before this change) or as ISO strings carrying
a ``Z``/offset. Comparing the two raises ``TypeError: can't compare
offset-naive and offset-aware datetimes``, which used to 500 an entire sync,
so every payload timestamp is normalised here at validation time.

Day buckets also follow the *client's* calendar, not the server's. The server
runs in UTC while the dashboard may be ahead of or behind it — at 00:30 in
India the server is still on the previous date, so a sync for the user's
"today" landed outside a report range that ended on the server's yesterday.
The web client sends its local date in ``X-Liveit-Date``; the middleware in
``main.py`` puts it in this context variable and every report uses it.
"""

from __future__ import annotations

from contextvars import ContextVar, Token
from datetime import date, datetime, timezone

_client_today: ContextVar[date | None] = ContextVar(
    "liveit_client_today", default=None
)

# A timezone can only put the local calendar one day away from UTC. Anything
# further is a wrong device clock or a tab left open for days, and falling back
# to the server date keeps reports sane instead of trusting it.
_MAX_DAY_SKEW = 1


def set_client_today(raw: str | None) -> Token:
    """Record the browser's local date for this request.

    Returns the context token so the middleware can restore the previous value
    in a ``finally`` block. Invalid or implausible values are ignored.
    """
    value: date | None = None
    if raw:
        try:
            parsed = date.fromisoformat(raw.strip())
        except ValueError:
            parsed = None
        else:
            if abs((parsed - utcnow().date()).days) <= _MAX_DAY_SKEW:
                value = parsed
    return _client_today.set(value)


def reset_client_today(token: Token) -> None:
    _client_today.reset(token)


def client_today() -> date:
    """Today's date where the person using the app is sitting."""
    return _client_today.get() or date.today()


def utcnow() -> datetime:
    """Current UTC wall time as a naive datetime.

    Every DateTime column stores naive UTC, so this keeps that contract while
    avoiding ``datetime.utcnow()``, which is deprecated.
    """
    return datetime.now(timezone.utc).replace(tzinfo=None)


def local_naive(value: datetime) -> datetime:
    """Return the timestamp as naive wall time.

    Naive values are assumed to already be the client's local wall clock (the
    old contract). The extension serialises an aware timestamp by attaching
    the local UTC offset to the local wall clock, so dropping the offset keeps
    the hour the person actually saw. Converting it to the server's timezone
    shifted every browser session by the server/client offset — an 05:00 visit
    appeared at 23:30 on the previous day in the hourly charts.
    """
    if value.tzinfo is None:
        return value
    return value.replace(tzinfo=None)
