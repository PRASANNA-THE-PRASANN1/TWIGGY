"""Cart, preview and checkout. Function names match the MCP tools.

Every mutation locks the user's cart row, so concurrent requests from one user are serialised.
Rejected mutations are rolled back and recorded in audit_events.
"""
import functools
import hashlib
import json
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.config import get_settings
from app.errors import AppError
from app.models import (AuditEvent, Cart, CartItem, Confirmation, Dish, Order, OrderItem, Profile,
                        Restaurant)
from app.policies import (ALLERGEN_NOTE, check_budget, check_city, check_dish, check_open,
                          delivery_distance_km, effective_limit, eta_minutes)

MAX_QUANTITY = 50


def audited(action):
    @functools.wraps(action)
    def wrapper(db: Session, user_id: uuid.UUID, *args, **kwargs):
        try:
            return action(db, user_id, *args, **kwargs)
        except AppError as error:
            db.rollback()
            db.add(AuditEvent(user_id=user_id, event=error.code,
                              detail={"action": action.__name__, **error.details}))
            db.commit()
            raise
    return wrapper


def _check_quantity(quantity: int) -> None:
    if not 1 <= quantity <= MAX_QUANTITY:
        raise AppError("VALIDATION_ERROR", f"Quantity must be between 1 and {MAX_QUANTITY}.",
                       {"quantity": quantity})


def _lock_cart(db: Session, user_id: uuid.UUID) -> Cart:
    db.execute(insert(Cart).values(user_id=user_id).on_conflict_do_nothing(
        index_elements=["user_id"]))
    return db.scalar(select(Cart).where(Cart.user_id == user_id).with_for_update()
                     .execution_options(populate_existing=True))


def _profile(db: Session, user_id: uuid.UUID) -> Profile:
    """Shared lock: the profile cannot change until this transaction ends."""
    return db.get(Profile, user_id, with_for_update={"read": True}, populate_existing=True)


def _lines(db: Session, cart: Cart | None) -> list[tuple[CartItem, Dish]]:
    if cart is None:
        return []
    query = (select(CartItem, Dish).join(Dish, Dish.id == CartItem.dish_id)
             .where(CartItem.cart_id == cart.id).order_by(Dish.id)
             .execution_options(populate_existing=True))
    return [(item, dish) for item, dish in db.execute(query)]


def _total(lines) -> int:
    return sum(dish.price * item.quantity for item, dish in lines)


def _item(item: CartItem, dish: Dish) -> dict:
    return {"dish_id": dish.id, "name": dish.name, "veg_type": dish.veg_type,
            "allergens": dish.allergens, "unit_price": dish.price, "quantity": item.quantity,
            "line_total": dish.price * item.quantity}


def _issues(restaurant: Restaurant, profile: Profile, lines) -> list[dict]:
    """Why the current cart cannot be ordered (e.g. the profile changed after adding)."""
    checks = [
        (None, lambda: check_city(restaurant.city, profile.city)),
        (None, lambda: check_open(restaurant, get_settings().enforce_open_hours)),
        *[(dish.id, functools.partial(check_dish, dish, profile)) for _, dish in lines],
        (None, lambda: check_budget(_total(lines), profile.budget)),
    ]
    issues = []
    for dish_id, check in checks:
        try:
            check()
        except AppError as error:
            issues.append({"dish_id": dish_id, "code": error.code, "message": error.message})
    return issues


def _view(db: Session, user_id: uuid.UUID, cart: Cart | None) -> dict:
    profile = db.get(Profile, user_id)
    lines = _lines(db, cart)
    restaurant = db.get(Restaurant, cart.restaurant_id) if lines else None
    return {"restaurant": {"id": restaurant.id, "name": restaurant.name} if restaurant else None,
            "items": [_item(*line) for line in lines],
            "total": _total(lines),
            "budget": profile.budget,
            "version": cart.version if cart else 1,
            "issues": _issues(restaurant, profile, lines) if restaurant else []}


def _save(db: Session, user_id: uuid.UUID, cart: Cart) -> dict:
    """Bump the version (which invalidates previews), commit and return the new cart."""
    db.flush()
    if not _lines(db, cart):
        cart.restaurant_id = None
    cart.version += 1
    db.commit()
    return _view(db, user_id, cart)


def _orderable_dish(db: Session, dish_id: str, profile: Profile) -> tuple[Dish, Restaurant]:
    dish = db.get(Dish, dish_id)
    if dish is None:
        raise AppError("NOT_FOUND", "Dish not found.", {"dish_id": dish_id})
    restaurant = db.get(Restaurant, dish.restaurant_id)
    check_city(restaurant.city, profile.city)
    check_open(restaurant, get_settings().enforce_open_hours)
    check_dish(dish, profile)
    return dish, restaurant


def _cart_line(lines, dish_id: str) -> tuple[CartItem, Dish]:
    for item, dish in lines:
        if dish.id == dish_id:
            return item, dish
    raise AppError("NOT_FOUND", "This dish is not in the cart.", {"dish_id": dish_id})


def _check_same_restaurant(cart: Cart, restaurant: Restaurant) -> None:
    if cart.restaurant_id not in (None, restaurant.id):
        raise AppError("RESTAURANT_MISMATCH",
                       "A cart holds one restaurant. Remove the current items first.",
                       {"cart_restaurant_id": cart.restaurant_id})


def view_cart(db: Session, user_id: uuid.UUID) -> dict:
    return _view(db, user_id, db.scalar(select(Cart).where(Cart.user_id == user_id)))


@audited
def add_to_cart(db: Session, user_id: uuid.UUID, dish_id: str, quantity: int = 1) -> dict:
    _check_quantity(quantity)
    cart = _lock_cart(db, user_id)
    profile = _profile(db, user_id)
    dish, restaurant = _orderable_dish(db, dish_id, profile)
    _check_same_restaurant(cart, restaurant)
    lines = _lines(db, cart)
    existing = next((item for item, d in lines if d.id == dish.id), None)
    _check_quantity(quantity + (existing.quantity if existing else 0))
    check_budget(_total(lines) + dish.price * quantity, profile.budget)
    if existing:
        existing.quantity += quantity
    else:
        db.add(CartItem(cart_id=cart.id, dish_id=dish.id, quantity=quantity))
    cart.restaurant_id = restaurant.id
    return _save(db, user_id, cart)


@audited
def update_cart_item(db: Session, user_id: uuid.UUID, dish_id: str, quantity: int) -> dict:
    _check_quantity(quantity)
    cart = _lock_cart(db, user_id)
    profile = _profile(db, user_id)
    lines = _lines(db, cart)
    item, _ = _cart_line(lines, dish_id)
    dish, _ = _orderable_dish(db, dish_id, profile)
    if quantity == item.quantity:
        db.commit()
        return _view(db, user_id, cart)
    if quantity > item.quantity:  # reducing is always allowed, even while over budget
        check_budget(_total(lines) + dish.price * (quantity - item.quantity), profile.budget)
    item.quantity = quantity
    return _save(db, user_id, cart)


@audited
def remove_from_cart(db: Session, user_id: uuid.UUID, dish_id: str) -> dict:
    cart = _lock_cart(db, user_id)
    item, _ = _cart_line(_lines(db, cart), dish_id)
    db.delete(item)
    return _save(db, user_id, cart)


@audited
def replace_cart_item(db: Session, user_id: uuid.UUID, old_dish_id: str, new_dish_id: str,
                      quantity: int | None = None) -> dict:
    """Atomic swap: on any failure the cart is left unchanged."""
    cart = _lock_cart(db, user_id)
    profile = _profile(db, user_id)
    lines = _lines(db, cart)
    old_item, old_dish = _cart_line(lines, old_dish_id)
    quantity = old_item.quantity if quantity is None else quantity
    _check_quantity(quantity)
    dish, restaurant = _orderable_dish(db, new_dish_id, profile)
    rest = [(item, d) for item, d in lines if d.id != old_dish.id]
    if rest:  # swapping the only item may also change restaurant
        _check_same_restaurant(cart, restaurant)
    existing = next((item for item, d in rest if d.id == dish.id), None)
    _check_quantity(quantity + (existing.quantity if existing else 0))
    new_total = _total(rest) + dish.price * quantity
    if new_total > _total(lines):
        check_budget(new_total, profile.budget)
    db.delete(old_item)
    db.flush()
    if existing:
        existing.quantity += quantity
    else:
        db.add(CartItem(cart_id=cart.id, dish_id=dish.id, quantity=quantity))
    cart.restaurant_id = restaurant.id
    return _save(db, user_id, cart)


def _checkout_state(db: Session, profile: Profile, cart: Cart, max_total: int | None):
    """Run every policy on the whole cart and return what is being bought."""
    lines = _lines(db, cart)
    if not lines:
        raise AppError("CART_EMPTY", "The cart is empty.")
    restaurant = db.get(Restaurant, cart.restaurant_id, populate_existing=True)
    check_city(restaurant.city, profile.city)
    check_open(restaurant, get_settings().enforce_open_hours)
    for _, dish in lines:
        check_dish(dish, profile)
    total = _total(lines)
    check_budget(total, effective_limit(profile.budget, max_total))
    eta = eta_minutes(max(dish.prep_minutes for _, dish in lines),
                      delivery_distance_km(restaurant, profile))
    return lines, restaurant, total, eta


def _snapshot_hash(restaurant: Restaurant, lines) -> str:
    snapshot = [restaurant.id, [[d.id, i.quantity, d.price] for i, d in lines]]
    return hashlib.sha256(json.dumps(snapshot).encode()).hexdigest()


@audited
def preview_order(db: Session, user_id: uuid.UUID, max_total: int | None = None) -> dict:
    if max_total is not None and max_total <= 0:
        raise AppError("VALIDATION_ERROR", "max_total must be positive.")
    settings = get_settings()
    cart = _lock_cart(db, user_id)
    profile = _profile(db, user_id)
    lines, restaurant, total, eta = _checkout_state(db, profile, cart, max_total)

    # Only the latest preview can be used.
    db.execute(update(Confirmation).where(Confirmation.user_id == user_id,
                                          Confirmation.approval_state == "pending")
               .values(approval_state="superseded"))
    confirmation = Confirmation(
        id=secrets.token_urlsafe(32), user_id=user_id, cart_id=cart.id,
        cart_version=cart.version, cart_snapshot_hash=_snapshot_hash(restaurant, lines),
        profile_version=profile.version, total_amount=total,
        expires_at=datetime.now(UTC) + timedelta(seconds=settings.confirmation_ttl_seconds))
    db.add(confirmation)
    result = {"confirmation_id": confirmation.id,
              "expires_at": confirmation.expires_at.isoformat(),
              "restaurant": {"id": restaurant.id, "name": restaurant.name},
              "items": [_item(*line) for line in lines],
              "total": total, "eta_minutes": eta,
              "requires_high_value_acknowledgement": total > settings.high_value_threshold,
              "allergen_note": ALLERGEN_NOTE}
    db.commit()
    return result


@audited
def place_order(db: Session, user_id: uuid.UUID, confirmation_id: str,
                acknowledge_high_value: bool = False) -> dict:
    cart = _lock_cart(db, user_id)
    profile = _profile(db, user_id)
    confirmation = db.get(Confirmation, confirmation_id, with_for_update=True,
                          populate_existing=True)
    # Another user's id looks exactly like an unknown one.
    if confirmation is None or confirmation.user_id != user_id:
        raise AppError("CONFIRMATION_INVALID", "Unknown confirmation. Preview the order again.")
    if confirmation.used_at is not None:
        raise AppError("CONFIRMATION_USED", "This confirmation has already been used.")
    if confirmation.approval_state != "pending":
        raise AppError("CONFIRMATION_INVALID", "A newer preview replaced this confirmation.")
    if confirmation.expires_at <= datetime.now(UTC):
        raise AppError("CONFIRMATION_EXPIRED", "Confirmation expired. Preview the order again.")
    changed = AppError("CART_CHANGED", "Cart or profile changed. Preview the order again.")
    if (cart.version, profile.version) != (confirmation.cart_version,
                                           confirmation.profile_version):
        raise changed
    lines, restaurant, total, eta = _checkout_state(db, profile, cart, None)
    if _snapshot_hash(restaurant, lines) != confirmation.cart_snapshot_hash:
        raise changed  # e.g. a price update
    if total > get_settings().high_value_threshold and acknowledge_high_value is not True:
        raise AppError("HIGH_VALUE_APPROVAL_REQUIRED",
                       "This order needs a separate high-value approval.",
                       {"total": total, "threshold": get_settings().high_value_threshold})

    order = Order(user_id=user_id, restaurant_id=restaurant.id, confirmation_id=confirmation.id,
                  total=total, eta_minutes=eta)
    db.add(order)
    db.flush()
    for item, dish in lines:
        db.add(OrderItem(order_id=order.id, dish_id=dish.id, name=dish.name,
                         unit_price=dish.price, quantity=item.quantity))
        db.delete(item)
    confirmation.used_at = datetime.now(UTC)
    confirmation.approval_state = "used"
    cart.restaurant_id = None
    cart.version += 1
    db.add(AuditEvent(user_id=user_id, event="ORDER_PLACED",
                      detail={"order_id": str(order.id), "total": total}))
    result = {"order_id": str(order.id), "status": "PLACED",
              "restaurant": {"id": restaurant.id, "name": restaurant.name},
              "total": total, "eta_minutes": eta}
    db.commit()
    return result
