"""Order history, tracking and cancellation.

Tracking is simulated: status is derived from the order's timestamps, never stored.
Function names match the MCP tools.
"""
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.errors import AppError
from app.models import AuditEvent, Order, OrderItem, Restaurant
from app.services.commerce import audited

STATUSES = ("PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED")
DEMO_OFFSETS = (0, 10, 20, 40, 60)  # seconds: full lifecycle in about a minute
CANCELLABLE = frozenset({"PLACED", "ACCEPTED"})
FINAL = frozenset({"DELIVERED", "CANCELLED"})
MAX_HISTORY = 50


def _offsets(order: Order) -> tuple[float, ...]:
    """Seconds after placement at which each status begins."""
    if get_settings().demo_tracking:
        return DEMO_OFFSETS
    delivered = max(order.eta_minutes, 4) * 60
    return (0, 60, 120, max(delivered * 0.6, 150), delivered)


def status_of(order: Order, now: datetime | None = None) -> str:
    if order.cancelled_at is not None:
        return "CANCELLED"
    elapsed = ((now or datetime.now(UTC)) - order.placed_at).total_seconds()
    reached = [s for s, offset in zip(STATUSES, _offsets(order)) if elapsed >= offset]
    return reached[-1] if reached else "PLACED"


def _timeline(order: Order, status: str) -> list[dict]:
    steps = [{"status": s, "at": (order.placed_at + timedelta(seconds=o)).isoformat()}
             for s, o in zip(STATUSES, _offsets(order))]
    if status == "CANCELLED":
        kept = [step for step, o in zip(steps, _offsets(order))
                if order.placed_at + timedelta(seconds=o) <= order.cancelled_at]
        return [{**step, "reached": True} for step in kept] + [
            {"status": "CANCELLED", "at": order.cancelled_at.isoformat(), "reached": True}]
    current = STATUSES.index(status)
    return [{**step, "reached": i <= current} for i, step in enumerate(steps)]


def _serialize(db: Session, orders: list[Order]) -> list[dict]:
    if not orders:
        return []
    items: dict[uuid.UUID, list[dict]] = {}
    query = (select(OrderItem).where(OrderItem.order_id.in_([o.id for o in orders]))
             .order_by(OrderItem.dish_id))
    for item in db.scalars(query):
        items.setdefault(item.order_id, []).append(
            {"dish_id": item.dish_id, "name": item.name, "unit_price": item.unit_price,
             "quantity": item.quantity, "line_total": item.unit_price * item.quantity})
    names = dict(db.execute(select(Restaurant.id, Restaurant.name).where(
        Restaurant.id.in_({o.restaurant_id for o in orders}))).all())
    now = datetime.now(UTC)
    result = []
    for order in orders:
        status = status_of(order, now)
        result.append({
            "order_id": str(order.id), "status": status,
            "restaurant": {"id": order.restaurant_id, "name": names[order.restaurant_id]},
            "items": items.get(order.id, []), "total": order.total,
            "eta_minutes": order.eta_minutes, "placed_at": order.placed_at.isoformat(),
            "cancelled_at": order.cancelled_at.isoformat() if order.cancelled_at else None,
            "cancellable": status in CANCELLABLE, "timeline": _timeline(order, status),
            "simulated": True})
    return result


def _own_order(db: Session, user_id: uuid.UUID, order_id: str, lock: bool = False) -> Order:
    """Another user's order is indistinguishable from a missing one."""
    query = select(Order).where(Order.user_id == user_id)
    try:
        query = query.where(Order.id == uuid.UUID(str(order_id)))
    except ValueError:
        raise AppError("ORDER_NOT_FOUND", "Order not found.") from None
    if lock:
        query = query.with_for_update()
    order = db.scalar(query.execution_options(populate_existing=True))
    if order is None:
        raise AppError("ORDER_NOT_FOUND", "Order not found.")
    return order


def list_orders(db: Session, user_id: uuid.UUID) -> dict:
    query = (select(Order).where(Order.user_id == user_id)
             .order_by(Order.placed_at.desc(), Order.id).limit(MAX_HISTORY))
    return {"orders": _serialize(db, list(db.scalars(query)))}


def track_order(db: Session, user_id: uuid.UUID, order_id: str) -> dict:
    return _serialize(db, [_own_order(db, user_id, order_id)])[0]


@audited
def cancel_order(db: Session, user_id: uuid.UUID, order_id: str) -> dict:
    order = _own_order(db, user_id, order_id, lock=True)
    status = status_of(order)
    if status not in CANCELLABLE:
        raise AppError("CANCEL_NOT_ALLOWED", f"An order that is {status} cannot be cancelled.",
                       {"order_id": str(order.id), "status": status})
    order.cancelled_at = datetime.now(UTC)
    db.add(AuditEvent(user_id=user_id, event="ORDER_CANCELLED",
                      detail={"order_id": str(order.id)}))
    result = _serialize(db, [order])[0]
    db.commit()
    return result
