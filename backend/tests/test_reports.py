from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from tests.conftest import create_test_user

CSRF = {"X-Requested-With": "XMLHttpRequest"}


def _login(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
    username: str = "ali",
) -> None:
    create_test_user(db_factory, username=username, password="password-123")
    res = client.post(
        "/auth/login",
        headers=CSRF,
        json={"username": username, "password": "password-123"},
    )
    assert res.status_code == 200


def test_reports_summary_requires_auth(client: TestClient) -> None:
    res = client.get(
        "/reports/summary",
        params={
            "from_utc": "2025-09-22T20:30:00Z",
            "to_utc": "2025-10-22T20:30:00Z",
        },
    )
    assert res.status_code == 401


def test_reports_summary_matches_table_sums_and_compares_previous_period(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login(client, db_factory)

    food_id = client.post("/tags", headers=CSRF, json={"name": "غذا"}).json()["id"]
    cafe_id = client.post("/tags", headers=CSRF, json={"name": "کافه"}).json()["id"]
    rent_id = client.post("/tags", headers=CSRF, json={"name": "اجاره"}).json()["id"]
    salary_id = client.post("/tags", headers=CSRF, json={"name": "حقوق"}).json()["id"]

    # Previous period: Shahrivar 1404 (2025-08-22T20:30:00Z .. 2025-09-22T20:30:00Z)
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 400_000,
            "primary_tag_id": food_id,
            "occurred_at": "2025-09-01T10:00:00Z",
        },
    )

    # Current period: Mehr 1404 (2025-09-22T20:30:00Z .. 2025-10-22T20:30:00Z, 30 days)
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "income",
            "amount_rial": 1_000_000,
            "primary_tag_id": salary_id,
            "occurred_at": "2025-09-23T08:00:00Z",
        },
    )
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 600_000,
            "primary_tag_id": rent_id,
            "extra_tag_ids": [food_id],  # extra tags must NOT affect primary-tag chart totals
            "occurred_at": "2025-09-22T20:30:00Z",  # Tehran 1404-07-01 00:00
            "note": "اجاره مهر",
        },
    )
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 180_000,
            "primary_tag_id": food_id,
            "occurred_at": "2025-09-23T12:00:00Z",
        },
    )
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 20_000,
            "primary_tag_id": cafe_id,
            "occurred_at": "2025-09-23T15:00:00Z",
        },
    )
    # Soft-deleted transaction must be excluded
    deleted_tx = client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 999_000,
            "primary_tag_id": food_id,
            "occurred_at": "2025-09-24T10:00:00Z",
        },
    ).json()
    client.delete(f"/transactions/{deleted_tx['id']}", headers=CSRF)

    from_utc = "2025-09-22T20:30:00Z"
    to_utc = "2025-10-22T20:30:00Z"
    prev_from = "2025-08-22T20:30:00Z"
    prev_to = "2025-09-22T20:30:00Z"

    table_res = client.get(
        "/transactions",
        params={"from_utc": from_utc, "to_utc": to_utc},
    ).json()

    report = client.get(
        "/reports/summary",
        params=[
            ("from_utc", from_utc),
            ("to_utc", to_utc),
            ("prev_from_utc", prev_from),
            ("prev_to_utc", prev_to),
            ("days", "30"),
            ("bucket", f"شهریور ۱۴۰۴|{prev_from}|{prev_to}"),
            ("bucket", f"مهر ۱۴۰۴|{from_utc}|{to_utc}"),
        ],
    )
    assert report.status_code == 200
    data = report.json()

    # Exact match with table summary
    assert data["total_income_rial"] == table_res["summary"]["total_income_rial"] == 1_000_000
    assert data["total_expense_rial"] == table_res["summary"]["total_expense_rial"] == 800_000
    assert data["net_rial"] == table_res["summary"]["net_rial"] == 200_000
    assert data["period_days"] == 30
    assert data["daily_average_rial"] == round(800_000 / 30)
    assert data["income_spent_percent"] == 80.0

    # Daily spend grouped by Tehran local_date
    assert data["daily_spend"] == [
        {"local_date": "2025-09-23", "amount_rial": 800_000},
    ]

    # Primary tag breakdown (sums to total_expense_rial; cafe is 2.5% here, unmerged in breakdown)
    assert [t["name"] for t in data["tag_breakdown"]] == ["اجاره", "غذا", "کافه"]
    assert sum(t["amount_rial"] for t in data["tag_breakdown"]) == 800_000
    assert data["tag_breakdown"][2]["percent"] == 2.5
    assert len(data["top_tags"]) == 3

    # Biggest expenses ordered descending
    assert [e["amount_rial"] for e in data["biggest_expenses"]] == [600_000, 180_000, 20_000]

    # Comparison vs previous month (800k vs 400k -> +400k, +100.0%)
    assert data["previous_period"] == {
        "total_income_rial": 0,
        "total_expense_rial": 400_000,
        "net_rial": -400_000,
        "expense_change_rial": 400_000,
        "expense_change_percent": 100.0,
    }

    # Monthly bars
    assert len(data["monthly_bars"]) == 2
    assert data["monthly_bars"][0]["label"] == "شهریور ۱۴۰۴"
    assert data["monthly_bars"][0]["expense_rial"] == 400_000
    assert data["monthly_bars"][1]["label"] == "مهر ۱۴۰۴"
    assert data["monthly_bars"][1]["income_rial"] == 1_000_000
    assert data["monthly_bars"][1]["expense_rial"] == 800_000


def test_reports_empty_month_and_validation(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login(client, db_factory)

    empty = client.get(
        "/reports/summary",
        params={
            "from_utc": "2025-09-22T20:30:00Z",
            "to_utc": "2025-10-22T20:30:00Z",
        },
    )
    assert empty.status_code == 200
    data = empty.json()
    assert data["transaction_count"] == 0
    assert data["total_expense_rial"] == 0
    assert data["income_spent_percent"] is None
    assert data["daily_spend"] == []
    assert data["tag_breakdown"] == []
    assert data["biggest_expenses"] == []

    bad_range = client.get(
        "/reports/summary",
        params={
            "from_utc": "2025-10-22T20:30:00Z",
            "to_utc": "2025-09-22T20:30:00Z",
        },
    )
    assert bad_range.status_code == 422
