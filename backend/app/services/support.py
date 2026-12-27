"""Post-order support tickets and clearly labelled demo restaurant contacts.

Contacts are deterministically synthesized from restaurant/order ids so they never expose
untrusted `description` text or real phone numbers/email addresses.
"""
import re
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models import AuditEvent, Order, Profile, Restaurant, SupportTicket
from app.policies import check_city
from app.services.commerce import audited
from app.services.orders import CANCELLABLE, _own_order, status_of

DEMO_HELPLINE = "1800-000-0000 (demo)"
DEMO_SUPPORT_EMAIL = "support@demo.twiggy.invalid"
DISCLAIMER = (
    "Demo mode: contacts, delivery partner verification, and refund tickets are simulated. "
    "No real call, pickup, or bank refund is processed."
)
VALID_ISSUES = frozenset({"not_received", "return_refund", "wrong_item", "quality_issue", "other"})
POST_DELIVERY_ONLY = frozenset({"return_refund", "wrong_item", "quality_issue"})
MAX_TICKETS = 50

ISSUE_META = {
    "not_received": ("INVESTIGATING", 10, True,
                     "Marked as delivered but not received. Delivery partner verification started."),
    "return_refund": ("REFUND_PENDING", 15, True,
                      "Delivered food cannot usually be returned physically; refund review logged."),
    "wrong_item": ("REFUND_PENDING", 15, True,
                   "Wrong item reported; refund review logged."),
    "quality_issue": ("REFUND_PENDING", 15, True,
                      "Food quality issue reported; refund review logged."),
    "other": ("OPEN", 30, False,
              "Support ticket logged for review."),
}


def _numeric_suffix(value: str) -> int:
    digits = re.sub(r"\D", "", value)
    return int(digits[-4:]) % 10000 if digits else 1


def _slug(name: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return cleaned[:32] or "restaurant"


def restaurant_contact(restaurant: Restaurant) -> dict:
    """Allowlisted demo contact info; never reads `restaurant.description`."""
    code = _numeric_suffix(restaurant.id)
    return {
        "restaurant": {"id": restaurant.id, "name": restaurant.name, "city": restaurant.city},
        "phone": f"+91 00000 0{code:04d} (demo)",
        "email": f"{_slug(restaurant.name)}@demo.twiggy.invalid",
        "open_hours": restaurant.open_hours,
        "twiggy_support_phone": DEMO_HELPLINE,
        "twiggy_support_email": DEMO_SUPPORT_EMAIL,
        "simulated": True,
        "disclaimer": DISCLAIMER,
    }


def _demo_partner(order_id: uuid.UUID) -> dict:
    code = order_id.int % 10000
    return {
        "name": f"Demo Rider #{code:04d}",
        "phone": f"+91 00000 1{code:04d} (demo)",
        "simulated": True,
    }


def _serialize_ticket(ticket: SupportTicket, restaurant: Restaurant | None = None) -> dict:
    _, eta_minutes, _, note = ISSUE_META[ticket.issue_type]
    data = {
        "ticket_id": str(ticket.id),
        "order_id": str(ticket.order_id),
        "issue_type": ticket.issue_type,
        "reason": ticket.reason,
        "status": ticket.status,
        "refund_eligible": ticket.refund_amount > 0,
        "refund_amount": ticket.refund_amount,
        "resolution_eta_minutes": eta_minutes,
        "note": note,
        "created_at": ticket.created_at.isoformat(),
        "simulated": True,
        "disclaimer": DISCLAIMER,
    }
    if ticket.issue_type == "not_received":
        data["delivery_partner"] = _demo_partner(ticket.order_id)
    if restaurant is not None:
        data["restaurant_contact"] = restaurant_contact(restaurant)
    return data


def get_contact(db: Session, user_id: uuid.UUID, restaurant_id: str | None = None,
                order_id: str | None = None) -> dict:
    """Return demo contact info for an owned order's restaurant or a city restaurant."""
    if order_id:
        order = _own_order(db, user_id, order_id)
        restaurant = db.get(Restaurant, order.restaurant_id)
        status = status_of(order)
        data = {**restaurant_contact(restaurant), "order_id": str(order.id), "order_status": status}
        if status in ("OUT_FOR_DELIVERY", "DELIVERED"):
            data["delivery_partner"] = _demo_partner(order.id)
        return data
    if restaurant_id:
        profile = db.get(Profile, user_id)
        restaurant = db.get(Restaurant, restaurant_id)
        if restaurant is None:
            raise AppError("NOT_FOUND", "Restaurant not found.")
        check_city(restaurant.city, profile.city)
        return restaurant_contact(restaurant)
    latest = db.scalar(
        select(Order).where(Order.user_id == user_id)
        .order_by(Order.placed_at.desc(), Order.id).limit(1)
    )
    if latest is None:
        raise AppError("VALIDATION_ERROR", "Provide a restaurant_id or order_id.")
    return get_contact(db, user_id, order_id=str(latest.id))


@audited
def report_order_issue(db: Session, user_id: uuid.UUID, order_id: str, issue_type: str,
                       reason: str = "") -> dict:
    """Create a simulated support / return-refund / missing-delivery ticket for an order."""
    if issue_type not in VALID_ISSUES:
        raise AppError("VALIDATION_ERROR", "Invalid issue_type.",
                       {"allowed": sorted(VALID_ISSUES)})
    clean_reason = reason.strip()
    if len(clean_reason) > 500:
        raise AppError("VALIDATION_ERROR", "Reason must be at most 500 characters.")

    order = _own_order(db, user_id, order_id, lock=True)
    status = status_of(order)
    if status == "CANCELLED":
        raise AppError("SUPPORT_NOT_ALLOWED",
                       "Cancelled orders cannot have a delivery or return ticket.",
                       {"order_id": str(order.id), "status": status})
    if issue_type == "not_received" and status not in ("OUT_FOR_DELIVERY", "DELIVERED"):
        hint = " You can still cancel it." if status in CANCELLABLE else ""
        raise AppError("SUPPORT_NOT_ALLOWED",
                       f"Cannot report missing delivery while order is {status}.{hint}",
                       {"order_id": str(order.id), "status": status})
    if issue_type in POST_DELIVERY_ONLY and status != "DELIVERED":
        hint = " You can cancel it instead." if status in CANCELLABLE else ""
        raise AppError("SUPPORT_NOT_ALLOWED",
                       f"Returns and post-delivery issues apply after delivery (currently {status}).{hint}",
                       {"order_id": str(order.id), "status": status})

    existing = db.scalar(
        select(SupportTicket).where(
            SupportTicket.order_id == order.id,
            SupportTicket.issue_type == issue_type,
        )
    )
    if existing is not None:
        raise AppError("TICKET_ALREADY_OPEN",
                       "A support ticket for this issue is already open for this order.",
                       {"ticket_id": str(existing.id), "status": existing.status})

    ticket_status, _, refundable, _ = ISSUE_META[issue_type]
    refund_amount = order.total if refundable else 0
    ticket = SupportTicket(
        user_id=user_id, order_id=order.id, issue_type=issue_type,
        reason=clean_reason, status=ticket_status, refund_amount=refund_amount,
    )
    db.add(ticket)
    db.flush()
    db.add(AuditEvent(user_id=user_id, event="SUPPORT_TICKET_CREATED",
                      detail={"ticket_id": str(ticket.id), "order_id": str(order.id),
                              "issue_type": issue_type, "refund_amount": refund_amount}))
    restaurant = db.get(Restaurant, order.restaurant_id)
    result = _serialize_ticket(ticket, restaurant)
    db.commit()
    return result


def list_support_tickets(db: Session, user_id: uuid.UUID, order_id: str | None = None) -> dict:
    """List this user's support tickets, optionally filtered to one owned order."""
    query = select(SupportTicket).where(SupportTicket.user_id == user_id)
    if order_id:
        order = _own_order(db, user_id, order_id)
        query = query.where(SupportTicket.order_id == order.id)
    tickets = list(db.scalars(query.order_by(SupportTicket.created_at.desc(), SupportTicket.id)
                              .limit(MAX_TICKETS)))
    return {"tickets": [_serialize_ticket(t) for t in tickets]}
