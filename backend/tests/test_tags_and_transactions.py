from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models.tag import TAG_PALETTE
from app.models.transaction import MAX_AMOUNT_RIAL
from tests.conftest import create_test_user

CSRF = {"X-Requested-With": "XMLHttpRequest"}


def _login_as(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
    username: str = "ali",
) -> int:
    user = create_test_user(db_factory, username=username, password="password-123")
    res = client.post(
        "/auth/login",
        headers=CSRF,
        json={"username": username, "password": "password-123"},
    )
    assert res.status_code == 200
    return user.id


def test_tags_requires_auth(client: TestClient) -> None:
    assert client.get("/tags").status_code == 401
    assert client.get("/transactions").status_code == 401


def test_tag_normalization_uniqueness_palette_and_archive_rules(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login_as(client, db_factory, "ali")

    # Create tag with Arabic characters and extra spaces -> normalized
    create_res = client.post("/tags", headers=CSRF, json={"name": "  كيك  و  چاي  "})
    assert create_res.status_code == 201
    tag = create_res.json()
    assert tag["name"] == "کیک و چای"
    assert tag["color"] in TAG_PALETTE
    assert tag["is_archived"] is False

    # Duplicate normalized name rejected with 409
    dup_res = client.post("/tags", headers=CSRF, json={"name": "کیک و چای"})
    assert dup_res.status_code == 409

    # Non-palette color rejected
    bad_color = client.post(
        "/tags",
        headers=CSRF,
        json={"name": "قهوه", "color": "#123456"},
    )
    assert bad_color.status_code == 422

    # Unused tag can be deleted
    temp_res = client.post(
        "/tags",
        headers=CSRF,
        json={"name": "موقت", "color": TAG_PALETTE[1]},
    )
    assert temp_res.status_code == 201
    temp_id = temp_res.json()["id"]
    assert client.delete(f"/tags/{temp_id}", headers=CSRF).status_code == 200

    # Use the first tag in a transaction -> cannot delete, must archive
    tx_res = client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 500_000,
            "primary_tag_id": tag["id"],
        },
    )
    assert tx_res.status_code == 201

    del_used = client.delete(f"/tags/{tag['id']}", headers=CSRF)
    assert del_used.status_code == 409

    # Archive tag -> hidden from default GET /tags, visible when include_archived=true
    arch_res = client.patch(
        f"/tags/{tag['id']}",
        headers=CSRF,
        json={"is_archived": True},
    )
    assert arch_res.status_code == 200
    assert arch_res.json()["is_archived"] is True

    assert client.get("/tags").json() == []
    with_archived = client.get("/tags?include_archived=true").json()
    assert len(with_archived) == 1
    assert with_archived[0]["id"] == tag["id"]

    # Archived tag cannot be assigned to a new transaction
    archived_tx = client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 100_000,
            "primary_tag_id": tag["id"],
        },
    )
    assert archived_tx.status_code == 422


def test_transaction_crud_validation_local_date_filtering_and_undo(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login_as(client, db_factory, "ali")

    food_id = client.post("/tags", headers=CSRF, json={"name": "غذا"}).json()["id"]
    work_id = client.post("/tags", headers=CSRF, json={"name": "کار"}).json()["id"]
    salary_id = client.post("/tags", headers=CSRF, json={"name": "حقوق"}).json()["id"]

    # Validation: > 0, <= 10^12, integer only
    assert (
        client.post(
            "/transactions",
            headers=CSRF,
            json={"type": "expense", "amount_rial": 0, "primary_tag_id": food_id},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/transactions",
            headers=CSRF,
            json={
                "type": "expense",
                "amount_rial": MAX_AMOUNT_RIAL + 1,
                "primary_tag_id": food_id,
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/transactions",
            headers=CSRF,
            json={"type": "expense", "amount_rial": 12.5, "primary_tag_id": food_id},
        ).status_code
        == 422
    )

    # Tehran midnight boundary: 2025-03-20T20:30:00Z -> 2025-03-21 (1 Farvardin 1404)
    tx1 = client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 850_000,
            "primary_tag_id": food_id,
            "extra_tag_ids": [food_id, work_id],  # primary_tag_id deduplicated out of extra_tags
            "occurred_at": "2025-03-20T20:30:00Z",
            "note": "  نهار   كاري  ۱۲۳ ",
        },
    )
    assert tx1.status_code == 201
    tx1_data = tx1.json()
    assert tx1_data["local_date"] == "2025-03-21"
    assert tx1_data["note"] == "نهار کاری 123"
    assert tx1_data["primary_tag"]["id"] == food_id
    assert [t["id"] for t in tx1_data["extra_tags"]] == [work_id]

    # Create an income at max allowed amount (10^12)
    tx2 = client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "income",
            "amount_rial": MAX_AMOUNT_RIAL,
            "primary_tag_id": salary_id,
            "occurred_at": "2025-03-20T20:29:59Z",
        },
    )
    assert tx2.status_code == 201
    tx2_data = tx2.json()
    assert tx2_data["local_date"] == "2025-03-20"

    # Filter by extra tag matches tx1
    by_work = client.get(f"/transactions?tag_id={work_id}").json()
    assert by_work["total"] == 1
    assert by_work["items"][0]["id"] == tx1_data["id"]

    # Filter by type
    incomes = client.get("/transactions?type=income").json()
    assert incomes["total"] == 1
    assert incomes["items"][0]["id"] == tx2_data["id"]

    # Patch updates occurred_at -> recomputes local_date
    patched = client.patch(
        f"/transactions/{tx1_data['id']}",
        headers=CSRF,
        json={"occurred_at": "2025-03-21T10:00:00Z", "amount_rial": 900_000},
    )
    assert patched.status_code == 200
    assert patched.json()["amount_rial"] == 900_000
    assert patched.json()["local_date"] == "2025-03-21"

    # Soft delete hides from list; restore brings it back
    deleted = client.delete(f"/transactions/{tx1_data['id']}", headers=CSRF)
    assert deleted.status_code == 200
    assert client.get("/transactions").json()["total"] == 1

    restored = client.post(f"/transactions/{tx1_data['id']}/restore", headers=CSRF)
    assert restored.status_code == 200
    assert restored.json()["id"] == tx1_data["id"]
    assert client.get("/transactions").json()["total"] == 2


def test_user_isolation_between_accounts(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login_as(client, db_factory, "ali")
    ali_tag_id = client.post("/tags", headers=CSRF, json={"name": "خرید"}).json()["id"]
    ali_tx_id = client.post(
        "/transactions",
        headers=CSRF,
        json={"type": "expense", "amount_rial": 10_000, "primary_tag_id": ali_tag_id},
    ).json()["id"]

    # Log in as Sara in a fresh session
    client.post("/auth/logout", headers=CSRF)
    _login_as(client, db_factory, "sara")

    assert client.get("/tags").json() == []
    assert client.get("/transactions").json()["total"] == 0
    assert client.delete(f"/transactions/{ali_tx_id}", headers=CSRF).status_code == 404
    assert (
        client.post(
            "/transactions",
            headers=CSRF,
            json={"type": "expense", "amount_rial": 10_000, "primary_tag_id": ali_tag_id},
        ).status_code
        == 404
    )


def test_table_filters_normalized_search_pagination_and_summary(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login_as(client, db_factory, "ali")

    food_id = client.post("/tags", headers=CSRF, json={"name": "غذا"}).json()["id"]
    salary_id = client.post("/tags", headers=CSRF, json={"name": "حقوق"}).json()["id"]

    # Create 3 transactions across amounts and notes
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 150_000,
            "primary_tag_id": food_id,
            "occurred_at": "2025-10-01T10:00:00Z",
            "note": "کیک و چای عصرانه 100%",
        },
    )
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 450_000,
            "primary_tag_id": food_id,
            "occurred_at": "2025-10-02T10:00:00Z",
            "note": "شام رستوران",
        },
    )
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "income",
            "amount_rial": 2_000_000,
            "primary_tag_id": salary_id,
            "occurred_at": "2025-10-03T10:00:00Z",
            "note": "واریز حقوق",
        },
    )

    # Full summary computed across filtered set even when limit=1
    paged = client.get("/transactions?limit=1&offset=0&sort=amount_desc").json()
    assert paged["total"] == 3
    assert len(paged["items"]) == 1
    assert paged["items"][0]["amount_rial"] == 2_000_000
    assert paged["summary"] == {
        "total_income_rial": 2_000_000,
        "total_expense_rial": 600_000,
        "net_rial": 1_400_000,
    }

    # Normalized note search (Arabic yeh/kaf + Persian digits)
    search_res = client.get("/transactions", params={"q": "كيك و چاي"}).json()
    assert search_res["total"] == 1
    assert search_res["items"][0]["amount_rial"] == 150_000

    # Escaped LIKE wildcards: '%' only matches literal '%' in note
    wildcard_res = client.get("/transactions", params={"q": "100%"}).json()
    assert wildcard_res["total"] == 1
    only_pct = client.get("/transactions", params={"q": "%"}).json()
    assert only_pct["total"] == 1

    # Amount range filter
    ranged = client.get("/transactions?min_amount=200000&max_amount=1000000").json()
    assert ranged["total"] == 1
    assert ranged["items"][0]["amount_rial"] == 450_000
    assert ranged["summary"] == {
        "total_income_rial": 0,
        "total_expense_rial": 450_000,
        "net_rial": -450_000,
    }


def test_export_transactions_csv(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login_as(client, db_factory, "ali")
    food_id = client.post("/tags", headers=CSRF, json={"name": "غذا"}).json()["id"]
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 125,
            "primary_tag_id": food_id,
            "occurred_at": "2025-10-01T10:00:00Z",
            "note": "=SUM(A1:A2)",
        },
    )

    csv_res = client.get("/transactions/export")
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers["content-type"]
    assert "yavar-transactions.csv" in csv_res.headers["content-disposition"]

    text = csv_res.content.decode("utf-8-sig")
    lines = text.strip().splitlines()
    assert lines[0].startswith("id,type,amount_rial,amount_toman,primary_tag")
    assert "125,12.5,غذا" in lines[1]
    assert "'=SUM(A1:A2)" in lines[1]
