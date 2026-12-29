from collections import defaultdict
from datetime import date, datetime, time, timedelta
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.validation import NoNulModel
from ..rounding import round_half_up
from ..database import SessionLocal, gather, get_db
from ..focus_split import hour_slices
from ..models import BrowserSession, BrowserUsage, Profile
from ..patterns import build_patterns
from ..scope import ensure_profile, request_device_id, require_device_user
from ..scoring import current_streak, longest_streak
from ..timeutil import client_today, local_naive

router = APIRouter(prefix="/api", tags=["browser"])

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
DURATION_LABELS = ["<1m", "1–5m", "5–15m", "15–30m", "30–60m", "60m+"]
PRIVATE_DOMAINS = {"localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"}


def _is_private_domain(domain: str) -> bool:
    return domain in PRIVATE_DOMAINS or domain.endswith(".localhost")


class BrowserSitePayload(NoNulModel):
    # Hostnames can be up to 253 characters. The handler truncates to the
    # storage width, but accepting the real maximum avoids a 422 from one long
    # domain failing the whole sync.
    domain: str = Field(min_length=1, max_length=253)
    label: str = Field(default="", max_length=180)
    category: str = Field(default="Browsing", max_length=60)
    minutes: int = Field(default=0, ge=0, le=1440)
    # Exact time (optional; older extension builds only send rounded minutes).
    seconds: int | None = Field(default=None, ge=0, le=86_400)
    opens: int = Field(default=0, ge=0, le=1_000_000)


class BrowserSessionPayload(NoNulModel):
    domain: str = Field(min_length=1, max_length=253)
    label: str = Field(default="", max_length=180)
    start: datetime
    end: datetime
    minutes: int = Field(default=1, ge=1, le=1440)
    # Exact span from the client, so sub-minute visits keep their real
    # length in the duration histogram and averages instead of the
    # one-minute floor. Older clients omit it.
    seconds: int | None = Field(default=None, ge=0, le=172800)

    @field_validator("start", "end")
    @classmethod
    def _local_time(cls, value: datetime) -> datetime:
        return local_naive(value)


class BrowserIngestPayload(NoNulModel):
    day: date | None = None
    browser: str = Field(default="Browser", max_length=40)
    sites: list[BrowserSitePayload] = Field(default_factory=list, max_length=2000)
    sessions: list[BrowserSessionPayload] | None = Field(
        default=None, max_length=2000
    )


def _clean_domain(value: str) -> str:
    raw = value.strip().lower()
    if not raw:
        return ""
    candidate = raw if "://" in raw else f"http://{raw}"
    try:
        host = urlsplit(candidate).hostname or ""
    except ValueError:
        host = ""
    if not host:
        domain = raw.split("://", 1)[-1]
        domain = domain.split("/", 1)[0].split("?", 1)[0].split("#", 1)[0]
        if "@" in domain:
            domain = domain.rsplit("@", 1)[1]
        if domain.startswith("["):
            if "]" in domain:
                domain = domain[: domain.index("]") + 1]
        elif domain.count(":") == 1:
            domain = domain.split(":", 1)[0]
        host = domain
    host = host.removeprefix("www.").rstrip(".")
    return host[:180]


def _label_text(value: str, fallback: str) -> str:
    return (value or fallback).strip()[:120] or fallback[:120]


def _usage_seconds(row: BrowserUsage) -> int:
    """Exact recorded seconds for one usage row.

    Rows from clients that only sent rounded minutes (or from before this
    column existed) fall back to minutes * 60.
    """
    value = getattr(row, "seconds", None)
    if value is None:
        return max(0, row.minutes) * 60
    return max(0, value)


def _session_minutes(session: BrowserSession) -> float:
    """Exact session length in minutes.

    Rows that carry seconds (every current client) keep sub-minute
    precision; rows from older clients fall back to whole minutes.
    """
    value = getattr(session, "seconds", None)
    if value is None:
        return float(max(0, session.minutes))
    return max(0, value) / 60


def _label(site: BrowserSitePayload) -> str:
    return _label_text(site.label or site.domain, _clean_domain(site.domain))


def _day_summary(db: Session, user_id: int, day: date) -> dict:
    """Combined account totals for ``day`` across every paired browser.

    The extension keeps its own local aggregate, which starts empty after a
    reinstall. Returning the account-wide total with each sync lets the popup
    and badge show the same number as the dashboard instead of only the time
    tracked since the new install.
    """
    usage = db.scalars(
        select(BrowserUsage).where(
            BrowserUsage.user_id == user_id,
            BrowserUsage.day == day,
        )
    ).all()
    first_open, last_close = db.execute(
        select(func.min(BrowserSession.start), func.max(BrowserSession.end)).where(
            BrowserSession.user_id == user_id,
            BrowserSession.day == day,
        )
    ).one()
    total_seconds = sum(_usage_seconds(row) for row in usage)
    total_opens = sum(max(0, row.opens or 0) for row in usage)
    domains: dict[str, dict] = {}
    for row in usage:
        bucket = domains.setdefault(
            row.domain,
            {
                "domain": row.domain,
                "label": row.label,
                "category": row.category,
                "seconds": 0,
                "opens": 0,
            },
        )
        bucket["seconds"] += _usage_seconds(row)
        bucket["opens"] += max(0, row.opens or 0)
        bucket["label"] = row.label
        bucket["category"] = row.category
    sites = [
        {
            "domain": bucket["domain"],
            "label": bucket["label"],
            "category": bucket["category"],
            "seconds": bucket["seconds"],
            "minutes": round_half_up(bucket["seconds"] / 60),
            "opens": bucket["opens"],
        }
        for bucket in sorted(
            domains.values(), key=lambda item: (-item["seconds"], item["domain"])
        )[:8]
    ]
    return {
        "day": day.isoformat(),
        "total_seconds": total_seconds,
        "total_minutes": round_half_up(total_seconds / 60),
        "opens": total_opens,
        "sites": sites,
        "first_open": first_open.isoformat() if first_open else None,
        "last_close": last_close.isoformat() if last_close else None,
    }


@router.post("/ingest/browser")
def ingest_browser(
    payload: BrowserIngestPayload,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    """Receive the extension's full-day browser aggregate.

    The extension owns the day's aggregate, so a sync replaces that day's
    rows. Phone app usage lives in separate tables and is never touched.
    """
    user = require_device_user(request, db)
    user_id = user.id
    day = payload.day or client_today()
    if day > client_today() + timedelta(days=2) or day < client_today() - timedelta(
        days=90
    ):
        raise HTTPException(
            status_code=400,
            detail="Day is outside the allowed sync window",
        )
    browser = payload.browser.strip()[:40] or "Browser"
    # The authenticated header value: the device binding already verified it
    # matches this token, so it is safe to use as the bucket key.
    device = request_device_id(request)[:120]

    # Normalize first: www.example.com and example.com collapse into one row
    # (summing their time and opens so neither host is silently lost), and a
    # single device's calendar day is capped at 86,400 seconds (24h).
    site_map: dict[str, tuple[str, str, str, int, int, int]] = {}
    for site in payload.sites:
        domain = _clean_domain(site.domain)
        if not domain or _is_private_domain(domain):
            continue
        minutes = min(1440, site.minutes)
        seconds = (
            min(86_400, site.seconds)
            if site.seconds is not None
            else minutes * 60
        )
        opens = max(0, site.opens)
        label = _label(site)
        category = (site.category or "Browsing")[:60]
        prev = site_map.get(domain)
        if prev is not None:
            seconds = min(86_400, prev[4] + seconds)
            minutes = min(1440, round_half_up(seconds / 60))
            opens = min(1_000_000, prev[5] + opens)
        site_map[domain] = (domain, label, category, minutes, seconds, opens)
    sites = list(site_map.values())
    total_day_seconds = sum(item[4] for item in sites)
    if total_day_seconds > 86_400:
        scaled: list[tuple[str, str, str, int, int, int]] = []
        for domain, label, category, _minutes, seconds, opens in sites:
            capped_sec = int(seconds * 86_400 // total_day_seconds)
            capped_min = min(1440, round_half_up(capped_sec / 60))
            scaled.append(
                (domain, label, category, capped_min, capped_sec, opens)
            )
        sites = scaled

    # Always replace the day's rows, even for an empty site list, so a device
    # that clears its data does not leave stale sites on the dashboard.
    # One bucket per device: the optional browser-family field can be
    # omitted or toggled by consent, and replacing per-device prevents old
    # rows under a different family label from piling up.
    db.execute(
        delete(BrowserUsage).where(
            BrowserUsage.user_id == user_id,
            BrowserUsage.day == day,
            BrowserUsage.device == device,
        )
    )
    db.flush()
    for domain, label, category, minutes, seconds, opens in sites:
        db.add(
            BrowserUsage(
                user_id=user_id,
                day=day,
                browser=browser,
                device=device,
                domain=domain,
                label=label,
                category=category,
                minutes=minutes,
                seconds=seconds,
                opens=opens,
            )
        )

    session_count = 0
    day_start = datetime.combine(day, time.min)
    day_end = day_start + timedelta(days=1)
    if payload.sessions is not None:
        db.execute(
            delete(BrowserSession).where(
                BrowserSession.user_id == user_id,
                BrowserSession.day == day,
                BrowserSession.device == device,
            )
        )
        db.flush()
        for session in payload.sessions:
            domain = _clean_domain(session.domain)
            if (
                not domain
                or _is_private_domain(domain)
                or session.end <= session.start
                # Sessions are stored under `day` and drive first/last-open and
                # the hourly timeline; a timestamp from an unrelated era would
                # report nonsense ("first opened 1999") while still returning
                # 200. Allow only a one-day boundary (a session near midnight),
                # and require the interval to overlap the requested day.
                or abs((session.start.date() - day).days) > 1
                or abs((session.end.date() - day).days) > 1
                or session.start >= day_end
                or session.end <= day_start
            ):
                continue
            # Bound the stored span so a malformed client cannot make every
            # later hourly report slice a multi-year session.
            if session.end - session.start > timedelta(days=2):
                continue
            db.add(
                BrowserSession(
                    user_id=user_id,
                    day=day,
                    browser=browser,
                    device=device,
                    domain=domain,
                    label=_label_text(session.label, domain),
                    start=session.start,
                    end=session.end,
                    minutes=min(1440, session.minutes),
                    seconds=session.seconds,
                )
            )
            session_count += 1

    try:
        db.commit()
    except IntegrityError:
        # Two overlapping syncs for the same (user, day, device) — e.g. the
        # extension retrying a request it thinks timed out — can both pass
        # their DELETE then collide on the unique index at INSERT. Roll back
        # and tell the caller to retry; a later sync carries the same
        # aggregate and converges, instead of surfacing a 500.
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Concurrent sync for the same day; retry",
        )
    return {
        "ok": True,
        "day": day.isoformat(),
        "browser": browser,
        "sites": len(sites),
        "sessions": session_count,
        "summary": _day_summary(db, user_id, day),
    }


def _minute_of_day(value: datetime, day: date) -> int:
    # Clamp to the clock position inside ``day``: a session that crosses
    # midnight is stored under the day it started, so its start can fall on
    # the previous day (minute 0) and its end on the next day (minute 1440).
    if value.date() < day:
        return 0
    if value.date() > day:
        return 1440
    return min(1440, max(0, value.hour * 60 + value.minute))


def _clock(minutes: int) -> str:
    value = max(0, min(1439, minutes))
    return f"{value // 60:02d}:{value % 60:02d}"


def _empty_report(
    days: int, start: date, today: date, domain: str | None = None
) -> dict:
    return {
        "package": f"web:{domain}" if domain else "all",
        "app_name": domain or "Browser",
        "category": "Browser",
        "days": days,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "today": today.isoformat(),
        "has_data": False,
        "summary": {
            "total_minutes": 0,
            "sessions_total_minutes": 0,
            "daily_avg_minutes": 0,
            "active_daily_avg_minutes": 0,
            "share_of_screen_pct": 100,
            "previous_total_minutes": 0,
            "previous_daily_avg_minutes": 0,
            "change_pct": None,
            "best_day": None,
            "opens": 0,
            "touches": 0,
            "reels": 0,
            "avg_session_minutes": 0,
            "longest_session_minutes": 0,
            "session_count": 0,
            "last_closed": None,
            "first_opened": None,
            "active_days": 0,
            "sessions_per_day": 0,
            "avg_first_open": None,
            "avg_last_close": None,
            "avg_first_open_minute": None,
            "avg_last_close_minute": None,
            "peak_hour": None,
            "apps": 0,
        },
        "daily": [
            {
                "date": (start + timedelta(days=offset)).isoformat(),
                "label": (start + timedelta(days=offset)).strftime("%b %d"),
                "minutes": 0,
                "opens": 0,
                "first_open": None,
                "last_close": None,
                "first_open_minute": None,
                "last_close_minute": None,
            }
            for offset in range(days)
        ],
        "hourly": [
            {"hour": hour, "minutes": 0, "opens": 0} for hour in range(24)
        ],
        "weekdays": [
            {"day": label, "minutes": 0, "opens": 0} for label in WEEKDAYS
        ],
        "durations": [
            {"label": label, "count": 0} for label in DURATION_LABELS
        ],
        "domains": [],
        "categories": [],
        "sessions": [],
        "timeline": [],
        "timeline_days": min(14, days),
    }


@router.get("/browser")
def browser_report(
    days: int = Query(30, ge=1, le=366),
    domain: str | None = Query(default=None, max_length=180),
    light: bool = Query(
        default=False,
        description="Skip the previous-period query for the home map.",
    ),
    exclude_today: bool = Query(default=False),
) -> dict:
    if domain is not None and "\x00" in domain:
        raise HTTPException(
            status_code=422, detail="Domain cannot contain NUL bytes"
        )
    actual_today = client_today()
    today = actual_today - timedelta(days=1) if exclude_today else actual_today
    start = today - timedelta(days=days - 1)
    previous_start = start - timedelta(days=days)
    previous_end = start - timedelta(days=1)

    only_domain = _clean_domain(domain) if domain else None

    usage_stmt = (
        select(BrowserUsage)
        .where(
            BrowserUsage.day >= start,
            BrowserUsage.day <= today,
        )
        .order_by(BrowserUsage.day.asc())
    )
    sessions_stmt = select(BrowserSession).where(
        BrowserSession.day >= start,
        BrowserSession.day <= today,
    )
    previous_stmt = select(BrowserUsage).where(
        BrowserUsage.day >= previous_start,
        BrowserUsage.day <= previous_end,
    )

    if light:
        profile, usage, sessions = gather(
            lambda session: ensure_profile(session),
            lambda session: session.scalars(usage_stmt).all(),
            lambda session: session.scalars(sessions_stmt).all(),
        )
        previous_usage = []
    else:
        profile, usage, sessions, previous_usage = gather(
            lambda session: ensure_profile(session),
            lambda session: session.scalars(usage_stmt).all(),
            lambda session: session.scalars(sessions_stmt).all(),
            lambda session: session.scalars(previous_stmt).all(),
        )

    if only_domain:
        usage = [row for row in usage if row.domain == only_domain]
        sessions = [row for row in sessions if row.domain == only_domain]
        previous_usage = [
            row for row in previous_usage if row.domain == only_domain
        ]

    def active_history_days() -> set[date]:
        # Every distinct day (≤ today) with recorded browser activity, honoring
        # the domain filter. Streaks must reflect the whole history, not just
        # the requested window, so an idle "today" (a days=1 report) does not
        # zero a live streak in the Home widget. Uses a DISTINCT day query
        # rather than materialising all usage/session rows into ORM objects.
        stmt = select(BrowserUsage.day).where(
            BrowserUsage.day <= today,
            (BrowserUsage.seconds > 0)
            | (BrowserUsage.seconds.is_(None) & (BrowserUsage.minutes > 0))
            | (BrowserUsage.opens > 0),
        )
        if only_domain:
            stmt = stmt.where(BrowserUsage.domain == only_domain)
        sess = select(BrowserSession.day).where(BrowserSession.day <= today)
        if only_domain:
            sess = sess.where(BrowserSession.domain == only_domain)
        with SessionLocal() as session:
            day_set = set(session.scalars(stmt.distinct()).all())
            day_set.update(session.scalars(sess.distinct()).all())
        return day_set

    if not usage and not sessions:
        empty = _empty_report(days, start, today, only_domain)
        empty["today"] = actual_today.isoformat()
        empty["end"] = today.isoformat()
        prev_seconds = sum(_usage_seconds(row) for row in previous_usage)
        empty["summary"]["previous_total_minutes"] = round_half_up(prev_seconds / 60)
        empty["summary"]["previous_daily_avg_minutes"] = (
            round_half_up(prev_seconds / (60 * days)) if days else 0
        )
        if prev_seconds > 0:
            empty["summary"]["change_pct"] = -100
        empty["patterns"] = build_patterns(
            start=start,
            today=today,
            days=days,
            daily_minutes={},
            daily_focus={},
            hourly_minutes={},
            sessions=[],
            budget_minutes=profile.screen_budget if profile else 240,
            focus_goal_minutes=profile.daily_focus_goal if profile else 150,
            late_start=profile.late_night_start if profile else 22,
            late_end=profile.late_night_end if profile else 6,
            week_start=profile.week_start if profile else 0,
            all_active_days=active_history_days(),
        )
        return empty

    usage_by_day: dict[date, dict] = defaultdict(lambda: {"seconds": 0, "opens": 0})
    for row in usage:
        usage_by_day[row.day]["seconds"] += _usage_seconds(row)
        usage_by_day[row.day]["opens"] += row.opens

    sessions_by_day: dict[date, list[BrowserSession]] = defaultdict(list)
    for session in sessions:
        sessions_by_day[session.day].append(session)

    daily = []
    for offset in range(days):
        day = start + timedelta(days=offset)
        row = usage_by_day.get(day)
        day_sessions = sessions_by_day.get(day, [])
        first_open = min((item.start for item in day_sessions), default=None)
        last_close = max((item.end for item in day_sessions), default=None)
        daily.append(
            {
                "date": day.isoformat(),
                "label": day.strftime("%b %d"),
                "minutes": round_half_up(row["seconds"] / 60) if row else 0,
                "opens": row["opens"] if row else 0,
                "first_open": first_open.isoformat() if first_open else None,
                "last_close": last_close.isoformat() if last_close else None,
                "first_open_minute": (
                    _minute_of_day(first_open, day) if first_open else None
                ),
                "last_close_minute": (
                    _minute_of_day(last_close, day) if last_close else None
                ),
            }
        )

    hourly_minutes = [0] * 24
    hourly_opens = [0] * 24
    for session in sessions:
        open_minute = _minute_of_day(session.start, session.day)
        hourly_opens[min(23, open_minute // 60)] += 1
        # Use the shared hour slicer so a visit crossing an hour boundary on
        # a non-zero second offset keeps its whole-minute total. A spillover
        # slice outside the selected window must not leak into its hours.
        for slice_day, hour, minutes in hour_slices(
            session.start, session.end
        ):
            if start <= slice_day <= today:
                hourly_minutes[hour] += minutes

    hourly = [
        {"hour": hour, "minutes": hourly_minutes[hour], "opens": hourly_opens[hour]}
        for hour in range(24)
    ]

    weekday_seconds = [0] * 7
    weekday_opens = [0] * 7
    for row in usage:
        weekday_seconds[row.day.weekday()] += _usage_seconds(row)
        weekday_opens[row.day.weekday()] += row.opens

    weekdays = [
        {
            "day": WEEKDAYS[index],
            "minutes": round_half_up(weekday_seconds[index] / 60),
            "opens": weekday_opens[index],
        }
        for index in range(7)
    ]

    buckets = [0] * len(DURATION_LABELS)
    for session in sessions:
        minutes = _session_minutes(session)
        if minutes < 1:
            index = 0
        elif minutes <= 5:
            index = 1
        elif minutes <= 15:
            index = 2
        elif minutes <= 30:
            index = 3
        elif minutes <= 60:
            index = 4
        else:
            index = 5
        buckets[index] += 1

    durations = [
        {"label": label, "count": buckets[index]}
        for index, label in enumerate(DURATION_LABELS)
    ]

    domains_map: dict[str, dict] = {}
    for row in usage:
        bucket = domains_map.setdefault(
            row.domain,
            {
                "domain": row.domain,
                "label": row.label,
                "category": row.category,
                "seconds": 0,
                "opens": 0,
                "days": set(),
            },
        )
        bucket["seconds"] += _usage_seconds(row)
        bucket["opens"] += row.opens
        bucket["days"].add(row.day)
        bucket["label"] = row.label
        bucket["category"] = row.category

    previous_domains: dict[str, int] = defaultdict(int)
    for row in previous_usage:
        previous_domains[row.domain] += _usage_seconds(row)

    sessions_by_domain: dict[str, list[BrowserSession]] = defaultdict(list)
    for session in sessions:
        sessions_by_domain[session.domain].append(session)

    active_days = len({row.day for row in usage} | {row.day for row in sessions})
    day_denom = max(1, active_days)
    total_seconds = sum(_usage_seconds(row) for row in usage)
    total_minutes = round_half_up(total_seconds / 60)
    total_opens = sum(row.opens for row in usage)

    domains = []
    domain_seconds: dict[str, int] = {}
    for bucket in domains_map.values():
        days_used = len(bucket["days"])
        domain_sessions = sessions_by_domain.get(bucket["domain"], [])
        session_minutes = [
            _session_minutes(item) for item in domain_sessions
        ]
        previous_seconds = previous_domains.get(bucket["domain"], 0)
        previous_minutes = round_half_up(previous_seconds / 60)
        last_used = max(bucket["days"]) if bucket["days"] else None
        bucket_seconds = bucket["seconds"]
        domain_seconds[bucket["domain"]] = bucket_seconds
        domains.append(
            {
                "domain": bucket["domain"],
                "label": bucket["label"],
                "category": bucket["category"],
                "minutes": round_half_up(bucket_seconds / 60),
                "previous_minutes": previous_minutes,
                "change_pct": round_half_up(
                    (bucket_seconds - previous_seconds)
                    / max(1, previous_seconds)
                    * 100
                )
                if previous_seconds > 0
                else None,
                "avg_minutes": round_half_up(bucket_seconds / (60 * day_denom)),
                "opens": bucket["opens"],
                "avg_opens": round_half_up(bucket["opens"] / day_denom),
                "active_days": days_used,
                "share_pct": round_half_up(
                    bucket_seconds / max(1, total_seconds) * 100
                ),
                "last_used": last_used.isoformat() if last_used else None,
                "days_since_last": (today - last_used).days if last_used else None,
                "active_streak": current_streak(bucket["days"], today),
                "longest_streak": longest_streak(bucket["days"]),
                "session_count": len(domain_sessions),
                "avg_session_minutes": round_half_up(
                    sum(session_minutes) / len(session_minutes)
                )
                if session_minutes
                else 0,
                "longest_session_minutes": round_half_up(max(session_minutes))
                if session_minutes
                else 0,
                "sessions_per_active_day": round_half_up(
                    len(domain_sessions) / max(1, days_used), 1
                ),
            }
        )
    domains.sort(key=lambda item: item["minutes"], reverse=True)

    categories_map: dict[str, dict] = {}
    for domain in domains:
        category = domain["category"] or "Browsing"
        bucket = categories_map.setdefault(
            category,
            {
                "category": category,
                "seconds": 0,
                "total_opens": 0,
                "domains": [],
            },
        )
        bucket["seconds"] += domain_seconds.get(domain["domain"], 0)
        bucket["total_opens"] += domain["opens"]
        bucket["domains"].append(domain)

    categories = []
    for bucket in categories_map.values():
        categories.append(
            {
                "category": bucket["category"],
                "total_minutes": round_half_up(bucket["seconds"] / 60),
                "avg_minutes": round_half_up(bucket["seconds"] / (60 * day_denom)),
                "share_pct": round_half_up(
                    bucket["seconds"] / max(1, total_seconds) * 100
                ),
                "total_opens": bucket["total_opens"],
                "avg_opens": round_half_up(bucket["total_opens"] / day_denom),
                "domains": bucket["domains"],
            }
        )
    categories.sort(key=lambda item: item["total_minutes"], reverse=True)

    session_minutes = [
        _session_minutes(session) for session in sessions
    ]
    peak_hour = (
        max(range(24), key=lambda hour: hourly_minutes[hour])
        if sessions and max(hourly_minutes) > 0
        else None
    )
    first_opened = min((session.start for session in sessions), default=None)
    last_closed = max((session.end for session in sessions), default=None)

    day_first_opens = [
        min(_minute_of_day(item.start, day) for item in rows)
        for day, rows in sessions_by_day.items()
        if rows
    ]
    day_last_closes = [
        max(
            _minute_of_day(item.end, item.day) for item in rows
        )
        for rows in sessions_by_day.values()
        if rows
    ]
    avg_first_open = (
        round_half_up(sum(day_first_opens) / len(day_first_opens))
        if day_first_opens
        else None
    )
    avg_last_close = (
        round_half_up(sum(day_last_closes) / len(day_last_closes))
        if day_last_closes
        else None
    )

    previous_seconds = sum(_usage_seconds(row) for row in previous_usage)
    previous_total = round_half_up(previous_seconds / 60)
    current_daily_avg = total_seconds / days if days else 0
    previous_daily_avg = previous_seconds / days if days else 0
    change_pct = (
        round_half_up((current_daily_avg - previous_daily_avg) / previous_daily_avg * 100)
        if previous_daily_avg > 0
        else None
    )
    best_day = max(daily, key=lambda item: item["minutes"], default=None)
    if best_day is not None and best_day["minutes"] <= 0:
        best_day = None

    recent = sorted(sessions, key=lambda item: item.start, reverse=True)[:12]
    timeline_days = min(14, days)
    timeline_start = max(start, today - timedelta(days=timeline_days - 1))
    timeline = []
    cursor = today
    while cursor >= timeline_start:
        day_sessions = sorted(
            sessions_by_day.get(cursor, []), key=lambda item: item.start
        )
        timeline.append(
            {
                "date": cursor.isoformat(),
                "label": cursor.strftime("%b %d"),
                "weekday": cursor.strftime("%a"),
                "total_minutes": round_half_up(
                    sum(_session_minutes(item) for item in day_sessions)
                ),
                "sessions": [
                    {
                        "start": item.start.isoformat(),
                        "end": item.end.isoformat(),
                        "minutes": item.minutes,
                        "seconds": item.seconds,
                        "app_name": item.domain,
                        "package": f"web:{item.domain}",
                        "start_minute": _minute_of_day(item.start, cursor),
                        "end_minute": min(
                            1440,
                            max(
                                _minute_of_day(item.start, cursor) + 1,
                                _minute_of_day(item.end, cursor),
                            ),
                        ),
                    }
                    for item in day_sessions
                ],
            }
        )
        cursor -= timedelta(days=1)

    # Streaks use the whole active-day history (shared helper), not just this
    # window, so the empty and non-empty paths agree.
    active_days_history = active_history_days()

    patterns = build_patterns(
        start=start,
        today=today,
        days=days,
        daily_minutes={
            date.fromisoformat(row["date"]): row["minutes"] for row in daily
        },
        sessions=[
            (session.day, session.start, session.end, session.minutes)
            for session in sessions
        ],
        budget_minutes=profile.screen_budget if profile else 240,
        focus_goal_minutes=profile.daily_focus_goal if profile else 150,
        late_start=profile.late_night_start if profile else 22,
        late_end=profile.late_night_end if profile else 6,
        week_start=profile.week_start if profile else 0,
        all_active_days=active_days_history,
    )

    return {
        "package": f"web:{only_domain}" if only_domain else "all",
        "app_name": (
            domains[0]["label"]
            if only_domain and domains
            else ("Browser" if not only_domain else only_domain)
        ),
        "category": (
            domains[0]["category"]
            if only_domain and domains
            else "Browser"
        ),
        "days": days,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "today": actual_today.isoformat(),
        "has_data": True,
        "summary": {
            "total_minutes": total_minutes,
            "sessions_total_minutes": round_half_up(
                sum(_session_minutes(session) for session in sessions)
            ),
            "daily_avg_minutes": round_half_up(total_seconds / (60 * days))
            if days
            else 0,
            "active_daily_avg_minutes": round_half_up(
                total_seconds / (60 * day_denom)
            ),
            "share_of_screen_pct": 100,
            "previous_total_minutes": previous_total,
            "previous_daily_avg_minutes": round_half_up(
                previous_seconds / (60 * days)
            )
            if days
            else 0,
            "change_pct": change_pct,
            "best_day": {
                "date": best_day["date"],
                "label": best_day["label"],
                "minutes": best_day["minutes"],
            }
            if best_day
            else None,
            "opens": total_opens,
            "touches": 0,
            "reels": 0,
            "avg_session_minutes": round_half_up(
                sum(session_minutes) / len(session_minutes)
            )
            if session_minutes
            else 0,
            "longest_session_minutes": round_half_up(max(session_minutes))
            if session_minutes
            else 0,
            "session_count": len(sessions),
            "last_closed": last_closed.isoformat() if last_closed else None,
            "first_opened": first_opened.isoformat() if first_opened else None,
            "active_days": active_days,
            "sessions_per_day": round_half_up(len(sessions) / day_denom, 1),
            "avg_first_open": _clock(avg_first_open)
            if avg_first_open is not None
            else None,
            "avg_last_close": _clock(avg_last_close)
            if avg_last_close is not None
            else None,
            "avg_first_open_minute": avg_first_open,
            "avg_last_close_minute": avg_last_close,
            "peak_hour": peak_hour,
            "apps": len(domains),
        },
        "daily": daily,
        "hourly": hourly,
        "weekdays": weekdays,
        "durations": durations,
        "patterns": patterns,
        "domains": domains,
        "categories": categories,
        "sessions": [
            {
                "start": session.start.isoformat(),
                "end": session.end.isoformat(),
                "minutes": session.minutes,
                "seconds": session.seconds,
                "app_name": session.domain,
            }
            for session in recent
        ],
        "timeline": timeline,
        "timeline_days": timeline_days,
    }
