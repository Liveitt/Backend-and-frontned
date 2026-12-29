from datetime import date, datetime, time, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, field_validator
from sqlalchemy import case, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.validation import NoNulModel

from ..database import gather, get_db
from ..focus_split import focus_session_daily
from ..models import DailyStat, DayPlan, FocusSession, Goal
from ..scope import current_user_id
from ..scoring import focus_score
from ..seed import DEFAULT_INTENTION
from ..timeutil import client_today, local_naive, utcnow

router = APIRouter(prefix="/api", tags=["today"])


class GoalCreate(NoNulModel):
    title: str = Field(min_length=1, max_length=240)
    category: str = Field(default="Work", max_length=40)
    day: Optional[date] = None


class GoalUpdate(NoNulModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=240)
    category: Optional[str] = Field(default=None, max_length=40)
    done: Optional[bool] = None


class IntentionUpdate(NoNulModel):
    text: str = Field(default="", max_length=280)
    day: Optional[date] = None


class SessionCreate(NoNulModel):
    minutes: int = Field(default=25, ge=1, le=240)
    label: str = Field(default="Deep work", max_length=120)
    # Client-local wall-clock start (no offset). Falls back to the
    # client-local date with the server's clock time for older clients.
    started_at: datetime | None = None

    @field_validator("started_at")
    @classmethod
    def _local_time(cls, value: datetime | None) -> datetime | None:
        return local_naive(value) if value is not None else None


def _goals_for(db: Session, day: date) -> list[Goal]:
    return db.scalars(
        select(Goal).where(Goal.day == day).order_by(Goal.position, Goal.id)
    ).all()


def _plan_for(db: Session, day: date) -> DayPlan:
    plan = db.scalar(select(DayPlan).where(DayPlan.day == day))
    if plan is None:
        plan = DayPlan(
            user_id=current_user_id(),
            day=day,
            intention=DEFAULT_INTENTION,
        )
        db.add(plan)
        try:
            db.commit()
        except IntegrityError:
            # Another tab created the same day's plan first.
            db.rollback()
            plan = db.scalar(select(DayPlan).where(DayPlan.day == day))
            if plan is None:
                raise
        else:
            db.refresh(plan)
    return plan


def _goal_payload(goal: Goal) -> dict:
    return {
        "id": goal.public_id,
        "title": goal.title,
        "category": goal.category,
        "done": goal.done,
        "position": goal.position,
    }


def _bundle_payload(
    day: date,
    goals: list[Goal],
    plan: DayPlan | None,
    stat: DailyStat | None,
) -> dict:
    intention = plan.intention if plan is not None else DEFAULT_INTENTION
    done = sum(1 for goal in goals if goal.done)
    return {
        "date": day.isoformat(),
        "intention": intention,
        "goals": [_goal_payload(goal) for goal in goals],
        "progress": {"done": done, "total": len(goals)},
        "focus_minutes": stat.focus_minutes if stat else 0,
        "screen_minutes": stat.screen_minutes if stat else 0,
        "score": stat.score if stat else 0,
        "reels": stat.reels if stat else 0,
    }


def _bundle(db: Session, day: date) -> dict:
    goals = _goals_for(db, day)
    # Read-only: a GET must not commit a row, and the day parameter is
    # client-controlled (a cross-site GET carries the session cookie, so
    # an unauthenticated-by-CSRF caller could otherwise create an
    # unbounded number of plan rows for arbitrary dates). Writes create
    # the plan through _plan_for when they actually need one.
    plan = db.scalar(select(DayPlan).where(DayPlan.day == day))
    stat = db.scalar(select(DailyStat).where(DailyStat.day == day))
    return _bundle_payload(day, goals, plan, stat)


@router.get("/goals")
def get_goals(day: Optional[date] = None) -> dict:
    target = day or client_today()
    goals, plan, stat = gather(
        lambda session: _goals_for(session, target),
        lambda session: session.scalar(
            select(DayPlan).where(DayPlan.day == target)
        ),
        lambda session: session.scalar(
            select(DailyStat).where(DailyStat.day == target)
        ),
    )
    return _bundle_payload(target, goals, plan, stat)


@router.post("/goals", status_code=201)
def create_goal(payload: GoalCreate, db: Session = Depends(get_db)) -> dict:
    day = payload.day or client_today()
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="Goal title cannot be empty")
    existing = _goals_for(db, day)
    # Count is not a safe position after a delete (2 goals can both sit at 2).
    # Appending after the highest position keeps the order stable.
    position = max((goal.position for goal in existing), default=-1) + 1
    goal = Goal(
        user_id=current_user_id(),
        day=day,
        title=title,
        category=payload.category.strip() or "Work",
        position=position,
    )
    db.add(goal)
    db.commit()
    db.refresh(goal)
    return _goal_payload(goal)


@router.patch("/goals/{goal_id}")
def update_goal(goal_id: str, payload: GoalUpdate, db: Session = Depends(get_db)) -> dict:
    if "\x00" in goal_id:
        raise HTTPException(
            status_code=422, detail="Goal id cannot contain NUL bytes"
        )
    # Scope by owner in the query itself. The global loader criteria already
    # filters UserOwned selects, but an explicit predicate keeps this endpoint
    # safe even if that hook is ever changed or bypassed.
    goal = db.scalar(
        select(Goal).where(
            Goal.public_id == goal_id, Goal.user_id == current_user_id()
        )
    )
    if goal is None:
        raise HTTPException(status_code=404, detail="Goal not found")
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("title") is not None:
        changes["title"] = changes["title"].strip()
        if not changes["title"]:
            raise HTTPException(
                status_code=422, detail="Goal title cannot be empty"
            )
    if changes.get("category") is not None:
        changes["category"] = changes["category"].strip() or "Today"
    for key, value in changes.items():
        if value is not None:
            setattr(goal, key, value)
    db.commit()
    db.refresh(goal)
    return _goal_payload(goal)


@router.delete("/goals/{goal_id}", status_code=204)
def delete_goal(goal_id: str, db: Session = Depends(get_db)) -> None:
    if "\x00" in goal_id:
        raise HTTPException(
            status_code=422, detail="Goal id cannot contain NUL bytes"
        )
    goal = db.scalar(
        select(Goal).where(
            Goal.public_id == goal_id, Goal.user_id == current_user_id()
        )
    )
    if goal is None:
        raise HTTPException(status_code=404, detail="Goal not found")
    db.delete(goal)
    db.commit()


@router.post("/goals/carry-over")
def carry_over_goals(db: Session = Depends(get_db)) -> dict:
    """Copy unfinished goals from the most recent planned day into today.

    This is the one-tap way to bring forward the work you did not finish,
    without deleting or re-typing anything. Titles already on today's list
    are skipped so repeated taps stay safe.
    """
    today = client_today()
    earliest = today - timedelta(days=7)
    previous_day = db.scalar(
        select(Goal.day)
        .where(Goal.day < today, Goal.day >= earliest, Goal.done.is_(False))
        .order_by(Goal.day.desc())
        .limit(1)
    )
    copied = 0
    if previous_day is not None:
        today_goals = _goals_for(db, today)
        existing = {goal.title.strip().lower() for goal in today_goals}
        unfinished = db.scalars(
            select(Goal)
            .where(Goal.day == previous_day, Goal.done.is_(False))
            .order_by(Goal.position, Goal.id)
        ).all()
        position = max((goal.position for goal in today_goals), default=-1) + 1
        for goal in unfinished:
            key = goal.title.strip().lower()
            if not key or key in existing:
                continue
            db.add(
                Goal(
                    user_id=current_user_id(),
                    day=today,
                    title=goal.title,
                    category=goal.category,
                    position=position,
                )
            )
            existing.add(key)
            position += 1
            copied += 1
        db.commit()

    payload = _bundle(db, today)
    payload["copied"] = copied
    payload["source_day"] = previous_day.isoformat() if previous_day else None
    return payload


@router.put("/intention")
def update_intention(payload: IntentionUpdate, db: Session = Depends(get_db)) -> dict:
    day = payload.day or client_today()
    plan = _plan_for(db, day)
    plan.intention = payload.text.strip()
    db.commit()
    return {"date": day.isoformat(), "intention": plan.intention}


@router.post("/focus-sessions", status_code=201)
def log_session(payload: SessionCreate, db: Session = Depends(get_db)) -> dict:
    minutes = int(payload.minutes or 0)
    # An undated completion represents a block that just finished today, not
    # one starting now and spilling into tomorrow past midnight.
    day_anchor = client_today()
    fallback_end = datetime.combine(
        day_anchor, utcnow().time().replace(microsecond=0)
    )
    fallback_start = max(
        datetime.combine(day_anchor, time.min),
        fallback_end - timedelta(minutes=minutes),
    )
    started_at = payload.started_at or fallback_start
    # Credit the session to the day it actually started, so DailyStat and
    # FocusSession never disagree around local midnight.
    today = started_at.date()
    # Mirror the ingest endpoints' day window: a bugged client must not be
    # able to write phantom DailyStat rows across the epoch (which pollute
    # /export and the unbounded focus_days streak set) with a wild
    # started_at. Client-local started_at shares its basis with client_today.
    if abs((today - day_anchor).days) > 2:
        raise HTTPException(
            status_code=400,
            detail="Session start is outside the allowed window",
        )
    user_id = current_user_id()

    def get_or_create_stat(day: date) -> DailyStat:
        existing = db.scalar(select(DailyStat).where(DailyStat.day == day))
        if existing is not None:
            return existing
        created = DailyStat(
            user_id=user_id,
            day=day,
            focus_minutes=0,
            screen_minutes=0,
            focus_app_minutes=0,
            raw_screen_minutes=0,
            distractions=0,
            reels=0,
            touches=0,
            opens=0,
        )
        db.add(created)
        try:
            db.commit()
        except IntegrityError:
            # The phone's first sync of the day can create this row concurrently.
            db.rollback()
            existing = db.scalar(select(DailyStat).where(DailyStat.day == day))
            if existing is None:
                raise
            return existing
        db.refresh(created)
        return created

    # A block that runs past local midnight belongs to BOTH days, in the
    # same day/hour split the reports use (see focus_split.hour_slices), so
    # the number shown right after finishing never drifts on recompute.
    parts = focus_session_daily(started_at, minutes)
    # Ensure every affected day's DailyStat row exists before running the
    # atomic increments below: get_or_create_stat commits/rolls back on a
    # concurrent-insert race, which would otherwise roll back an earlier
    # day's uncommitted increment on a cross-midnight block.
    touched: dict[date, DailyStat] = {
        stat_day: get_or_create_stat(stat_day)
        for stat_day, add_minutes in sorted(parts.items())
        if add_minutes > 0
    }
    for stat_day, add_minutes in sorted(parts.items()):
        if add_minutes <= 0:
            continue
        row = touched[stat_day]
        # Atomic increment, capped at a full day: two focus blocks finishing
        # together must not lose one, and manual focus on top of all-day phone
        # focus must not push the stored total past 1440.
        capped = case(
            (
                DailyStat.focus_minutes + add_minutes > 1440,
                1440,
            ),
            else_=DailyStat.focus_minutes + add_minutes,
        )
        db.execute(
            update(DailyStat)
            .where(DailyStat.id == row.id)
            .values(focus_minutes=capped)
        )
    db.flush()
    for row in touched.values():
        db.refresh(row)
        row.score = focus_score(
            row.focus_minutes or 0,
            row.screen_minutes or 0,
            row.distractions or 0,
        )
    stat = touched.get(today)
    if stat is None:
        # A 1-minute session starting at 23:59:01..23:59:59 assigns its whole
        # minute to the next day; use that updated stat instead of calling
        # get_or_create_stat() (whose commit/rollback would clobber uncommitted
        # updates above and create a phantom 0-minute row).
        stat = touched[min(touched)] if touched else get_or_create_stat(today)
    session = FocusSession(
        user_id=user_id,
        label=payload.label,
        minutes=minutes,
        started_at=started_at,
    )
    db.add(session)
    db.commit()
    db.refresh(stat)
    db.refresh(session)
    return {
        "id": session.public_id,
        "label": session.label,
        "minutes": session.minutes,
        "focus_minutes": stat.focus_minutes,
        "score": stat.score,
    }
