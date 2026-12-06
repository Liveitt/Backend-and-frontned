"""Time normalisation shared by the ingest endpoints.

Clients may send session timestamps either as legacy naive wall-clock values
(the phone and extension builds before this change) or as ISO strings carrying
a ``Z``/offset. Comparing the two raises ``TypeError: can't compare
offset-naive and offset-aware datetimes``, which used to 500 an entire sync,
so every payload timestamp is normalised here at validation time.
"""

from __future__ import annotations

from datetime import datetime


def local_naive(value: datetime) -> datetime:
    """Return the timestamp as naive server-local wall time.

    Naive values are assumed to already be local (the old contract). Aware
    values are converted to the server's timezone, which is the same clock
    ``date.today()`` and the day buckets use.
    """
    if value.tzinfo is None:
        return value
    return value.astimezone().replace(tzinfo=None)
