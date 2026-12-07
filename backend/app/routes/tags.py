from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.db import ensure_utc, get_db
from app.models.tag import TAG_PALETTE, Tag
from app.models.transaction import Transaction, TransactionTag
from app.models.user import User
from app.services.normalize import normalize_text

router = APIRouter(prefix="/tags", tags=["tags"])


class TagOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    color: str
    is_archived: bool
    created_at: datetime

    @classmethod
    def from_orm_tag(cls, tag: Tag) -> "TagOut":
        return cls(
            id=tag.id,
            name=tag.name,
            color=tag.color,
            is_archived=tag.is_archived,
            created_at=ensure_utc(tag.created_at),
        )


class TagCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    color: str | None = None


class TagUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    color: str | None = None
    is_archived: bool | None = None


class DeleteStatusResponse(BaseModel):
    status: str
    id: int


def _normalize_and_validate_name(raw_name: str) -> str:
    clean = normalize_text(raw_name)
    if not clean:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Tag name cannot be empty",
        )
    if len(clean) > 64:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Tag name must be at most 64 characters",
        )
    return clean


def _validate_palette_color(color: str) -> str:
    clean = color.strip().lower()
    if clean not in TAG_PALETTE:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Tag color must belong to the fixed palette",
        )
    return clean


def _get_user_tag(db: Session, user_id: int, tag_id: int) -> Tag:
    tag = db.scalar(select(Tag).where(Tag.id == tag_id, Tag.user_id == user_id))
    if tag is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tag not found")
    return tag


@router.get("/palette", response_model=list[str])
def get_tag_palette() -> list[str]:
    """Return the fixed palette of allowed tag colors."""
    return list(TAG_PALETTE)


@router.get("", response_model=list[TagOut])
def list_tags(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    include_archived: Annotated[bool, Query()] = False,
) -> list[TagOut]:
    """List tags belonging to the current user."""
    stmt = select(Tag).where(Tag.user_id == current_user.id)
    if not include_archived:
        stmt = stmt.where(Tag.is_archived.is_(False))
    stmt = stmt.order_by(Tag.is_archived.asc(), Tag.name.asc())
    tags = db.scalars(stmt).all()
    return [TagOut.from_orm_tag(tag) for tag in tags]


@router.post("", response_model=TagOut, status_code=status.HTTP_201_CREATED)
def create_tag(
    payload: TagCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> TagOut:
    """Create a new tag with a unique normalized name per user."""
    clean_name = _normalize_and_validate_name(payload.name)

    existing = db.scalar(select(Tag).where(Tag.user_id == current_user.id, Tag.name == clean_name))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A tag with this name already exists",
        )

    if payload.color is not None:
        color = _validate_palette_color(payload.color)
    else:
        existing_count = db.scalar(
            select(func.count()).select_from(Tag).where(Tag.user_id == current_user.id)
        )
        color = TAG_PALETTE[(existing_count or 0) % len(TAG_PALETTE)]

    tag = Tag(user_id=current_user.id, name=clean_name, color=color, is_archived=False)
    db.add(tag)
    db.commit()
    db.refresh(tag)
    return TagOut.from_orm_tag(tag)


@router.patch("/{tag_id}", response_model=TagOut)
def update_tag(
    tag_id: int,
    payload: TagUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> TagOut:
    """Update a tag's name, color, or archive state."""
    tag = _get_user_tag(db, current_user.id, tag_id)

    if payload.name is not None:
        clean_name = _normalize_and_validate_name(payload.name)
        duplicate = db.scalar(
            select(Tag).where(
                Tag.user_id == current_user.id,
                Tag.name == clean_name,
                Tag.id != tag.id,
            )
        )
        if duplicate is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A tag with this name already exists",
            )
        tag.name = clean_name

    if payload.color is not None:
        tag.color = _validate_palette_color(payload.color)

    if payload.is_archived is not None:
        tag.is_archived = payload.is_archived

    db.commit()
    db.refresh(tag)
    return TagOut.from_orm_tag(tag)


@router.delete("/{tag_id}", response_model=DeleteStatusResponse)
def delete_tag(
    tag_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> DeleteStatusResponse:
    """Delete an unused tag; reject tags referenced by any transaction."""
    tag = _get_user_tag(db, current_user.id, tag_id)

    used_primary = db.scalar(
        select(Transaction.id).where(Transaction.primary_tag_id == tag.id).limit(1)
    )
    used_extra = db.scalar(
        select(TransactionTag.transaction_id).where(TransactionTag.tag_id == tag.id).limit(1)
    )
    if used_primary is not None or used_extra is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Tag is in use and cannot be deleted; archive it instead.",
        )

    db.delete(tag)
    db.commit()
    return DeleteStatusResponse(status="ok", id=tag_id)
