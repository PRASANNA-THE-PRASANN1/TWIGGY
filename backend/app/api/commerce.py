import asyncio
import json
import time
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.auth import current_user_id
from app.db import get_db, get_sessionmaker
from app.schemas import (CartItemIn, PlaceOrderIn, PreviewIn, QuantityIn,
                         RestMenuQuery, RestSearchQuery, SupportTicketIn)
from app.services import catalog, commerce, orders, personalization, support

router = APIRouter(prefix="/api/v1")

POLL_SECONDS = 1.0
HEARTBEAT_SECONDS = 15
MAX_STREAM_SECONDS = 3600  # clients reconnect after this


@router.get("/restaurants")
def list_restaurants(args: Annotated[RestSearchQuery, Query()],
                     user_id: uuid.UUID = Depends(current_user_id),
                     db: Session = Depends(get_db)):
    return {"ok": True, "data": catalog.search_restaurants(db, user_id, args)}


@router.get("/restaurants/{restaurant_id}/menu")
def menu(restaurant_id: str, args: Annotated[RestMenuQuery, Query()],
         user_id: uuid.UUID = Depends(current_user_id), db: Session = Depends(get_db)):
    return {"ok": True, "data": catalog.get_menu(db, user_id, restaurant_id, args)}


@router.get("/personalization")
def read_personalization(user_id: uuid.UUID = Depends(current_user_id),
                         db: Session = Depends(get_db)):
    return {"ok": True, "data": personalization.get_personalization(db, user_id)}


@router.get("/cart")
def view_cart(user_id: uuid.UUID = Depends(current_user_id), db: Session = Depends(get_db)):
    return {"ok": True, "data": commerce.view_cart(db, user_id)}


@router.post("/cart/items")
def add_item(body: CartItemIn, user_id: uuid.UUID = Depends(current_user_id),
             db: Session = Depends(get_db)):
    return {"ok": True, "data": commerce.add_to_cart(db, user_id, body.dish_id, body.quantity)}


@router.patch("/cart/items/{dish_id}")
def update_item(dish_id: str, body: QuantityIn, user_id: uuid.UUID = Depends(current_user_id),
                db: Session = Depends(get_db)):
    return {"ok": True, "data": commerce.update_cart_item(db, user_id, dish_id, body.quantity)}


@router.delete("/cart/items/{dish_id}")
def remove_item(dish_id: str, user_id: uuid.UUID = Depends(current_user_id),
                db: Session = Depends(get_db)):
    return {"ok": True, "data": commerce.remove_from_cart(db, user_id, dish_id)}


@router.post("/cart/preview")
def preview(body: PreviewIn | None = None, user_id: uuid.UUID = Depends(current_user_id),
            db: Session = Depends(get_db)):
    max_total = body.max_total if body else None
    return {"ok": True, "data": commerce.preview_order(db, user_id, max_total)}


@router.post("/orders", status_code=201)
def place_order(body: PlaceOrderIn, user_id: uuid.UUID = Depends(current_user_id),
                db: Session = Depends(get_db)):
    data = commerce.place_order(db, user_id, body.confirmation_id, body.acknowledge_high_value)
    return {"ok": True, "data": data}


@router.get("/orders")
def order_history(user_id: uuid.UUID = Depends(current_user_id), db: Session = Depends(get_db)):
    return {"ok": True, "data": orders.list_orders(db, user_id)}


@router.get("/orders/{order_id}")
def get_order(order_id: str, user_id: uuid.UUID = Depends(current_user_id),
              db: Session = Depends(get_db)):
    return {"ok": True, "data": orders.track_order(db, user_id, order_id)}


@router.post("/orders/{order_id}/cancel")
def cancel(order_id: str, user_id: uuid.UUID = Depends(current_user_id),
           db: Session = Depends(get_db)):
    return {"ok": True, "data": orders.cancel_order(db, user_id, order_id)}


def _snapshot(user_id: uuid.UUID, order_id: str) -> dict:
    with get_sessionmaker()() as db:  # short-lived: a stream must not hold a connection
        return orders.track_order(db, user_id, order_id)


async def _events(user_id: uuid.UUID, order_id: str, order: dict):
    """One `status` event now and on every change; ends at a final status."""
    started = last_sent = time.monotonic()
    previous = None
    while True:
        if order["status"] != previous:
            previous, last_sent = order["status"], time.monotonic()
            yield f"event: status\ndata: {json.dumps(order)}\n\n"
        elif time.monotonic() - last_sent >= HEARTBEAT_SECONDS:
            last_sent = time.monotonic()
            yield ": keep-alive\n\n"
        if previous in orders.FINAL or time.monotonic() - started > MAX_STREAM_SECONDS:
            return
        await asyncio.sleep(POLL_SECONDS)
        order = await run_in_threadpool(_snapshot, user_id, order_id)


@router.get("/orders/{order_id}/events")
def order_events(order_id: str, user_id: uuid.UUID = Depends(current_user_id),
                 db: Session = Depends(get_db)):
    """SSE. Clients must use fetch() so the token stays in the Authorization header."""
    order = orders.track_order(db, user_id, order_id)  # 404 before the stream starts
    db.close()
    return StreamingResponse(_events(user_id, order_id, order), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/restaurants/{restaurant_id}/contact")
def restaurant_contact(restaurant_id: str, user_id: uuid.UUID = Depends(current_user_id),
                       db: Session = Depends(get_db)):
    return {"ok": True, "data": support.get_contact(db, user_id, restaurant_id=restaurant_id)}


@router.get("/orders/{order_id}/contact")
def order_contact(order_id: str, user_id: uuid.UUID = Depends(current_user_id),
                  db: Session = Depends(get_db)):
    return {"ok": True, "data": support.get_contact(db, user_id, order_id=order_id)}


@router.post("/orders/{order_id}/support", status_code=201)
def create_support_ticket(order_id: str, body: SupportTicketIn,
                          user_id: uuid.UUID = Depends(current_user_id),
                          db: Session = Depends(get_db)):
    data = support.report_order_issue(db, user_id, order_id, body.issue_type, body.reason)
    return {"ok": True, "data": data}


@router.get("/support/tickets")
def list_tickets(order_id: str | None = None, user_id: uuid.UUID = Depends(current_user_id),
                 db: Session = Depends(get_db)):
    return {"ok": True, "data": support.list_support_tickets(db, user_id, order_id=order_id)}
