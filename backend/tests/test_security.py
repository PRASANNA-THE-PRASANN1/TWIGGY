"""Cart and checkout guardrails."""
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session
from test_policies import auth, seeded  # noqa: F401  (shared fixture)

from app.auth import user_id_from_token
from app.errors import AppError
from app.models import AuditEvent, Confirmation, Dish, Order
from app.services import commerce


def call(client, method, path, headers, **body):
    return client.request(method, f"/api/v1/{path}", headers=headers, json=body or None).json()


def add(client, headers, dish_id="D0001", quantity=1):
    return call(client, "POST", "cart/items", headers, dish_id=dish_id, quantity=quantity)


def preview(client, headers, **body):
    return call(client, "POST", "cart/preview", headers, **body)


def place(client, headers, confirmation_id, **body):
    return call(client, "POST", "orders", headers, confirmation_id=confirmation_id, **body)


def code(response):
    return response["error"]["code"]


def confirmation(client, headers, **add_args):
    add(client, headers, **add_args)
    return preview(client, headers)["data"]["confirmation_id"]


def test_add_is_guarded_and_audited(seeded, engine):
    headers = auth(seeded, allergens=["peanut"], budget=600)
    expected = {"D0002": "ALLERGEN_CONFLICT", "D0003": "DIET_CONFLICT",
                "D0006": "RESTAURANT_CLOSED", "D0007": "CITY_MISMATCH", "D9999": "NOT_FOUND"}
    for dish_id, error in expected.items():
        assert code(add(seeded, headers, dish_id)) == error
    assert code(add(seeded, headers, quantity=4)) == "BUDGET_EXCEEDED"
    assert call(seeded, "GET", "cart", headers)["data"]["items"] == []
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(AuditEvent)) == 6


def test_cart_editing(seeded):
    headers = auth(seeded)
    add(seeded, headers)
    assert add(seeded, headers)["data"]["total"] == 400
    assert code(add(seeded, headers, "D0005")) == "RESTAURANT_MISMATCH"
    assert code(add(seeded, headers, quantity=49)) == "VALIDATION_ERROR"
    assert call(seeded, "PATCH", "cart/items/D0001", headers, quantity=5)["data"]["total"] == 1000
    empty = call(seeded, "DELETE", "cart/items/D0001", headers)["data"]
    assert empty["restaurant"] is None and empty["total"] == 0
    assert add(seeded, headers, "D0005")["ok"]
    assert code(call(seeded, "DELETE", "cart/items/D0001", headers)) == "NOT_FOUND"


def user_of(headers, db):
    return user_id_from_token(headers["Authorization"].split()[1], db)


def test_replace_is_atomic(seeded, engine):
    headers = auth(seeded, budget=600)
    add(seeded, headers, quantity=2)
    with Session(engine) as db:
        user_id = user_of(headers, db)
        for bad in ("D0003", "D0004"):  # non-veg, then over budget
            try:
                commerce.replace_cart_item(db, user_id, "D0001", bad)
                raise AssertionError("expected rejection")
            except AppError:
                pass
        assert commerce.view_cart(db, user_id)["total"] == 400
        swapped = commerce.replace_cart_item(db, user_id, "D0001", "D0005")  # other restaurant
        assert swapped["restaurant"]["id"] == "R002" and swapped["total"] == 300


def test_happy_path_and_reuse(seeded):
    headers = auth(seeded)
    token = confirmation(seeded, headers)
    response = seeded.post("/api/v1/orders", headers=headers, json={"confirmation_id": token})
    assert response.status_code == 201 and response.json()["data"]["total"] == 200
    assert call(seeded, "GET", "cart", headers)["data"]["items"] == []
    assert code(place(seeded, headers, token)) == "CONFIRMATION_USED"


def test_order_requires_own_valid_confirmation(seeded, engine):
    headers, other = auth(seeded), auth(seeded)
    assert code(place(seeded, headers, "made-up")) == "CONFIRMATION_INVALID"
    assert code(preview(seeded, headers)) == "CART_EMPTY"
    token = confirmation(seeded, headers)
    add(seeded, other)
    assert code(place(seeded, other, token)) == "CONFIRMATION_INVALID"

    newer = preview(seeded, headers)["data"]["confirmation_id"]
    assert code(place(seeded, headers, token)) == "CONFIRMATION_INVALID"
    with Session(engine) as db, db.begin():
        db.execute(update(Confirmation).where(Confirmation.id == newer)
                   .values(expires_at=datetime.now(UTC) - timedelta(seconds=1)))
    assert code(place(seeded, headers, newer)) == "CONFIRMATION_EXPIRED"


def test_any_change_invalidates_confirmation(seeded, engine):
    headers = auth(seeded)
    token = confirmation(seeded, headers)
    add(seeded, headers)
    assert code(place(seeded, headers, token)) == "CART_CHANGED"

    token = preview(seeded, headers)["data"]["confirmation_id"]
    call(seeded, "PATCH", "profile", headers, allergens=["soy"])
    assert code(place(seeded, headers, token)) == "CART_CHANGED"

    token = preview(seeded, headers)["data"]["confirmation_id"]
    with Session(engine) as db, db.begin():
        db.execute(update(Dish).where(Dish.id == "D0001").values(price=201))
    assert code(place(seeded, headers, token)) == "CART_CHANGED"


def test_profile_change_blocks_existing_cart(seeded):
    headers = auth(seeded)
    add(seeded, headers, "D0002")
    call(seeded, "PATCH", "profile", headers, allergens=["peanut"])
    assert call(seeded, "GET", "cart", headers)["data"]["issues"][0]["code"] == "ALLERGEN_CONFLICT"
    assert code(preview(seeded, headers)) == "ALLERGEN_CONFLICT"


def test_high_value_needs_acknowledgement(seeded):
    headers = auth(seeded)
    add(seeded, headers, quantity=11)  # Rs2200
    data = preview(seeded, headers)["data"]
    assert data["requires_high_value_acknowledgement"] is True
    token = data["confirmation_id"]
    assert code(place(seeded, headers, token)) == "HIGH_VALUE_APPROVAL_REQUIRED"
    assert code(place(seeded, headers, token, acknowledge_high_value="yes")) == "VALIDATION_ERROR"
    assert place(seeded, headers, token, acknowledge_high_value=True)["ok"]


def test_preview_limit_and_budget(seeded):
    headers = auth(seeded, budget=500)
    add(seeded, headers, quantity=2)
    assert code(preview(seeded, headers, max_total=300)) == "BUDGET_EXCEEDED"
    assert preview(seeded, headers, max_total=10_000)["ok"]


def test_concurrent_orders_create_one(seeded, engine):
    headers = auth(seeded)
    token = confirmation(seeded, headers)
    with Session(engine) as db:
        user_id: uuid.UUID = user_of(headers, db)

    def attempt(_):
        with Session(engine) as db:
            try:
                commerce.place_order(db, user_id, token)
                return "ok"
            except AppError as error:
                return error.code

    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(attempt, range(8)))
    assert sorted(results) == ["CONFIRMATION_USED"] * 7 + ["ok"]
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(Order)) == 1


def test_concurrent_adds_respect_budget(seeded, engine):
    headers = auth(seeded, budget=600)
    with Session(engine) as db:
        user_id = user_of(headers, db)

    def attempt(_):
        with Session(engine) as db:
            try:
                commerce.add_to_cart(db, user_id, "D0001")
            except AppError as error:
                return error.code

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(attempt, range(8)))
    assert call(seeded, "GET", "cart", headers)["data"]["total"] == 600
