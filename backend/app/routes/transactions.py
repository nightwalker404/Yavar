import csv
import io
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field, StrictInt
from sqlalchemy import case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth.dependencies import get_current_user
from app.db import ensure_utc, get_db, utcnow
from app.models.tag import Tag
from app.models.transaction import MAX_AMOUNT_RIAL, Transaction
from app.models.user import User
from app.routes.tags import TagOut
from app.services.dates import (
    format_jalali_period,
    jalali_period_from_utc,
    parse_jalali_period,
    shift_jalali_month,
    to_tehran_local_date,
)
from app.services.debts import validate_debt_payment
from app.services.jobs import enqueue_recompute_insights
from app.services.normalize import normalize_text

router = APIRouter(prefix="/transactions", tags=["transactions"])

TransactionType = Literal["income", "expense"]
SortOrder = Literal["occurred_at_desc", "occurred_at_asc", "amount_desc", "amount_asc"]
AmountRial = Annotated[StrictInt, Field(gt=0, le=MAX_AMOUNT_RIAL)]


class TransactionCreateRequest(BaseModel):
    type: TransactionType
    amount_rial: AmountRial
    primary_tag_id: StrictInt
    extra_tag_ids: list[StrictInt] = Field(default_factory=list)
    occurred_at: datetime | None = None
    note: str | None = Field(default=None, max_length=500)
    debt_id: StrictInt | None = None


class TransactionUpdateRequest(BaseModel):
    type: TransactionType | None = None
    amount_rial: AmountRial | None = None
    primary_tag_id: StrictInt | None = None
    extra_tag_ids: list[StrictInt] | None = None
    occurred_at: datetime | None = None
    note: str | None = Field(default=None, max_length=500)
    debt_id: StrictInt | None = None


class DebtRefOut(BaseModel):
    id: int
    name: str


class TransactionOut(BaseModel):
    id: int
    type: TransactionType
    amount_rial: int
    primary_tag: TagOut
    extra_tags: list[TagOut]
    occurred_at: datetime
    local_date: str
    note: str | None
    debt_id: int | None
    debt: DebtRefOut | None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_orm_tx(cls, tx: Transaction) -> "TransactionOut":
        return cls(
            id=tx.id,
            type=tx.type,  # type: ignore[arg-type]
            amount_rial=tx.amount_rial,
            primary_tag=TagOut.from_orm_tag(tx.primary_tag),
            extra_tags=[
                TagOut.from_orm_tag(tag)
                for tag in sorted(tx.extra_tags, key=lambda item: item.name)
            ],
            occurred_at=ensure_utc(tx.occurred_at),
            local_date=tx.local_date,
            note=tx.note,
            debt_id=tx.debt_id,
            debt=(DebtRefOut(id=tx.debt.id, name=tx.debt.name) if tx.debt is not None else None),
            created_at=ensure_utc(tx.created_at),
            updated_at=ensure_utc(tx.updated_at),
        )


class TransactionListSummary(BaseModel):
    total_income_rial: int
    total_expense_rial: int
    net_rial: int


class TransactionListResponse(BaseModel):
    items: list[TransactionOut]
    total: int
    summary: TransactionListSummary


class TransactionDeleteResponse(BaseModel):
    status: str
    id: int
    deleted_at: datetime


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _normalize_note(note: str | None) -> str | None:
    if note is None:
        return None
    clean = normalize_text(note)
    if not clean:
        return None
    if len(clean) > 500:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Note must be at most 500 characters",
        )
    return clean


async def _resolve_tags(
    db: AsyncSession,
    user_id: int,
    primary_tag_id: int,
    extra_tag_ids: list[int],
    allowed_archived_ids: set[int] | None = None,
) -> tuple[Tag, list[Tag]]:
    allowed_archived = allowed_archived_ids or set()
    unique_extra_ids: list[int] = []
    seen: set[int] = {primary_tag_id}
    for tag_id in extra_tag_ids:
        if tag_id not in seen:
            seen.add(tag_id)
            unique_extra_ids.append(tag_id)

    all_ids = [primary_tag_id, *unique_extra_ids]
    tags = (await db.scalars(select(Tag).where(Tag.user_id == user_id, Tag.id.in_(all_ids)))).all()
    by_id = {tag.id: tag for tag in tags}

    if len(by_id) != len(all_ids):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tag not found")

    for tag_id in all_ids:
        tag = by_id[tag_id]
        if tag.is_archived and tag_id not in allowed_archived:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Cannot assign an archived tag",
            )

    return by_id[primary_tag_id], [by_id[tag_id] for tag_id in unique_extra_ids]


async def _get_transaction(
    db: AsyncSession,
    user_id: int,
    tx_id: int,
    *,
    include_deleted: bool = False,
) -> Transaction:
    stmt = (
        select(Transaction)
        .options(
            selectinload(Transaction.primary_tag),
            selectinload(Transaction.extra_tags),
            selectinload(Transaction.debt),
        )
        .where(Transaction.id == tx_id, Transaction.user_id == user_id)
    )
    if not include_deleted:
        stmt = stmt.where(Transaction.deleted_at.is_(None))
    tx = await db.scalar(stmt)
    if tx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found")
    return tx


def _format_toman_csv(amount_rial: int) -> str:
    whole, rem = divmod(amount_rial, 10)
    return str(whole) if rem == 0 else f"{whole}.{rem}"


def _sanitize_csv_cell(value: str | None) -> str:
    if not value:
        return ""
    if value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{value}"
    return value


def _build_transaction_filters(
    user_id: int,
    *,
    from_utc: datetime | None = None,
    to_utc: datetime | None = None,
    tx_type: TransactionType | None = None,
    tag_id: int | None = None,
    min_amount: int | None = None,
    max_amount: int | None = None,
    q: str | None = None,
) -> list:
    filters = [
        Transaction.user_id == user_id,
        Transaction.deleted_at.is_(None),
    ]
    if from_utc is not None:
        filters.append(Transaction.occurred_at >= ensure_utc(from_utc))
    if to_utc is not None:
        filters.append(Transaction.occurred_at < ensure_utc(to_utc))
    if tx_type is not None:
        filters.append(Transaction.type == tx_type)
    if tag_id is not None:
        filters.append(
            or_(
                Transaction.primary_tag_id == tag_id,
                Transaction.extra_tags.any(Tag.id == tag_id),
            )
        )
    if min_amount is not None:
        filters.append(Transaction.amount_rial >= min_amount)
    if max_amount is not None:
        filters.append(Transaction.amount_rial <= max_amount)
    if q is not None:
        clean_q = normalize_text(q)
        if clean_q:
            escaped_q = _escape_like(clean_q)
            filters.append(Transaction.note.is_not(None))
            filters.append(Transaction.note.ilike(f"%{escaped_q}%", escape="\\"))
    return filters


def _order_clauses(sort: SortOrder) -> tuple:
    return {
        "occurred_at_desc": (Transaction.occurred_at.desc(), Transaction.id.desc()),
        "occurred_at_asc": (Transaction.occurred_at.asc(), Transaction.id.asc()),
        "amount_desc": (Transaction.amount_rial.desc(), Transaction.id.desc()),
        "amount_asc": (Transaction.amount_rial.asc(), Transaction.id.asc()),
    }[sort]


@router.get("/export")
async def export_transactions_csv(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    from_utc: Annotated[datetime | None, Query()] = None,
    to_utc: Annotated[datetime | None, Query()] = None,
    tx_type: Annotated[TransactionType | None, Query(alias="type")] = None,
    tag_id: Annotated[int | None, Query()] = None,
    min_amount: Annotated[int | None, Query(ge=0, le=MAX_AMOUNT_RIAL)] = None,
    max_amount: Annotated[int | None, Query(ge=0, le=MAX_AMOUNT_RIAL)] = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    sort: Annotated[SortOrder, Query()] = "occurred_at_desc",
) -> Response:
    """Export filtered active transactions as a UTF-8 CSV file."""
    filters = _build_transaction_filters(
        current_user.id,
        from_utc=from_utc,
        to_utc=to_utc,
        tx_type=tx_type,
        tag_id=tag_id,
        min_amount=min_amount,
        max_amount=max_amount,
        q=q,
    )
    rows = (
        await db.scalars(
            select(Transaction)
            .options(
                selectinload(Transaction.primary_tag),
                selectinload(Transaction.extra_tags),
                selectinload(Transaction.debt),
            )
            .where(*filters)
            .order_by(*_order_clauses(sort))
        )
    ).all()

    buf = io.StringIO()
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(
        [
            "id",
            "type",
            "amount_rial",
            "amount_toman",
            "primary_tag",
            "extra_tags",
            "occurred_at_utc",
            "local_date",
            "debt",
            "note",
        ]
    )
    for row in rows:
        extra_names = "; ".join(t.name for t in sorted(row.extra_tags, key=lambda t: t.name))
        writer.writerow(
            [
                row.id,
                row.type,
                row.amount_rial,
                _format_toman_csv(row.amount_rial),
                _sanitize_csv_cell(row.primary_tag.name),
                _sanitize_csv_cell(extra_names),
                ensure_utc(row.occurred_at).isoformat(),
                row.local_date,
                _sanitize_csv_cell(row.debt.name if row.debt else None),
                _sanitize_csv_cell(row.note),
            ]
        )

    return Response(
        content=buf.getvalue().encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="yavar-transactions.csv"'},
    )


@router.get("", response_model=TransactionListResponse)
async def list_transactions(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    from_utc: Annotated[datetime | None, Query()] = None,
    to_utc: Annotated[datetime | None, Query()] = None,
    tx_type: Annotated[TransactionType | None, Query(alias="type")] = None,
    tag_id: Annotated[int | None, Query()] = None,
    min_amount: Annotated[int | None, Query(ge=0, le=MAX_AMOUNT_RIAL)] = None,
    max_amount: Annotated[int | None, Query(ge=0, le=MAX_AMOUNT_RIAL)] = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    sort: Annotated[SortOrder, Query()] = "occurred_at_desc",
) -> TransactionListResponse:
    """List active transactions for the current user with filtering and sorting."""
    filters = _build_transaction_filters(
        current_user.id,
        from_utc=from_utc,
        to_utc=to_utc,
        tx_type=tx_type,
        tag_id=tag_id,
        min_amount=min_amount,
        max_amount=max_amount,
        q=q,
    )

    income_case = case((Transaction.type == "income", Transaction.amount_rial), else_=0)
    expense_case = case((Transaction.type == "expense", Transaction.amount_rial), else_=0)
    agg_row = (
        await db.execute(
            select(
                func.count(Transaction.id),
                func.coalesce(func.sum(income_case), 0),
                func.coalesce(func.sum(expense_case), 0),
            ).where(*filters)
        )
    ).one()

    total = int(agg_row[0] or 0)
    total_income_rial = int(agg_row[1] or 0)
    total_expense_rial = int(agg_row[2] or 0)

    rows = (
        await db.scalars(
            select(Transaction)
            .options(
                selectinload(Transaction.primary_tag),
                selectinload(Transaction.extra_tags),
                selectinload(Transaction.debt),
            )
            .where(*filters)
            .order_by(*_order_clauses(sort))
            .offset(offset)
            .limit(limit)
        )
    ).all()

    return TransactionListResponse(
        items=[TransactionOut.from_orm_tx(row) for row in rows],
        total=total,
        summary=TransactionListSummary(
            total_income_rial=total_income_rial,
            total_expense_rial=total_expense_rial,
            net_rial=total_income_rial - total_expense_rial,
        ),
    )


async def _enqueue_insight_updates(
    db: AsyncSession,
    user_id: int,
    occurred_timestamps: list[datetime],
    *,
    has_debt: bool = False,
) -> None:
    now = utcnow()
    current_period = jalali_period_from_utc(now)
    periods: set[str] = set()
    for ts in occurred_timestamps:
        tx_period = jalali_period_from_utc(ts)
        periods.add(tx_period)
        parsed = parse_jalali_period(tx_period)
        if parsed is not None:
            next_period = format_jalali_period(*shift_jalali_month(*parsed, 1))
            if next_period <= current_period:
                periods.add(next_period)
    if has_debt:
        periods.add(current_period)
    for period in sorted(periods):
        await enqueue_recompute_insights(
            db,
            user_id=user_id,
            period=period,
            trigger="transaction",
            force=False,
            now=now,
        )


@router.post("", response_model=TransactionOut, status_code=status.HTTP_201_CREATED)
async def create_transaction(
    payload: TransactionCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TransactionOut:
    """Create a transaction with one required primary tag and optional extra tags."""
    primary_tag, extra_tags = await _resolve_tags(
        db,
        current_user.id,
        payload.primary_tag_id,
        payload.extra_tag_ids,
    )
    if payload.debt_id is not None:
        await validate_debt_payment(
            db,
            current_user.id,
            payload.debt_id,
            payload.type,
            payload.amount_rial,
        )
    occurred_at = ensure_utc(payload.occurred_at) if payload.occurred_at else utcnow()
    now = utcnow()
    tx = Transaction(
        user_id=current_user.id,
        type=payload.type,
        amount_rial=payload.amount_rial,
        primary_tag_id=primary_tag.id,
        occurred_at=occurred_at,
        local_date=to_tehran_local_date(occurred_at),
        note=_normalize_note(payload.note),
        debt_id=payload.debt_id,
        created_at=now,
        updated_at=now,
        extra_tags=extra_tags,
    )
    db.add(tx)
    await _enqueue_insight_updates(
        db,
        current_user.id,
        [occurred_at],
        has_debt=payload.debt_id is not None,
    )
    await db.commit()
    return TransactionOut.from_orm_tx(await _get_transaction(db, current_user.id, tx.id))


@router.patch("/{tx_id}", response_model=TransactionOut)
async def update_transaction(
    tx_id: int,
    payload: TransactionUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TransactionOut:
    """Update an active transaction owned by the current user."""
    tx = await _get_transaction(db, current_user.id, tx_id)
    previous_occurred_at = ensure_utc(tx.occurred_at)
    previous_had_debt = tx.debt_id is not None

    if payload.type is not None:
        tx.type = payload.type
    if payload.amount_rial is not None:
        tx.amount_rial = payload.amount_rial

    if payload.primary_tag_id is not None or payload.extra_tag_ids is not None:
        existing_tag_ids = {tx.primary_tag_id, *(tag.id for tag in tx.extra_tags)}
        next_primary_id = (
            payload.primary_tag_id if payload.primary_tag_id is not None else tx.primary_tag_id
        )
        next_extra_ids = (
            payload.extra_tag_ids
            if payload.extra_tag_ids is not None
            else [tag.id for tag in tx.extra_tags]
        )
        primary_tag, extra_tags = await _resolve_tags(
            db,
            current_user.id,
            next_primary_id,
            next_extra_ids,
            allowed_archived_ids=existing_tag_ids,
        )
        tx.primary_tag_id = primary_tag.id
        tx.extra_tags = extra_tags

    if payload.occurred_at is not None:
        occurred_at = ensure_utc(payload.occurred_at)
        tx.occurred_at = occurred_at
        tx.local_date = to_tehran_local_date(occurred_at)

    if "note" in payload.model_fields_set:
        tx.note = _normalize_note(payload.note)

    next_debt_id = payload.debt_id if "debt_id" in payload.model_fields_set else tx.debt_id
    if next_debt_id is not None:
        await validate_debt_payment(
            db,
            current_user.id,
            next_debt_id,
            tx.type,
            tx.amount_rial,
            exclude_tx_id=tx.id,
        )
    tx.debt_id = next_debt_id

    tx.updated_at = utcnow()
    await _enqueue_insight_updates(
        db,
        current_user.id,
        [previous_occurred_at, ensure_utc(tx.occurred_at)],
        has_debt=previous_had_debt or next_debt_id is not None,
    )
    await db.commit()
    return TransactionOut.from_orm_tx(await _get_transaction(db, current_user.id, tx.id))


@router.delete("/{tx_id}", response_model=TransactionDeleteResponse)
async def soft_delete_transaction(
    tx_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TransactionDeleteResponse:
    """Soft-delete a transaction by setting deleted_at."""
    tx = await _get_transaction(db, current_user.id, tx_id)
    now = utcnow()
    tx.deleted_at = now
    tx.updated_at = now
    await _enqueue_insight_updates(
        db,
        current_user.id,
        [ensure_utc(tx.occurred_at)],
        has_debt=tx.debt_id is not None,
    )
    await db.commit()
    return TransactionDeleteResponse(status="ok", id=tx.id, deleted_at=now)


@router.post("/{tx_id}/restore", response_model=TransactionOut)
async def restore_transaction(
    tx_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TransactionOut:
    """Restore a soft-deleted transaction for undo."""
    tx = await _get_transaction(db, current_user.id, tx_id, include_deleted=True)
    if tx.deleted_at is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Transaction is not deleted",
        )
    if tx.debt_id is not None:
        await validate_debt_payment(
            db,
            current_user.id,
            tx.debt_id,
            tx.type,
            tx.amount_rial,
            exclude_tx_id=tx.id,
            conflict_on_overpay=True,
        )
    tx.deleted_at = None
    tx.updated_at = utcnow()
    await _enqueue_insight_updates(
        db,
        current_user.id,
        [ensure_utc(tx.occurred_at)],
        has_debt=tx.debt_id is not None,
    )
    await db.commit()
    return TransactionOut.from_orm_tx(await _get_transaction(db, current_user.id, tx.id))
