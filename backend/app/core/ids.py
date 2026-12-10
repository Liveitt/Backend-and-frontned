"""Non-enumerable identifiers for rows exposed through the API.

Integer primary keys stay internal: they are compact, fast to join and keep
index locality. Every id that leaves the API is a UUIDv7 instead, so a client
cannot infer row counts or walk another account's records by incrementing an
id.

UUIDv7 embeds a millisecond timestamp in the high bits, so inserts stay
roughly sequential in the index instead of scattering like UUIDv4. Only the
random portion (80 bits) is secret-ish; the timestamp is not.
"""

from __future__ import annotations

import secrets
import time
import uuid

_MASK_48 = (1 << 48) - 1
_MASK_12 = (1 << 12) - 1
_MASK_62 = (1 << 62) - 1


def new_public_id() -> str:
    """Return a fresh UUIDv7 as the canonical 36-character string."""
    millis = int(time.time() * 1000) & _MASK_48
    random_bits = secrets.token_bytes(10)
    rand_a = int.from_bytes(random_bits[:2], "big") & _MASK_12
    rand_b = int.from_bytes(random_bits[2:], "big") & _MASK_62
    value = (
        (millis << 80)
        | (0x7 << 76)  # version 7
        | (rand_a << 64)
        | (0b10 << 62)  # RFC 4122 variant
        | rand_b
    )
    return str(uuid.UUID(int=value))
