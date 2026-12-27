"""Real-history preference memory derived strictly from this user's own orders.

Every previously ordered dish is re-checked against the user's current diet, allergens, city,
and restaurant open status so stale preferences never produce unsafe recommendations.
"""
import statistics
import uuid
from collections import Counter

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.errors import AppError
from app.models import Dish, Order, OrderItem, Profile, Restaurant
from app.policies import (ALLERGEN_NOTE, check_city, check_dish, check_open,
                          delivery_distance_km, eta_minutes)

MAX_RECENT_ORDERS = 50
MAX_FREQUENT_DISHES = 6


def _dish_compatible(dish: Dish, restaurant: Restaurant, profile: Profile,
                     enforce_hours: bool) -> bool:
    try:
        check_city(restaurant.city, profile.city)
        check_open(restaurant, enforce_hours)
        check_dish(dish, profile)
        return True
    except AppError:
        return False


def get_personalization(db: Session, user_id: uuid.UUID) -> dict:
    """Return real, profile-safe order-history insights for the authenticated user."""
    profile = db.get(Profile, user_id)
    orders = list(db.scalars(
        select(Order)
        .where(Order.user_id == user_id, Order.cancelled_at.is_(None))
        .order_by(Order.placed_at.desc(), Order.id)
        .limit(MAX_RECENT_ORDERS)
    ))
    if not orders:
        return {
            "order_count": 0,
            "usual_restaurant": None,
            "frequent_dishes": [],
            "preferred_cuisines": [],
            "typical_order_total": None,
            "excluded_from_history": 0,
            "allergen_note": ALLERGEN_NOTE,
        }

    order_map = {o.id: o for o in orders}
    items = list(db.scalars(
        select(OrderItem).where(OrderItem.order_id.in_(order_map.keys()))
    ))
    dish_ids = {i.dish_id for i in items}
    restaurant_ids = {o.restaurant_id for o in orders}
    dishes = {d.id: d for d in db.scalars(select(Dish).where(Dish.id.in_(dish_ids)))}
    restaurants = {r.id: r for r in db.scalars(
        select(Restaurant).where(Restaurant.id.in_(restaurant_ids)))}

    enforce_hours = get_settings().enforce_open_hours
    dish_stats: dict[str, dict] = {}
    excluded_ids: set[str] = set()
    cuisine_counts: Counter[str] = Counter()
    restaurant_counts: Counter[str] = Counter()
    compatible_restaurants: set[str] = set()

    for order in orders:
        rest = restaurants.get(order.restaurant_id)
        if rest is not None:
            cuisine_counts[rest.cuisine] += 1
            restaurant_counts[rest.id] += 1

    for item in items:
        dish = dishes.get(item.dish_id)
        order = order_map[item.order_id]
        rest = restaurants.get(order.restaurant_id)
        if dish is None or rest is None:
            continue
        if not _dish_compatible(dish, rest, profile, enforce_hours):
            excluded_ids.add(dish.id)
            continue
        compatible_restaurants.add(rest.id)
        entry = dish_stats.get(dish.id)
        if entry is None:
            distance = delivery_distance_km(rest, profile)
            dish_stats[dish.id] = {
                "dish_id": dish.id,
                "name": dish.name,
                "restaurant_id": rest.id,
                "restaurant_name": rest.name,
                "cuisine": rest.cuisine,
                "price": dish.price,
                "veg_type": dish.veg_type,
                "jain_friendly": dish.jain_friendly,
                "spice_level": dish.spice_level,
                "allergens": dish.allergens,
                "rating": dish.rating,
                "eta_minutes": eta_minutes(dish.prep_minutes, distance),
                "times_ordered": 1,
                "total_quantity": item.quantity,
                "last_ordered_at": order.placed_at.isoformat(),
                "within_budget": profile.budget is None or dish.price <= profile.budget,
            }
        else:
            entry["times_ordered"] += 1
            entry["total_quantity"] += item.quantity
            if order.placed_at.isoformat() > entry["last_ordered_at"]:
                entry["last_ordered_at"] = order.placed_at.isoformat()

    frequent = sorted(
        dish_stats.values(),
        key=lambda d: (-d["times_ordered"], -d["total_quantity"], d["last_ordered_at"], d["dish_id"]),
    )
    # Re-sort ties by most recent first.
    frequent.sort(key=lambda d: d["last_ordered_at"], reverse=True)
    frequent.sort(key=lambda d: (d["times_ordered"], d["total_quantity"]), reverse=True)

    usual_restaurant = None
    for rid, count in restaurant_counts.most_common():
        if rid in compatible_restaurants:
            rest = restaurants[rid]
            usual_restaurant = {
                "id": rest.id,
                "name": rest.name,
                "cuisine": rest.cuisine,
                "rating": rest.rating,
                "order_count": count,
                "open": True,
            }
            break

    typical = int(round(statistics.median(o.total for o in orders)))
    return {
        "order_count": len(orders),
        "usual_restaurant": usual_restaurant,
        "frequent_dishes": frequent[:MAX_FREQUENT_DISHES],
        "preferred_cuisines": [
            {"cuisine": c, "count": n} for c, n in cuisine_counts.most_common(4)
        ],
        "typical_order_total": typical,
        "excluded_from_history": len(excluded_ids),
        "allergen_note": ALLERGEN_NOTE,
    }


def memory_summary(db: Session, user_id: uuid.UUID) -> str:
    """Compact safe-only history line for Genie's system prompt (G2)."""
    data = get_personalization(db, user_id)
    if data["order_count"] == 0 or not data["frequent_dishes"]:
        return ""
    usual = data["usual_restaurant"]
    dishes = "; ".join(
        f"{d['dish_id']} {d['name']} at {d['restaurant_name']} (Rs{d['price']}, {d['times_ordered']}x)"
        for d in data["frequent_dishes"][:4]
    )
    prefix = (f"Past order memory ({data['order_count']} completed orders, "
              f"typical total Rs{data['typical_order_total']}")
    if usual:
        prefix += f", usual restaurant {usual['name']} [{usual['id']}]"
    prefix += "): "
    note = (" All listed items pass current diet/allergen/city/open checks."
            + (f" ({data['excluded_from_history']} older items hidden due to current restrictions.)"
               if data["excluded_from_history"] else ""))
    return prefix + dishes + "." + note
