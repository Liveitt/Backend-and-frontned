"""Privacy-safe usage aggregates.

The product deliberately ships without third-party analytics, but a project
still needs a scoreboard: sign-ups, active accounts and how many people got as
far as syncing data. This endpoint answers that from the rows Liveit already
stores.

It returns **counts only** — never emails, names, public ids, domains or any
per-user row. The route sits behind the normal signed-in middleware, so the
operator can read the scoreboard without publishing account or adoption numbers
to the open internet. Results are cached in-process for a minute so a shared
link cannot turn into database load.
"""

from __future__ import annotations

import time
from datetime import date, datetime, time as dt_time, timedelta

from sqlalchemy import distinct, func, or_, select, union, union_all
from sqlalchemy.orm import Session

from fastapi import APIRouter, Query

from ..rounding import round_half_up
from ..database import gather
from ..models import BrowserUsage, DailyStat, Device, FocusSession, User
from ..scope import clear_user_scope, reset_user_scope
from ..timeutil import utcnow

router = APIRouter(prefix="/api", tags=["metrics"])

_CACHE: dict[int, tuple[float, dict]] = {}
_CACHE_SECONDS = 60.0


def _count(session: Session, statement) -> int:
    return int(session.scalar(statement) or 0)


def _day_key(value) -> str:
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return str(value)[:10]


def _union_user_ids(*statements) -> object:
    """A subquery of distinct user ids across several sources."""
    merged = union(*statements).subquery()
    return select(func.count()).select_from(
        select(merged.c.uid).distinct().subquery()
    )


def _build(days: int) -> dict:
    # Server-local `date.today()` would shift the window by the host offset
    # while every stored timestamp is naive UTC — days would be double-counted
    # or dropped around midnight on any non-UTC deployment.
    now = utcnow()
    today = now.date()
    start_day = today - timedelta(days=days - 1)
    # One calendar-day window for both the totals and the daily series.
    start_dt = datetime.combine(start_day, dt_time.min)
    end_dt = datetime.combine(today + timedelta(days=1), dt_time.min)

    def totals(session: Session) -> dict:
        return {
            "users": _count(session, select(func.count(User.id))),
            "new_users": _count(
                session,
                select(func.count(User.id)).where(
                    User.created_at >= start_dt, User.created_at < end_dt
                ),
            ),
            "connected_users": _count(
                session,
                select(func.count(distinct(Device.user_id))).where(
                    Device.user_id > 0,
                    Device.revoked.is_(False),
                    or_(Device.expires_at.is_(None), Device.expires_at >= now),
                ),
            ),
            "paired_devices": _count(
                session,
                select(func.count(Device.id)).where(
                    Device.user_id > 0,
                    Device.revoked.is_(False),
                    or_(Device.expires_at.is_(None), Device.expires_at >= now),
                ),
            ),
            "focus_sessions": _count(
                session,
                select(func.count(FocusSession.id)).where(
                    FocusSession.user_id > 0,
                    FocusSession.started_at >= start_dt,
                    FocusSession.started_at < end_dt,
                ),
            ),
            "focus_minutes": _count(
                session,
                select(func.coalesce(func.sum(FocusSession.minutes), 0)).where(
                    FocusSession.user_id > 0,
                    FocusSession.started_at >= start_dt,
                    FocusSession.started_at < end_dt,
                ),
            ),
            "screen_minutes": _count(
                session,
                select(func.coalesce(func.sum(DailyStat.screen_minutes), 0)).where(
                    DailyStat.user_id > 0,
                    DailyStat.day >= start_day,
                    DailyStat.day <= today,
                ),
            ),
            "browser_seconds": _count(
                session,
                select(
                    func.coalesce(
                        func.sum(
                            func.coalesce(
                                BrowserUsage.seconds, BrowserUsage.minutes * 60
                            )
                        ),
                        0,
                    )
                ).where(
                    BrowserUsage.user_id > 0,
                    BrowserUsage.day >= start_day,
                    BrowserUsage.day <= today,
                ),
            ),
        }

    def active_users(session: Session) -> int:
        statement = _union_user_ids(
            select(User.id.label("uid")).where(
                User.last_login >= start_dt, User.last_login < end_dt
            ),
            select(DailyStat.user_id.label("uid")).where(
                DailyStat.user_id > 0,
                DailyStat.day >= start_day,
                DailyStat.day <= today,
            ),
            select(BrowserUsage.user_id.label("uid")).where(
                BrowserUsage.user_id > 0,
                BrowserUsage.day >= start_day,
                BrowserUsage.day <= today,
            ),
            select(FocusSession.user_id.label("uid")).where(
                FocusSession.user_id > 0,
                FocusSession.started_at >= start_dt,
                FocusSession.started_at < end_dt,
            ),
        )
        return _count(session, statement)

    def activated_users(session: Session) -> int:
        # "Activated" means the account ever produced data, from either the
        # phone or the extension — the honest denominator for sign-up quality.
        statement = _union_user_ids(
            select(DailyStat.user_id.label("uid")).where(DailyStat.user_id > 0),
            select(BrowserUsage.user_id.label("uid")).where(
                BrowserUsage.user_id > 0
            ),
        )
        return _count(session, statement)

    def daily(session: Session) -> dict:
        new_rows = session.execute(
            select(
                func.date(User.created_at).label("day"),
                func.count().label("count"),
            )
            .where(User.created_at >= start_dt, User.created_at < end_dt)
            .group_by(func.date(User.created_at))
        ).all()

        merged = union_all(
            select(
                DailyStat.day.label("day"), DailyStat.user_id.label("uid")
            ).where(
                DailyStat.user_id > 0,
                DailyStat.day >= start_day,
                DailyStat.day <= today,
            ),
            select(
                BrowserUsage.day.label("day"), BrowserUsage.user_id.label("uid")
            ).where(
                BrowserUsage.user_id > 0,
                BrowserUsage.day >= start_day,
                BrowserUsage.day <= today,
            ),
            select(
                func.date(FocusSession.started_at).label("day"),
                FocusSession.user_id.label("uid"),
            ).where(
                FocusSession.user_id > 0,
                FocusSession.started_at >= start_dt,
                FocusSession.started_at < end_dt,
            ),
            select(
                func.date(User.last_login).label("day"), User.id.label("uid")
            ).where(User.last_login >= start_dt, User.last_login < end_dt),
        ).subquery()
        active_rows = session.execute(
            select(
                merged.c.day,
                func.count(distinct(merged.c.uid)).label("count"),
            ).group_by(merged.c.day)
        ).all()

        new_by_day = {_day_key(row[0]): int(row[1]) for row in new_rows}
        active_by_day = {_day_key(row[0]): int(row[1]) for row in active_rows}
        series = []
        for offset in range(days):
            day = start_day + timedelta(days=offset)
            key = day.isoformat()
            series.append(
                {
                    "date": key,
                    "new_users": new_by_day.get(key, 0),
                    "active_users": active_by_day.get(key, 0),
                }
            )
        return {"series": series}

    totals_row, active, activated, daily_row = gather(
        totals, active_users, activated_users, daily
    )

    total_users = totals_row["users"]
    totals_row["browser_minutes"] = round_half_up(
        totals_row.pop("browser_seconds", 0) / 60
    )
    totals_row["active_users"] = active
    totals_row["activation_rate_pct"] = (
        round_half_up(activated / total_users * 100) if total_users else 0
    )

    return {
        "generated_at": utcnow().isoformat(timespec="seconds") + "Z",
        "window_days": days,
        "start": start_day.isoformat(),
        "end": today.isoformat(),
        "totals": totals_row,
        "daily": daily_row["series"],
        "privacy": (
            "Aggregate counts only. No identifiers, emails, domains or "
            "per-user rows are returned."
        ),
    }


@router.get("/metrics/summary")
def metrics_summary(days: int = Query(30, ge=1, le=365)) -> dict:
    """Public, aggregate-only usage snapshot."""
    now = time.monotonic()
    hit = _CACHE.get(days)
    if hit is not None and hit[0] > now:
        return hit[1]

    # The signed-in request's user scope would otherwise filter every
    # UserOwned table down to the caller, and the cache below is shared by all
    # callers, so one account's numbers would be served to every other one.
    scope_token = clear_user_scope()
    try:
        payload = _build(days)
    finally:
        reset_user_scope(scope_token)
    if len(_CACHE) > 8:
        _CACHE.clear()
    _CACHE[days] = (now + _CACHE_SECONDS, payload)
    return payload
