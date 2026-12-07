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


def test_debts_requires_auth(client: TestClient) -> None:
    assert client.get("/debts").status_code == 401


def test_debt_payment_overpayment_auto_payoff_and_undo(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login(client, db_factory, "ali")

    tag_id = client.post("/tags", headers=CSRF, json={"name": "بدهی"}).json()["id"]

    debt_res = client.post(
        "/debts",
        headers=CSRF,
        json={
            "name": "  وام   بانك  ",
            "total_rial": 1_000_000,
            "note": "  قسط  ماهيانه ",
            "due_date": "2026-03-20T20:30:00Z",
        },
    )
    assert debt_res.status_code == 201
    debt = debt_res.json()
    assert debt["name"] == "وام بانک"
    assert debt["note"] == "قسط ماهیانه"
    assert debt["remaining_rial"] == 1_000_000
    assert debt["is_paid_off"] is False

    # Income transaction with debt_id rejected
    income_err = client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "income",
            "amount_rial": 100_000,
            "primary_tag_id": tag_id,
            "debt_id": debt["id"],
        },
    )
    assert income_err.status_code == 422

    # Overpayment rejected
    overpay = client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 1_000_001,
            "primary_tag_id": tag_id,
            "debt_id": debt["id"],
        },
    )
    assert overpay.status_code == 422
    assert "exceeds remaining" in overpay.json()["detail"]

    # Partial payment lowers remaining balance and appears in table
    pay1 = client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 400_000,
            "primary_tag_id": tag_id,
            "debt_id": debt["id"],
            "note": "قسط اول",
        },
    )
    assert pay1.status_code == 201
    assert pay1.json()["debt_id"] == debt["id"]
    assert pay1.json()["debt"] == {"id": debt["id"], "name": "وام بانک"}

    debts_after_1 = client.get("/debts").json()
    assert debts_after_1["total_remaining_rial"] == 600_000
    assert debts_after_1["items"][0]["paid_rial"] == 400_000
    assert debts_after_1["items"][0]["remaining_rial"] == 600_000
    assert debts_after_1["items"][0]["is_paid_off"] is False

    # Cannot lower total_rial below paid_rial (400_000)
    bad_total = client.patch(
        f"/debts/{debt['id']}",
        headers=CSRF,
        json={"total_rial": 300_000},
    )
    assert bad_total.status_code == 422

    # Cannot delete a debt with payments
    assert client.delete(f"/debts/{debt['id']}", headers=CSRF).status_code == 409

    # Remaining exact payment marks paid off automatically
    pay2 = client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 600_000,
            "primary_tag_id": tag_id,
            "debt_id": debt["id"],
        },
    )
    assert pay2.status_code == 201

    debts_paid = client.get("/debts").json()
    assert debts_paid["total_remaining_rial"] == 0
    assert debts_paid["paid_off_count"] == 1
    assert debts_paid["items"][0]["remaining_rial"] == 0
    assert debts_paid["items"][0]["is_paid_off"] is True

    # Soft-delete pay1 -> remaining goes back up; fill with 400k -> restore pay1 blocked by 409
    pay1_id = pay1.json()["id"]
    assert client.delete(f"/transactions/{pay1_id}", headers=CSRF).status_code == 200
    assert client.get("/debts").json()["total_remaining_rial"] == 400_000

    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 400_000,
            "primary_tag_id": tag_id,
            "debt_id": debt["id"],
        },
    )
    restore_conflict = client.post(f"/transactions/{pay1_id}/restore", headers=CSRF)
    assert restore_conflict.status_code == 409


def test_debts_payoff_order_and_user_isolation(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login(client, db_factory, "ali")

    small_id = client.post(
        "/debts", headers=CSRF, json={"name": "کوچک", "total_rial": 200_000}
    ).json()["id"]
    big_id = client.post(
        "/debts", headers=CSRF, json={"name": "بزرگ", "total_rial": 900_000}
    ).json()["id"]
    temp_id = client.post(
        "/debts", headers=CSRF, json={"name": "موقت", "total_rial": 100_000}
    ).json()["id"]

    # Unused debt can be deleted
    assert client.delete(f"/debts/{temp_id}", headers=CSRF).status_code == 200

    highest = client.get("/debts?order=highest_balance").json()
    assert [d["id"] for d in highest["items"]] == [big_id, small_id]
    assert highest["total_remaining_rial"] == 1_100_000

    smallest = client.get("/debts?order=smallest_balance").json()
    assert [d["id"] for d in smallest["items"]] == [small_id, big_id]

    # User isolation
    client.post("/auth/logout", headers=CSRF)
    _login(client, db_factory, "sara")
    assert client.get("/debts").json()["items"] == []
    assert client.delete(f"/debts/{big_id}", headers=CSRF).status_code == 404
