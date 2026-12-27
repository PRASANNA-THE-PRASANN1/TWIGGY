"""Deterministic business rules shared by search, cart, checkout, REST and MCP."""
import math
from collections.abc import Iterable
from datetime import datetime, time, timedelta, timezone

from app.errors import AppError
from app.models import Dish, Profile, Restaurant

SPEED_KMH = 25
IST = timezone(timedelta(hours=5, minutes=30))
ALLERGEN_NOTE = "Based on listed allergens only; cross-contamination is not known."

# Fallback for profiles without coordinates.
CITY_CENTRES = {
    "Bengaluru": (12.9716, 77.5946), "Mumbai": (19.0760, 72.8777),
    "Delhi": (28.6139, 77.2090), "Hyderabad": (17.3850, 78.4867),
    "Chennai": (13.0827, 80.2707), "Pune": (18.5204, 73.8567),
}

# Only unambiguous or strictly-safer aliases. "nuts" is deliberately absent: ask the user.
ALLERGEN_ALIASES = {
    "peanuts": "peanut", "groundnut": "peanut", "groundnuts": "peanut",
    "moongfali": "peanut", "mungfali": "peanut",
    "eggs": "egg", "anda": "egg", "ande": "egg",
    "soya": "soy",
    "milk": "dairy", "milk products": "dairy", "lactose": "dairy", "doodh": "dairy",
    "tree nut": "tree_nut", "tree nuts": "tree_nut", "tree-nut": "tree_nut",
}

DIET_VEG_TYPES = {
    "veg": ("veg",), "jain": ("veg",),
    "eggetarian": ("veg", "egg"), "nonveg": ("veg", "egg", "nonveg"),
}

STRICTNESS = ("jain", "veg", "eggetarian", "nonveg")  # each allows a subset of the next


def strictest_diet(profile_diet: str, requested: str | None) -> str:
    """A request can narrow the profile diet, never widen it."""
    return min(profile_diet, requested or profile_diet, key=STRICTNESS.index)


def normalize_allergen(value: str) -> str:
    """Unknown values are returned as-is so validation rejects them."""
    cleaned = " ".join(value.lower().split())
    return ALLERGEN_ALIASES.get(cleaned, cleaned)


def check_dish(dish: Dish, profile: Profile, extra_allergens: Iterable[str] = ()) -> None:
    jain_blocked = profile.diet == "jain" and not dish.jain_friendly
    if dish.veg_type not in DIET_VEG_TYPES[profile.diet] or jain_blocked:
        raise AppError("DIET_CONFLICT", f"This dish is not suitable for a {profile.diet} diet.",
                       {"dish_id": dish.id, "diet": profile.diet})
    conflicts = sorted(set(dish.allergens) & (set(profile.allergens) | set(extra_allergens)))
    if conflicts:
        raise AppError("ALLERGEN_CONFLICT", f"This dish contains {', '.join(conflicts)}.",
                       {"dish_id": dish.id, "allergens": conflicts})


def check_city(restaurant_city: str, profile_city: str) -> None:
    if restaurant_city != profile_city:
        raise AppError("CITY_MISMATCH", f"Only restaurants in {profile_city} can be used.",
                       {"profile_city": profile_city, "requested_city": restaurant_city})


def effective_limit(budget: int | None, max_total: int | None) -> int | None:
    """A request can tighten the profile budget, never raise it."""
    limits = [v for v in (budget, max_total) if v is not None]
    return min(limits) if limits else None


def check_budget(total: int, limit: int | None) -> None:
    if limit is not None and total > limit:
        raise AppError("BUDGET_EXCEEDED", f"Total Rs{total} exceeds the limit of Rs{limit}.",
                       {"total": total, "limit": limit})


def within_hours(open_hours: str, now: time) -> bool:
    start, end = (time.fromisoformat(part) for part in open_hours.split("-"))
    if start <= end:
        return start <= now < end
    return now >= start or now < end  # window crosses midnight


def is_available(restaurant: Restaurant, enforce_hours: bool, now: datetime | None = None) -> bool:
    if not restaurant.is_open:
        return False
    local = (now or datetime.now(IST)).astimezone(IST)
    return not enforce_hours or within_hours(restaurant.open_hours, local.time())


def check_open(restaurant: Restaurant, enforce_hours: bool, now: datetime | None = None) -> None:
    if not is_available(restaurant, enforce_hours, now):
        raise AppError("RESTAURANT_CLOSED", f"{restaurant.name} is not taking orders.",
                       {"restaurant_id": restaurant.id})


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (math.sin((p2 - p1) / 2) ** 2
         + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2)
    return 2 * 6371.0 * math.asin(math.sqrt(a))


def delivery_distance_km(restaurant: Restaurant, profile: Profile) -> float:
    if profile.lat is None or profile.lng is None:
        lat, lng = CITY_CENTRES[profile.city]
    else:
        lat, lng = profile.lat, profile.lng
    return haversine_km(restaurant.lat, restaurant.lng, lat, lng)


def eta_minutes(prep_minutes: int, distance_km: float) -> int:
    """Pass the maximum prep time of the items (parallel preparation)."""
    return prep_minutes + math.ceil(60 * distance_km / SPEED_KMH)
