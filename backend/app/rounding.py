"""Consistent numeric rounding for API responses.

Python's built-in ``round`` uses banker's rounding (half to even), while the
dashboard and extension use JavaScript's ``Math.round`` (half up). A 30-second
browser visit therefore showed as ``0m`` on the server and ``1m`` in the
extension popup. Every reported number now uses one helper so both clients
agree at exact half-minute boundaries.
"""

from __future__ import annotations

import math


def round_half_up(value: float, digits: int = 0) -> int | float:
    """Round like JavaScript ``Math.round`` (half towards +infinity)."""
    number = float(value)
    if digits <= 0:
        return int(math.floor(number + 0.5))
    factor = 10**digits
    return math.floor(number * factor + 0.5) / factor
