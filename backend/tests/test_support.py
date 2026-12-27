"""Post-delivery support tickets and demo contact info."""
from datetime import UTC, datetime, timedelta

from sqlalchemy import update
from sqlalchemy.orm import Session
from test_api import age, place_order
from test_policies import SECRET, auth, seeded  # noqa: F401  (shared fixtures)

from app.models import Order


def test_contact_is_safe_and_isolated(seeded):
    owner, other = auth(seeded), auth(seeded)
    order_id = place_order(seeded, owner)

    rc = seeded.get("/api/v1/restaurants/R001/contact", headers=owner)
    assert rc.status_code == 200
    data = rc.json()["data"]
    assert data["simulated"] is True and data["email"].endswith("@demo.twiggy.invalid")
    assert SECRET not in rc.text and "description" not in rc.text

    oc = seeded.get(f"/api/v1/orders/{order_id}/contact", headers=owner)
    assert oc.status_code == 200 and oc.json()["data"]["order_id"] == order_id

    # Cross-city restaurant contact blocked; other user's order contact 404.
    assert seeded.get("/api/v1/restaurants/R004/contact",
                      headers=owner).json()["error"]["code"] == "CITY_MISMATCH"
    assert seeded.get(f"/api/v1/orders/{order_id}/contact", headers=other).status_code == 404


def test_support_ticket_lifecycle_and_dedup(seeded, engine):
    owner, other = auth(seeded), auth(seeded)
    order_id = place_order(seeded, owner)

    # While PLACED: return/refund and not_received are rejected (suggest cancel); "other" allowed.
    r1 = seeded.post(f"/api/v1/orders/{order_id}/support", headers=owner,
                     json={"issue_type": "return_refund"})
    assert r1.status_code == 409 and r1.json()["error"]["code"] == "SUPPORT_NOT_ALLOWED"
    r2 = seeded.post(f"/api/v1/orders/{order_id}/support", headers=owner,
                     json={"issue_type": "not_received"})
    assert r2.status_code == 409 and r2.json()["error"]["code"] == "SUPPORT_NOT_ALLOWED"
    r_other = seeded.post(f"/api/v1/orders/{order_id}/support", headers=owner,
                          json={"issue_type": "other", "reason": "Add extra spoons"})
    assert r_other.status_code == 201 and r_other.json()["data"]["refund_amount"] == 0

    # Deliver the order -> not_received & return_refund succeed with demo refund eligibility.
    age(engine, order_id, 90)
    missing = seeded.post(f"/api/v1/orders/{order_id}/support", headers=owner,
                          json={"issue_type": "not_received", "reason": "Never arrived"})
    assert missing.status_code == 201
    mdata = missing.json()["data"]
    assert mdata["status"] == "INVESTIGATING" and mdata["refund_amount"] == 200
    assert mdata["delivery_partner"]["simulated"] is True

    ret = seeded.post(f"/api/v1/orders/{order_id}/support", headers=owner,
                      json={"issue_type": "return_refund", "reason": "Food was spoiled"})
    assert ret.status_code == 201
    assert ret.json()["data"]["status"] == "REFUND_PENDING"
    assert ret.json()["data"]["refund_amount"] == 200

    # Duplicate issue_type on same order rejected.
    dup = seeded.post(f"/api/v1/orders/{order_id}/support", headers=owner,
                      json={"issue_type": "not_received"})
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "TICKET_ALREADY_OPEN"

    # Privacy isolation.
    assert seeded.get(f"/api/v1/support/tickets?order_id={order_id}",
                      headers=owner).json()["data"]["tickets"]
    assert len(seeded.get("/api/v1/support/tickets",
                          headers=owner).json()["data"]["tickets"]) == 3
    assert seeded.get("/api/v1/support/tickets",
                      headers=other).json()["data"]["tickets"] == []
    assert seeded.get(f"/api/v1/support/tickets?order_id={order_id}",
                      headers=other).status_code == 404
    assert seeded.post(f"/api/v1/orders/{order_id}/support", headers=other,
                       json={"issue_type": "wrong_item"}).status_code == 404


def test_cancelled_order_blocks_support(seeded):
    owner = auth(seeded)
    order_id = place_order(seeded, owner)
    assert seeded.post(f"/api/v1/orders/{order_id}/cancel", headers=owner).status_code == 200
    resp = seeded.post(f"/api/v1/orders/{order_id}/support", headers=owner,
                       json={"issue_type": "return_refund"})
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SUPPORT_NOT_ALLOWED"
