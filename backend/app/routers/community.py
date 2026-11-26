from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import CommunityPost, DailyStat, Member, Profile

router = APIRouter(prefix="/api", tags=["community"])

TAGS = ("Focus", "Wins", "Habits", "Reset", "Rest")


class PostCreate(BaseModel):
    body: str = Field(min_length=1, max_length=500)
    tag: str = Field(default="Focus", max_length=40)


def _post_payload(post: CommunityPost) -> dict:
    return {
        "id": post.id,
        "author": post.author,
        "handle": post.handle,
        "initials": post.initials,
        "body": post.body,
        "tag": post.tag,
        "likes": post.likes,
        "cheered": post.cheered,
        "is_you": post.is_you,
        "created_at": post.created_at.isoformat(),
    }


@router.get("/community")
def community(db: Session = Depends(get_db)) -> dict:
    today = date.today()
    year_start = date(today.year, 1, 1)
    focus_hours = round(
        sum(
            row.focus_minutes
            for row in db.scalars(
                select(DailyStat).where(
                    DailyStat.day >= year_start, DailyStat.day <= today
                )
            ).all()
        )
        / 60
    )

    profile = db.get(Profile, 1) or Profile(name="You", handle="you")
    members = db.scalars(select(Member).order_by(Member.focus_hours.desc())).all()
    leaderboard = [
        {
            "name": member.name,
            "handle": member.handle,
            "initials": member.initials,
            "focus_hours": member.focus_hours,
            "streak": member.streak,
            "is_you": False,
        }
        for member in members
    ]
    leaderboard.append(
        {
            "name": profile.name,
            "handle": profile.handle,
            "initials": "Y",
            "focus_hours": focus_hours,
            "streak": 5,
            "is_you": True,
        }
    )
    leaderboard.sort(key=lambda item: item["focus_hours"], reverse=True)

    posts = db.scalars(
        select(CommunityPost).order_by(CommunityPost.created_at.desc()).limit(40)
    ).all()

    return {
        "posts": [_post_payload(post) for post in posts],
        "leaderboard": leaderboard,
        "tags": list(TAGS),
        "stats": {
            "focus_hours": focus_hours,
            "streak": 5,
            "posts": len(posts),
        },
    }


@router.post("/community/posts", status_code=201)
def create_post(payload: PostCreate, db: Session = Depends(get_db)) -> dict:
    post = CommunityPost(
        author="You",
        handle="you",
        initials="Y",
        body=payload.body.strip(),
        tag=payload.tag if payload.tag in TAGS else "Focus",
        is_you=True,
    )
    db.add(post)
    db.commit()
    db.refresh(post)
    return _post_payload(post)


@router.post("/community/posts/{post_id}/cheer")
def cheer(post_id: int, db: Session = Depends(get_db)) -> dict:
    post = db.get(CommunityPost, post_id)
    if post is None:
        raise HTTPException(status_code=404, detail="Post not found")
    if post.cheered:
        post.likes = max(0, post.likes - 1)
        post.cheered = False
    else:
        post.likes += 1
        post.cheered = True
    db.commit()
    return _post_payload(post)
