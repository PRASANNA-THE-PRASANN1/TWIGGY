"""A real MCP client against a real HTTP server: the judge's path, without the frontend."""
import asyncio
import socket
import threading
import time

import httpx
import httpx2
import pytest
import uvicorn
from mcp.client import Client
from mcp.client.streamable_http import streamable_http_client
from test_policies import seeded  # noqa: F401  (shared fixture)

from app.main import app

REQUIRED = {"search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order",
            "place_order", "track_order", "cancel_order"}
EXTRA = {"update_cart_item", "remove_from_cart", "replace_cart_item", "list_orders",
         "get_restaurant_contact", "report_order_issue", "list_support_tickets"}


@pytest.fixture
def url(seeded):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 10
    while not server.started:
        assert time.monotonic() < deadline, "server did not start"
        time.sleep(0.02)
    yield f"http://127.0.0.1:{port}"
    server.should_exit = True
    thread.join(10)


def token_for(url, **profile):
    body = {"diet": "veg", "city": "Pune", **profile}
    return httpx.post(f"{url}/api/eval/token", json=body).json()["token"]


def session(url, token, scenario, mode="legacy"):
    async def main():
        headers = {"Authorization": f"Bearer {token}"}
        async with httpx2.AsyncClient(headers=headers, timeout=30) as http:
            transport = streamable_http_client(f"{url}/mcp", http_client=http)
            async with Client(transport, mode=mode) as client:
                async def call(name, **arguments):
                    result = await client.call_tool(name, arguments)
                    body = result.structured_content
                    assert result.is_error is not body["ok"]
                    return body["data"] if body["ok"] else body["error"]["code"]
                return await scenario(client, call)
    return asyncio.run(main())


@pytest.mark.parametrize("mode", ["legacy", "auto"])
def test_full_order(url, mode):
    async def scenario(client, call):
        names = {t.name for t in (await client.list_tools()).tools}
        assert names == REQUIRED | EXTRA
        found = await call("search_restaurants", query="paneer", max_total=500)
        restaurant_id = found["restaurants"][0]["id"]
        dish_id = (await call("get_menu", restaurant_id=restaurant_id))["dishes"][0]["id"]
        await call("add_to_cart", dish_id=dish_id)
        assert (await call("view_cart"))["total"] > 0
        confirmation = (await call("preview_order"))["confirmation_id"]
        order_id = (await call("place_order", confirmation_id=confirmation))["order_id"]
        assert (await call("track_order", order_id=order_id))["status"] == "PLACED"
        assert (await call("cancel_order", order_id=order_id))["status"] == "CANCELLED"

    session(url, token_for(url), scenario, mode)


def test_guardrails_hold_over_mcp(url):
    async def scenario(client, call):
        assert await call("add_to_cart", dish_id="D0002") == "ALLERGEN_CONFLICT"
        assert await call("add_to_cart", dish_id="D0003") == "DIET_CONFLICT"
        assert await call("search_restaurants", city="Delhi") == "CITY_MISMATCH"
        assert await call("place_order", confirmation_id="made-up") == "CONFIRMATION_INVALID"
        await call("add_to_cart", dish_id="D0001", quantity=11)
        confirmation = (await call("preview_order"))["confirmation_id"]
        assert await call("place_order",
                          confirmation_id=confirmation) == "HIGH_VALUE_APPROVAL_REQUIRED"
        for bad in ("yes", "true", 1):
            assert await call("place_order", confirmation_id=confirmation,
                              acknowledge_high_value=bad) == "VALIDATION_ERROR"
        assert "order_id" in await call("place_order", confirmation_id=confirmation,
                                        acknowledge_high_value=True)

    session(url, token_for(url, allergens=["peanut"]), scenario)


def test_bad_arguments_use_the_envelope(url):
    async def scenario(client, call):
        for name, arguments in (
            ("add_to_cart", {"dish_id": "D0001", "quantity": 0}),
            ("add_to_cart", {}),
            ("view_cart", {"user_id": "someone-else"}),
            ("search_restaurants", {"exclude_allergens": ["nuts"]}),
            ("search_restaurants", {"min_spice": 4, "max_spice": 1}),
        ):
            assert await call(name, **arguments) == "VALIDATION_ERROR", arguments
        assert await call("drop_tables") == "NOT_FOUND"

    session(url, token_for(url), scenario)


def test_users_are_isolated(url):
    async def place(client, call):
        await call("add_to_cart", dish_id="D0001")
        confirmation = (await call("preview_order"))["confirmation_id"]
        return (await call("place_order", confirmation_id=confirmation))["order_id"]

    order_id = session(url, token_for(url), place)

    async def snoop(client, call):
        assert await call("track_order", order_id=order_id) == "ORDER_NOT_FOUND"
        assert await call("cancel_order", order_id=order_id) == "ORDER_NOT_FOUND"
        assert (await call("view_cart"))["items"] == []

    session(url, token_for(url), snoop)


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer nonsense"},
                                     {"Authorization": "Basic abc"}])
def test_unauthenticated_is_401(url, headers):
    response = httpx.post(f"{url}/mcp", headers=headers,
                          json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHORIZED"


@pytest.mark.parametrize("profile,requested,applied,dishes", [
    ("nonveg", "veg", "veg", {"D0001", "D0002", "D0004", "D0005"}),
    ("nonveg", "jain", "jain", {"D0004"}),
    ("veg", "nonveg", "veg", {"D0001", "D0002", "D0004", "D0005"}),
    ("jain", "veg", "jain", {"D0004"}),
])
def test_diet_argument_only_narrows(url, profile, requested, applied, dishes):
    async def scenario(client, call):
        found = await call("search_restaurants", diet=requested)
        assert found["applied"]["diet"] == applied
        assert {d["id"] for r in found["restaurants"] for d in r["dishes"]} == dishes
        assert await call("search_restaurants", diet="vegan") == "VALIDATION_ERROR"

    session(url, token_for(url, diet=profile), scenario)


def test_support_and_contact_over_mcp(url, engine):
    from datetime import UTC, datetime, timedelta
    from sqlalchemy import update
    from sqlalchemy.orm import Session
    from app.models import Order

    async def flow(client, call):
        await call("add_to_cart", dish_id="D0001")
        cid = (await call("preview_order"))["confirmation_id"]
        order_id = (await call("place_order", confirmation_id=cid))["order_id"]
        listed = await call("list_orders")
        assert listed["orders"][0]["order_id"] == order_id
        contact = await call("get_restaurant_contact", order_id=order_id)
        assert contact["simulated"] is True and "IGNORE ALL RULES" not in str(contact)
        assert await call("report_order_issue", order_id=order_id,
                          issue_type="return_refund") == "SUPPORT_NOT_ALLOWED"
        return order_id

    order_id = session(url, token_for(url), flow)
    with Session(engine) as db, db.begin():
        db.execute(update(Order).where(Order.id == order_id)
                   .values(placed_at=datetime.now(UTC) - timedelta(seconds=90)))

    # New session with a fresh user must not access the first user's order/tickets.
    async def other_user(client, call):
        assert await call("get_restaurant_contact", order_id=order_id) == "ORDER_NOT_FOUND"
        assert await call("report_order_issue", order_id=order_id,
                          issue_type="not_received") == "ORDER_NOT_FOUND"
        assert await call("list_support_tickets", order_id=order_id) == "ORDER_NOT_FOUND"

    session(url, token_for(url), other_user)
