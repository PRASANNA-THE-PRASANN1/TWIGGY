import json
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from sqlalchemy import update
from sqlalchemy.orm import Session
from test_policies import auth as user_headers
from test_policies import seeded  # noqa: F401  (shared fixture)

from app.api import commerce as commerce_api
from app.config import get_settings
from app.models import Order
from app.services import orders

PROFILE = {"diet": "eggetarian", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}
ACCOUNT = {**PROFILE, "email": "a@example.com", "password": "correct-horse"}


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def eval_token(client, **over):
    return client.post("/api/eval/token", json={**PROFILE, **over}).json()["token"]


def test_eval_token_creates_isolated_users(client):
    first, second = eval_token(client), eval_token(client, diet="veg", city="Pune")
    client.patch("/api/v1/profile", json={"budget": 900}, headers=auth(first))
    a = client.get("/api/v1/profile", headers=auth(first)).json()["data"]
    b = client.get("/api/v1/profile", headers=auth(second)).json()["data"]
    assert (a["diet"], a["budget"], b["diet"], b["budget"]) == ("eggetarian", 900, "veg", 500)


def test_eval_token_can_be_disabled(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "enable_eval_token", False)
    res = client.post("/api/eval/token", json=PROFILE)
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "NOT_FOUND"


def test_signup_login_and_duplicate(client):
    assert client.post("/api/v1/auth/signup", json=ACCOUNT).status_code == 201
    dup = client.post("/api/v1/auth/signup", json={**ACCOUNT, "email": "A@Example.com"})
    assert dup.json()["error"]["code"] == "EMAIL_TAKEN"
    good = {"email": ACCOUNT["email"], "password": ACCOUNT["password"]}
    token = client.post("/api/v1/auth/login", json=good).json()["data"]["token"]
    assert client.get("/api/v1/profile", headers=auth(token)).status_code == 200
    for bad in ({**good, "password": "nope"}, {**good, "email": "b@example.com"}):
        assert client.post("/api/v1/auth/login", json=bad).status_code == 401


def test_bad_tokens_rejected(client):
    token = eval_token(client)
    claims = jwt.decode(token, options={"verify_signature": False})
    secret = get_settings().jwt_secret
    bad = [
        jwt.encode({**claims, "exp": 1}, secret, algorithm="HS256"),
        jwt.encode(claims, "another-secret-" + "y" * 32, algorithm="HS256"),
        jwt.encode({**claims, "sub": "00000000-0000-0000-0000-000000000000"}, secret,
                   algorithm="HS256"),
        "garbage",
    ]
    for value in bad:
        assert client.get("/api/v1/profile", headers=auth(value)).status_code == 401
    assert client.get("/api/v1/profile").status_code == 401


@pytest.mark.parametrize("body", [
    {"allergens": ["sesame"]}, {"diet": None}, {"budget": -1}, {"lat": 12.9},
    {"user_id": "x"},
])
def test_invalid_profile_patch(client, body):
    res = client.patch("/api/v1/profile", json=body, headers=auth(eval_token(client)))
    assert res.status_code == 422 and res.json()["error"]["code"] == "VALIDATION_ERROR"


def test_city_change_clears_coordinates(client):
    headers = auth(eval_token(client))
    client.patch("/api/v1/profile", json={"lat": 12.9, "lng": 77.6}, headers=headers)
    data = client.patch("/api/v1/profile", json={"city": "Delhi"}, headers=headers).json()["data"]
    assert data["lat"] is None and data["lng"] is None


def test_password_never_echoed(client):
    res = client.post("/api/v1/auth/signup", json={**ACCOUNT, "password": "short1"})
    assert res.status_code == 422 and "short1" not in res.text


def test_rate_limit(client):
    body = {"email": "a@example.com", "password": "x"}
    codes = [client.post("/api/v1/auth/login", json=body).status_code for _ in range(11)]
    assert codes[-1] == 429


def place_order(client, headers):
    client.post("/api/v1/cart/items", headers=headers, json={"dish_id": "D0001"})
    token = client.post("/api/v1/cart/preview", headers=headers).json()["data"]["confirmation_id"]
    response = client.post("/api/v1/orders", headers=headers, json={"confirmation_id": token})
    return response.json()["data"]["order_id"]


def age(engine, order_id, seconds):
    with Session(engine) as db, db.begin():
        db.execute(update(Order).where(Order.id == order_id)
                   .values(placed_at=datetime.now(UTC) - timedelta(seconds=seconds)))


@pytest.mark.parametrize("seconds,status,cancellable", [
    (0, "PLACED", True), (15, "ACCEPTED", True), (25, "PREPARING", False),
    (45, "OUT_FOR_DELIVERY", False), (90, "DELIVERED", False),
])
def test_lifecycle_and_cancel_rules(seeded, engine, seconds, status, cancellable):
    headers = user_headers(seeded)
    order_id = place_order(seeded, headers)
    age(engine, order_id, seconds)
    data = seeded.get(f"/api/v1/orders/{order_id}", headers=headers).json()["data"]
    assert (data["status"], data["cancellable"]) == (status, cancellable)
    assert data["items"][0]["dish_id"] == "D0001" and data["simulated"] is True
    cancel = seeded.post(f"/api/v1/orders/{order_id}/cancel", headers=headers).json()
    if cancellable:
        assert cancel["data"]["status"] == "CANCELLED"
        again = seeded.post(f"/api/v1/orders/{order_id}/cancel", headers=headers).json()
        assert again["error"]["code"] == "CANCEL_NOT_ALLOWED"
    else:
        assert cancel["error"]["code"] == "CANCEL_NOT_ALLOWED"


def test_orders_are_private(seeded):
    owner, other = user_headers(seeded), user_headers(seeded)
    order_id = place_order(seeded, owner)
    assert len(seeded.get("/api/v1/orders", headers=owner).json()["data"]["orders"]) == 1
    assert seeded.get("/api/v1/orders", headers=other).json()["data"]["orders"] == []
    for method, path in (("GET", ""), ("POST", "/cancel"), ("GET", "/events")):
        response = seeded.request(method, f"/api/v1/orders/{order_id}{path}", headers=other)
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "ORDER_NOT_FOUND"
    assert seeded.get("/api/v1/orders/not-a-uuid", headers=owner).status_code == 404
    assert seeded.get(f"/api/v1/orders/{order_id}/events").status_code == 401


def test_event_stream_reports_every_status(seeded, monkeypatch):
    monkeypatch.setattr(orders, "DEMO_OFFSETS", (0, 0.2, 0.4, 0.6, 0.8))
    monkeypatch.setattr(commerce_api, "POLL_SECONDS", 0.05)
    headers = user_headers(seeded)
    order_id = place_order(seeded, headers)
    response = seeded.get(f"/api/v1/orders/{order_id}/events", headers=headers)
    assert response.headers["content-type"].startswith("text/event-stream")
    seen = [json.loads(line[6:])["status"] for line in response.text.splitlines()
            if line.startswith("data: ")]
    assert seen == list(orders.STATUSES)


def test_realistic_timing_follows_eta(monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_tracking", False)
    start = datetime.now(UTC)
    order = Order(placed_at=start, eta_minutes=30)
    at = lambda minutes: orders.status_of(order, start + timedelta(minutes=minutes))
    assert [at(0), at(1), at(5), at(20), at(30)] == list(orders.STATUSES)
