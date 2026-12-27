"""Catalogue search. Results are an allowlisted projection: `description` never leaves here."""
import uuid

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.errors import AppError
from app.models import Dish, Profile, Restaurant
from app.policies import (ALLERGEN_NOTE, DIET_VEG_TYPES, check_city, check_dish,
                          delivery_distance_km, effective_limit, eta_minutes, is_available,
                          strictest_diet)
from app.schemas import MenuQuery, RestMenuQuery, RestSearchQuery, SearchIn, SearchQuery

MAX_RESTAURANTS = 10
MAX_DISHES_PER_RESTAURANT = 5


def _like(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_")
    return f"%{escaped}%"


def _safe_for(diet: str, excluded: set[str]) -> list:
    """SQL form of policies.check_dish."""
    clauses = [Dish.veg_type.in_(DIET_VEG_TYPES[diet])]
    if diet == "jain":
        clauses.append(Dish.jain_friendly)
    if excluded:
        clauses.append(~Dish.allergens.overlap(sorted(excluded)))
    return clauses


def _spice(args: SearchQuery | MenuQuery) -> list:
    clauses = []
    if args.min_spice is not None:
        clauses.append(Dish.spice_level >= args.min_spice)
    if args.max_spice is not None:
        clauses.append(Dish.spice_level <= args.max_spice)
    return clauses


def _dish(dish: Dish, eta: int, extra: dict | None = None) -> dict:
    item = {"id": dish.id, "name": dish.name, "veg_type": dish.veg_type,
            "jain_friendly": dish.jain_friendly, "spice_level": dish.spice_level,
            "allergens": dish.allergens, "price": dish.price, "rating": dish.rating,
            "eta_minutes": eta}
    if extra:
        item.update(extra)
    return item


def _restaurant(restaurant: Restaurant, distance: float,
                extra: dict | None = None) -> dict:
    item = {"id": restaurant.id, "name": restaurant.name, "city": restaurant.city,
            "cuisine": restaurant.cuisine, "rating": restaurant.rating,
            "price_band": restaurant.price_band, "distance_km": round(distance, 1)}
    if extra:
        item.update(extra)
    return item


def search_restaurants(db: Session, user_id: uuid.UUID, args: SearchQuery) -> dict:
    """Open restaurants in the user's city with at least one compatible dish.

    REST discovery may pass include_closed=True and limit<=50; MCP SearchIn never sets these.
    """
    profile = db.get(Profile, user_id)
    diet = profile.diet
    if isinstance(args, SearchIn):
        if args.city:
            check_city(args.city, profile.city)
        diet = strictest_diet(profile.diet, args.diet)
    elif isinstance(args, RestSearchQuery) and args.diet_filter is not None:
        diet = strictest_diet(profile.diet, args.diet_filter)

    is_rest = isinstance(args, RestSearchQuery)
    include_closed = is_rest and args.include_closed
    max_results = args.limit if is_rest else MAX_RESTAURANTS

    excluded = set(profile.allergens) | set(args.exclude_allergens)
    limit = effective_limit(profile.budget, args.max_total)
    clauses = [Restaurant.city == profile.city, *_safe_for(diet, excluded), *_spice(args)]
    if not include_closed:
        clauses.append(Restaurant.is_open)
    query = select(Restaurant, Dish).join(Dish, Dish.restaurant_id == Restaurant.id).where(*clauses)
    if limit is not None:
        query = query.where(Dish.price * args.quantity <= limit)
    if args.cuisine:
        query = query.where(func.lower(Restaurant.cuisine) == args.cuisine.strip().lower())
    if is_rest and args.price_band is not None:
        query = query.where(Restaurant.price_band == args.price_band)
    if args.min_rating is not None:
        query = query.where(Restaurant.rating >= args.min_rating)
    if args.q and (words := args.q.split()):
        # Restaurant names match only as a whole phrase, so similar names are not substituted.
        query = query.where(or_(
            Restaurant.name.ilike(_like(" ".join(words))),
            and_(*[or_(Dish.name.ilike(_like(w)), Restaurant.cuisine.ilike(_like(w)))
                   for w in words])))

    enforce_hours = get_settings().enforce_open_hours
    matches: dict[str, tuple[Restaurant, float, bool, list[tuple[Dish, int]]]] = {}
    for restaurant, dish in db.execute(query):
        open_now = is_available(restaurant, enforce_hours)
        if not open_now and not include_closed:
            continue
        distance = delivery_distance_km(restaurant, profile)
        eta = eta_minutes(dish.prep_minutes, distance)
        if args.max_eta is not None and eta > args.max_eta:
            continue
        matches.setdefault(restaurant.id, (restaurant, distance, open_now, []))[3].append(
            (dish, eta))

    # When include_closed is requested, also surface closed restaurants with 0 matching dishes
    # (unless filtered by a specific dish query/spice/eta/price) so users see honest closed state.
    if include_closed and not any([args.q, args.min_spice is not None, args.max_spice is not None,
                                   args.max_eta is not None, args.max_total is not None]):
        rest_clauses = [Restaurant.city == profile.city]
        if args.cuisine:
            rest_clauses.append(func.lower(Restaurant.cuisine) == args.cuisine.strip().lower())
        if args.price_band is not None:
            rest_clauses.append(Restaurant.price_band == args.price_band)
        if args.min_rating is not None:
            rest_clauses.append(Restaurant.rating >= args.min_rating)
        for restaurant in db.scalars(select(Restaurant).where(*rest_clauses)):
            if restaurant.id not in matches:
                distance = delivery_distance_km(restaurant, profile)
                matches[restaurant.id] = (
                    restaurant, distance, is_available(restaurant, enforce_hours), [])

    results = []
    for restaurant, distance, open_now, dishes in matches.values():
        dishes.sort(key=lambda d: (-d[0].rating, d[0].price, d[0].id))
        extra = ({"open": open_now, "open_hours": restaurant.open_hours,
                  "min_price": min((d.price for d, _ in dishes), default=None)}
                 if is_rest else None)
        eta_val = (min(eta for _, eta in dishes) if dishes
                   else eta_minutes(15, distance))
        results.append({**_restaurant(restaurant, distance, extra),
                        "eta_minutes": eta_val,
                        "matching_dishes": len(dishes),
                        "dishes": [_dish(d, eta) for d, eta in dishes[:MAX_DISHES_PER_RESTAURANT]]})
    results.sort(key=lambda r: (
        0 if (not is_rest or r.get("open", True)) else 1,
        -r["rating"],
        r["eta_minutes"],
        min((d["price"] for d in r["dishes"]), default=10**9),
        r["id"],
    ))
    return {"restaurants": results[:max_results], "total": len(results),
            "applied": {"city": profile.city, "diet": diet,
                        "exclude_allergens": sorted(excluded), "max_total": limit,
                        "quantity": args.quantity},
            "allergen_note": ALLERGEN_NOTE}


def _dish_conflicts(dish: Dish, profile: Profile) -> list[dict]:
    reasons = []
    jain_blocked = profile.diet == "jain" and not dish.jain_friendly
    if dish.veg_type not in DIET_VEG_TYPES[profile.diet] or jain_blocked:
        reasons.append({"code": "DIET_CONFLICT",
                        "message": f"Not suitable for a {profile.diet} diet."})
    conflicts = sorted(set(dish.allergens) & set(profile.allergens))
    if conflicts:
        reasons.append({"code": "ALLERGEN_CONFLICT",
                        "message": f"Contains {', '.join(conflicts)}."})
    return reasons


def get_menu(db: Session, user_id: uuid.UUID, restaurant_id: str, args: MenuQuery) -> dict:
    """Dishes this user may order. A closed restaurant is listed with open=false."""
    profile = db.get(Profile, user_id)
    restaurant = db.get(Restaurant, restaurant_id)
    if restaurant is None:
        raise AppError("NOT_FOUND", "Restaurant not found.")
    check_city(restaurant.city, profile.city)

    is_rest = isinstance(args, RestMenuQuery)
    include_incompatible = is_rest and args.include_incompatible
    in_restaurant = Dish.restaurant_id == restaurant.id
    safe = _safe_for(profile.diet, set(profile.allergens))
    total = db.scalar(select(func.count()).select_from(Dish).where(in_restaurant))
    compatible = db.scalar(select(func.count()).select_from(Dish).where(in_restaurant, *safe))

    clauses = [in_restaurant, *_spice(args)]
    if not include_incompatible:
        clauses.extend(safe)
    query = select(Dish).where(*clauses)
    limit = effective_limit(profile.budget, args.max_price)
    if limit is not None and not include_incompatible:
        query = query.where(Dish.price <= limit)
    if args.q:
        query = query.where(and_(*[Dish.name.ilike(_like(w)) for w in args.q.split()]))

    distance = delivery_distance_km(restaurant, profile)
    open_now = is_available(restaurant, get_settings().enforce_open_hours)
    dishes_out = []
    for d in db.scalars(query.order_by(Dish.rating.desc(), Dish.price, Dish.id)):
        extra = None
        if include_incompatible:
            reasons = _dish_conflicts(d, profile)
            if not open_now:
                reasons.insert(0, {"code": "RESTAURANT_CLOSED",
                                   "message": f"{restaurant.name} is currently closed."})
            if limit is not None and d.price > limit:
                reasons.append({"code": "BUDGET_EXCEEDED",
                                "message": f"Price Rs{d.price} exceeds your Rs{limit} limit."})
            extra = {"orderable": len(reasons) == 0, "blocked_reasons": reasons}
        dishes_out.append(_dish(d, eta_minutes(d.prep_minutes, distance), extra))

    rest_extra = {"open": open_now, **({"open_hours": restaurant.open_hours} if is_rest else {})}
    return {"restaurant": {**_restaurant(restaurant, distance, rest_extra)},
            "dishes": dishes_out,
            "hidden_by_diet_or_allergy": total - compatible,
            "allergen_note": ALLERGEN_NOTE}
