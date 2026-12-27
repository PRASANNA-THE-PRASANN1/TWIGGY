"""Opt-in extended variety catalogue (48/48 city x cuisine, all diets, allergen-free, price_band 1-4).

Keeps the official read-only challenge dataset (`data/restaurants.json`, `data/dishes.json`:
120 restaurants R001-R120, 3,000 dishes D0001-D3000) completely untouched so automated grading
and `evals/runner.py` remain valid.

Usage:
    python seed_extended.py --check    # validate JSON files and print coverage matrix
    python seed_extended.py            # idempotently upsert R121+ / D3001+ into PostgreSQL
    python seed_extended.py --remove   # remove unused extended rows (returns DB to 120 / 3,000)
"""
import json
import sys
from pathlib import Path

from pydantic import ValidationError

from seed import DATA_DIR, DishRow, RestaurantRow, upsert

EXT_DIR = DATA_DIR / "extended"
REST_FILE = EXT_DIR / "restaurants_extended.json"
DISH_FILE = EXT_DIR / "dishes_extended.json"

CITY_CENTRES = {
    "Bengaluru": (12.9716, 77.5946),
    "Mumbai": (19.0760, 72.8777),
    "Delhi": (28.6139, 77.2090),
    "Hyderabad": (17.3850, 78.4867),
    "Chennai": (13.0827, 80.2707),
    "Pune": (18.5204, 73.8567),
}

# (city, cuisine, name, price_band, open_hours, rating, lat_offset, lng_offset)
EXTENDED_RESTAURANTS_SPEC: list[tuple[str, str, str, int, str, float, float, float]] = [
    # Bengaluru (+4 -> 24 total; fills Biryani, Healthy, Seafood + price_band=4 late-night Soy-Free Chinese)
    ("Bengaluru", "Biryani", "Nizam Heritage Biryani", 2, "10:00-23:00", 4.6, 0.008, 0.007),
    ("Bengaluru", "Healthy", "Indiranagar Green Bowls", 2, "10:00-23:00", 4.5, -0.007, 0.009),
    ("Bengaluru", "Seafood", "Malabar Coast Kitchen", 3, "10:00-23:00", 4.4, 0.009, -0.008),
    ("Bengaluru", "Chinese", "Soy-Free Wok Studio", 4, "18:00-02:00", 4.7, -0.005, -0.006),
    # Chennai (+4 -> 24 total; fills Desserts, open North Indian, Street Food + price_band=4 Soy-Free Chinese)
    ("Chennai", "Desserts", "Madras Sweet Studio", 1, "10:00-23:00", 4.5, 0.006, 0.005),
    ("Chennai", "North Indian", "Royal Tandoor Haveli", 2, "10:00-23:00", 4.4, -0.008, 0.007),
    ("Chennai", "Street Food", "Marina Chaat Bazaar", 1, "10:00-23:00", 4.3, 0.005, -0.007),
    ("Chennai", "Chinese", "Soy-Free Wok Bay", 4, "18:00-02:00", 4.6, -0.006, -0.005),
    # Delhi (+3 -> 23 total; fills Biryani, South Indian + price_band=4 late-night Soy-Free Chinese)
    ("Delhi", "Biryani", "Dilli Dum Biryani House", 2, "10:00-23:00", 4.6, 0.007, 0.006),
    ("Delhi", "South Indian", "Connaught Tiffin Room", 2, "10:00-23:00", 4.5, -0.006, 0.008),
    ("Delhi", "Chinese", "Soy-Free Imperial Wok", 4, "18:00-02:00", 4.7, 0.004, -0.007),
    # Hyderabad (+4 -> 24 total; fills Chinese [soy-free, pb=4], Desserts, North Indian, Street Food)
    ("Hyderabad", "Chinese", "Soy-Free Pearl Wok", 4, "18:00-02:00", 4.7, 0.006, 0.005),
    ("Hyderabad", "Desserts", "Jubilee Mithai & Sorbet", 1, "10:00-23:00", 4.5, -0.007, 0.006),
    ("Hyderabad", "North Indian", "Banjara Tandoor Kitchen", 2, "10:00-23:00", 4.4, 0.008, -0.006),
    ("Hyderabad", "Street Food", "Charminar Chaat Co", 1, "10:00-23:00", 4.3, -0.005, -0.007),
    # Mumbai (+3 -> 23 total; fills Desserts, North Indian + price_band=4 Soy-Free Chinese)
    ("Mumbai", "Desserts", "Colaba Patisserie & Mithai", 1, "10:00-23:00", 4.6, 0.005, 0.006),
    ("Mumbai", "North Indian", "Bandra Spice Darbar", 2, "10:00-23:00", 4.5, -0.007, 0.005),
    ("Mumbai", "Chinese", "Soy-Free Harbour Wok", 4, "18:00-02:00", 4.7, 0.006, -0.006),
    # Pune (+4 -> 24 total; fills Biryani, Healthy, Seafood + price_band=4 late-night Soy-Free Chinese)
    ("Pune", "Biryani", "Deccan Dum Biryani", 2, "10:00-23:00", 4.6, 0.007, 0.005),
    ("Pune", "Healthy", "Koregaon Nutri Kitchen", 2, "10:00-23:00", 4.5, -0.006, 0.007),
    ("Pune", "Seafood", "Konkan Tide Kitchen", 3, "10:00-23:00", 4.4, 0.006, -0.006),
    ("Pune", "Chinese", "Soy-Free Zen Wok", 4, "18:00-02:00", 4.7, -0.005, -0.005),
    # Allergen-free / Jain / Vegan dessert studios (+1 each in Bengaluru, Delhi, Pune so all 6 cities have <= Rs150 zero-allergen desserts)
    ("Bengaluru", "Desserts", "Koramangala Pure Sorbet Bar", 1, "10:00-23:00", 4.6, 0.004, 0.005),
    ("Delhi", "Desserts", "Hauz Khas Pure Mithai & Sorbet", 1, "10:00-23:00", 4.5, -0.004, -0.005),
    ("Pune", "Desserts", "FC Road Pure Sorbet Studio", 1, "10:00-23:00", 4.5, 0.004, -0.004),
]

# (name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
DishSpec = tuple[str, str, bool, int, list[str], int, int, float]

MENU_TEMPLATES: dict[str, list[DishSpec]] = {
    "Biryani": [
        ("Veg Dum Biryani", "veg", False, 3, [], 240, 12, 4.4),
        ("Jain Subz Biryani (No Onion-Garlic)", "veg", True, 2, [], 255, 12, 4.5),
        ("Paneer Biryani", "veg", False, 3, ["dairy"], 280, 15, 4.4),
        ("Spicy Mirchi Veg Biryani", "veg", False, 5, [], 260, 12, 4.6),
        ("Fiery Andhra Veg Biryani", "veg", False, 4, [], 270, 12, 4.5),
        ("Egg Biryani", "egg", False, 3, ["egg"], 265, 12, 4.3),
        ("Masala Egg Dum Biryani", "egg", False, 4, ["egg"], 285, 15, 4.4),
        ("Hyderabadi Chicken Biryani", "nonveg", False, 4, [], 320, 15, 4.7),
        ("Boneless Chicken Dum Biryani", "nonveg", False, 3, [], 345, 15, 4.5),
        ("Mutton Biryani", "nonveg", False, 4, [], 420, 20, 4.6),
        ("Jain Jeera Rice & Raita", "veg", True, 0, ["dairy"], 165, 10, 4.2),
        ("Vegan Lemon Mint Rice", "veg", True, 1, [], 145, 10, 4.3),
        ("Classic Paneer Biryani (No Nut)", "veg", False, 2, ["dairy"], 265, 12, 4.2),
        ("Royal Family Biryani Feast", "nonveg", False, 3, [], 760, 22, 4.7),
    ],
    "Chinese": [
        ("Soy-Free Veg Fried Rice", "veg", False, 2, [], 260, 12, 4.5),
        ("Soy-Free Schezwan Fried Rice", "veg", False, 5, [], 275, 12, 4.7),
        ("Jain Soy-Free Veg Hakka Bowl", "veg", True, 1, [], 245, 12, 4.4),
        ("Soy-Free Chilli Paneer", "veg", False, 4, ["dairy"], 290, 12, 4.5),
        ("Soy-Free Veg Manchurian (GF)", "veg", False, 3, [], 265, 12, 4.3),
        ("Soy-Free Egg Fried Rice", "egg", False, 2, ["egg"], 270, 12, 4.4),
        ("Classic Egg Fried Rice", "egg", False, 2, ["egg", "soy"], 250, 12, 4.2),
        ("Soy-Free Crispy Chicken Bowl", "nonveg", False, 4, [], 340, 15, 4.6),
        ("Pepper Garlic Chicken Rice", "nonveg", False, 3, [], 355, 15, 4.5),
        ("Kung Pao Chicken", "nonveg", False, 4, ["peanut", "soy"], 375, 15, 4.4),
        ("Clear Veg Sweet Corn Soup", "veg", True, 0, [], 140, 10, 4.3),
        ("Hot & Sour Tofu Broth (Soy-Free)", "veg", False, 4, [], 180, 10, 4.4),
        ("Gluten-Free Rice Noodles", "veg", False, 2, [], 260, 12, 4.3),
        ("Chef Grand Dimsum & Wok Platter", "nonveg", False, 3, [], 820, 20, 4.8),
    ],
    "Desserts": [
        ("Fruit Custard", "veg", True, 0, ["dairy"], 115, 10, 4.3),
        ("Classic Gulab Jamun", "veg", False, 0, ["dairy", "gluten"], 120, 10, 4.5),
        ("Mango Sorbet Cup (Vegan)", "veg", True, 0, [], 125, 10, 4.6),
        ("Rose Coconut Panna Cotta", "veg", True, 0, [], 139, 10, 4.5),
        ("Jaggery Coconut Ladoo", "veg", True, 0, [], 110, 10, 4.4),
        ("Fresh Fruit Salad Bowl", "veg", True, 0, [], 105, 10, 4.2),
        ("Chilli Dark Chocolate Bark", "veg", False, 2, [], 145, 10, 4.4),
        ("Rasmalai", "veg", True, 0, ["dairy", "tree_nut"], 149, 10, 4.6),
        ("Peanut Chikki", "veg", True, 0, ["peanut"], 95, 10, 4.1),
        ("Chocolate Brownie", "egg", False, 0, ["dairy", "egg", "gluten"], 148, 12, 4.5),
        ("Eggless Vanilla Tres Leches", "veg", False, 0, ["dairy", "gluten"], 195, 12, 4.4),
        ("Royal Celebration Dessert Box", "egg", False, 0, ["dairy", "egg", "gluten", "tree_nut"], 720, 18, 4.7),
    ],
    "Healthy": [
        ("Millet Khichdi", "veg", True, 1, [], 240, 12, 4.5),
        ("Sprouts Chaat", "veg", True, 2, [], 160, 10, 4.3),
        ("Quinoa Avocado Bowl", "veg", True, 0, [], 285, 12, 4.6),
        ("Quinoa Salad", "veg", True, 0, ["tree_nut"], 290, 10, 4.4),
        ("Spicy Peri-Peri Tofu Bowl", "veg", False, 4, [], 275, 12, 4.5),
        ("Paneer Tikka Salad", "veg", False, 2, ["dairy"], 295, 12, 4.4),
        ("Boiled Egg Protein Salad", "egg", False, 1, ["egg"], 250, 10, 4.3),
        ("Masala Egg White Bhurji Bowl", "egg", False, 3, ["egg"], 265, 12, 4.4),
        ("Grilled Chicken Bowl", "nonveg", False, 1, [], 330, 15, 4.6),
        ("Fiery Pepper Chicken Salad", "nonveg", False, 4, [], 345, 15, 4.5),
        ("Herb Lemon Detox Broth", "veg", True, 0, [], 140, 10, 4.2),
        ("Family Macro Meal Box", "nonveg", False, 2, [], 750, 20, 4.6),
    ],
    "North Indian": [
        ("Jain Jeera Rice & Dal Tadka", "veg", True, 1, [], 220, 12, 4.5),
        ("Paneer Butter Masala", "veg", True, 2, ["dairy"], 285, 15, 4.6),
        ("Dal Makhani", "veg", False, 1, ["dairy"], 245, 15, 4.5),
        ("Kadai Paneer (Spicy)", "veg", False, 4, ["dairy"], 290, 15, 4.5),
        ("Chole Rice Bowl (Vegan)", "veg", False, 4, [], 235, 12, 4.4),
        ("Chole Bhature", "veg", False, 3, ["gluten"], 195, 12, 4.3),
        ("Aloo Paratha", "veg", False, 2, ["dairy", "gluten"], 145, 12, 4.2),
        ("Egg Curry with Steamed Rice", "egg", False, 3, ["egg"], 240, 12, 4.3),
        ("Butter Chicken", "nonveg", False, 2, ["dairy"], 345, 15, 4.7),
        ("Rogan Josh", "nonveg", False, 4, [], 395, 18, 4.6),
        ("Tandoori Chicken Platter", "nonveg", False, 4, [], 420, 18, 4.5),
        ("Royal North Indian Family Thali", "veg", True, 2, ["dairy"], 740, 20, 4.6),
    ],
    "Seafood": [
        ("Coastal Fish Fry", "nonveg", False, 3, [], 380, 15, 4.5),
        ("Malabar Fish Curry & Rice", "nonveg", False, 4, [], 410, 18, 4.6),
        ("Grilled Lemon Herb Fish", "nonveg", False, 1, [], 395, 15, 4.4),
        ("Prawn Curry", "nonveg", False, 4, ["shellfish"], 470, 18, 4.6),
        ("Crab Masala", "nonveg", False, 5, ["shellfish"], 520, 20, 4.5),
        ("Coastal Egg Curry & Rice", "egg", False, 3, ["egg"], 270, 12, 4.2),
        ("Coastal Veg Thali", "veg", False, 2, ["dairy"], 310, 15, 4.3),
        ("Vegan Coconut Veg Stew & Rice", "veg", True, 1, [], 265, 12, 4.4),
        ("Jain Kokum Jeera Rice", "veg", True, 0, [], 190, 10, 4.2),
        ("Spicy Coastal Pepper Mushroom", "veg", False, 4, [], 275, 12, 4.5),
        ("Steamed Idli with Coconut Chutney", "veg", True, 0, [], 145, 10, 4.2),
        ("Grand Coastal Seafood Feast", "nonveg", False, 4, ["shellfish"], 850, 22, 4.7),
    ],
    "South Indian": [
        ("Idli Sambar", "veg", True, 1, [], 130, 10, 4.5),
        ("Medu Vada", "veg", True, 1, [], 125, 10, 4.4),
        ("Masala Dosa", "veg", False, 2, [], 170, 12, 4.5),
        ("Mysore Masala Dosa", "veg", False, 4, [], 195, 12, 4.6),
        ("Guntur Podi Dosa", "veg", False, 5, [], 215, 12, 4.7),
        ("Rava Upma", "veg", True, 1, ["gluten", "tree_nut"], 140, 10, 4.2),
        ("Lemon Rice", "veg", True, 1, ["peanut"], 135, 10, 4.2),
        ("Egg Appam Roast", "egg", False, 3, ["egg"], 210, 12, 4.3),
        ("Chettinad Chicken", "nonveg", False, 4, [], 335, 15, 4.6),
        ("Malabar Chicken Roast", "nonveg", False, 5, [], 350, 15, 4.5),
        ("Curd Rice", "veg", True, 0, ["dairy"], 145, 10, 4.3),
        ("South Indian Banquet Combo", "veg", True, 2, [], 710, 20, 4.6),
    ],
    "Street Food": [
        ("Jain Pani Puri", "veg", True, 3, ["gluten"], 95, 10, 4.4),
        ("Jain Sweet Corn Chaat", "veg", True, 1, [], 110, 10, 4.3),
        ("Spicy Corn Bhel (No Peanut)", "veg", False, 4, [], 120, 10, 4.5),
        ("Classic Bhel Puri", "veg", False, 2, ["peanut"], 105, 10, 4.3),
        ("Vada Pav", "veg", False, 3, ["gluten", "peanut"], 90, 10, 4.5),
        ("Dabeli", "veg", False, 2, ["gluten", "peanut"], 95, 10, 4.2),
        ("Pav Bhaji", "veg", False, 3, ["dairy", "gluten"], 165, 12, 4.5),
        ("Spicy Aloo Chaat (GF)", "veg", False, 4, [], 130, 10, 4.4),
        ("Masala Egg Roll", "egg", False, 3, ["egg", "gluten"], 155, 12, 4.3),
        ("Chicken Kathi Roll", "nonveg", False, 3, ["egg", "gluten"], 210, 12, 4.4),
        ("Jain Fruit Chaat", "veg", True, 0, [], 115, 10, 4.2),
        ("Mumbai Chaat Party Box", "veg", False, 3, [], 705, 18, 4.6),
    ],
}


def build_extended_catalogue() -> tuple[list[dict], list[dict]]:
    """Build deterministic extended restaurants (R121+) and dishes (D3001+)."""
    restaurants: list[dict] = []
    dishes: list[dict] = []
    dish_idx = 3001

    for offset, (city, cuisine, name, pb, hours, rating, dlat, dlng) in enumerate(
        EXTENDED_RESTAURANTS_SPEC
    ):
        rid = f"R{121 + offset:03d}"
        clat, clng = CITY_CENTRES[city]
        restaurants.append({
            "id": rid,
            "name": name,
            "city": city,
            "cuisine": cuisine,
            "description": f"{cuisine} kitchen in {city}, extended full-variety catalogue.",
            "lat": round(clat + dlat, 5),
            "lng": round(clng + dlng, 5),
            "rating": rating,
            "open_hours": hours,
            "is_open": True,
            "price_band": pb,
        })
        for dname, veg_type, jain, spice, allergens, price, prep, drating in MENU_TEMPLATES[cuisine]:
            dishes.append({
                "id": f"D{dish_idx:04d}",
                "restaurant_id": rid,
                "name": dname,
                "veg_type": veg_type,
                "jain_friendly": jain,
                "spice_level": spice,
                "allergens": list(allergens),
                "price": price,
                "prep_minutes": prep,
                "rating": drating,
            })
            dish_idx += 1

    return restaurants, dishes


def write_extended_files() -> tuple[list[dict], list[dict]]:
    restaurants, dishes = build_extended_catalogue()
    EXT_DIR.mkdir(parents=True, exist_ok=True)
    REST_FILE.write_text(json.dumps(restaurants, indent=2) + "\n", encoding="utf-8")
    DISH_FILE.write_text(json.dumps(dishes, indent=2) + "\n", encoding="utf-8")
    return restaurants, dishes


def load_and_validate_extended() -> tuple[list[dict], list[dict]]:
    if not REST_FILE.exists() or not DISH_FILE.exists():
        raise ValueError(f"Extended catalogue files missing in {EXT_DIR}; run with --generate.")

    def read(path: Path, model):
        try:
            return [model.model_validate(row).model_dump() for row in json.loads(path.read_text(encoding="utf-8"))]
        except ValidationError as exc:
            raise ValueError(f"Invalid row in {path.name}: {exc}") from exc

    ext_rests = read(REST_FILE, RestaurantRow)
    ext_dishes = read(DISH_FILE, DishRow)

    base_rest_ids = {r["id"] for r in json.loads((DATA_DIR / "restaurants.json").read_text(encoding="utf-8"))}
    base_dish_ids = {d["id"] for d in json.loads((DATA_DIR / "dishes.json").read_text(encoding="utf-8"))}

    ext_rest_ids = [r["id"] for r in ext_rests]
    ext_dish_ids = [d["id"] for d in ext_dishes]
    if len(set(ext_rest_ids)) != len(ext_rest_ids):
        raise ValueError("Duplicate restaurant id in extended catalogue")
    if len(set(ext_dish_ids)) != len(ext_dish_ids):
        raise ValueError("Duplicate dish id in extended catalogue")
    if base_rest_ids & set(ext_rest_ids):
        raise ValueError("Extended restaurant id collides with official dataset")
    if base_dish_ids & set(ext_dish_ids):
        raise ValueError("Extended dish id collides with official dataset")

    known_rests = set(ext_rest_ids)
    orphans = [d["id"] for d in ext_dishes if d["restaurant_id"] not in known_rests]
    if orphans:
        raise ValueError(f"Orphan dishes in extended catalogue: {orphans[:5]}")
    bad_jain = [d["id"] for d in ext_dishes if d["jain_friendly"] and d["veg_type"] != "veg"]
    if bad_jain:
        raise ValueError(f"Non-veg dishes marked jain_friendly: {bad_jain[:5]}")
    return ext_rests, ext_dishes


def remove_extended() -> None:
    from sqlalchemy import delete, select

    from app.db import get_sessionmaker
    from app.models import CartItem, Dish, OrderItem, Restaurant

    ext_rests, ext_dishes = load_and_validate_extended()
    ext_rids = [r["id"] for r in ext_rests]
    ext_dids = [d["id"] for d in ext_dishes]

    with get_sessionmaker().begin() as session:
        in_orders = session.scalar(select(OrderItem.dish_id).where(OrderItem.dish_id.in_(ext_dids)).limit(1))
        if in_orders:
            raise SystemExit(
                f"Cannot remove extended catalogue: dish {in_orders} is referenced by an existing order."
            )
        session.execute(delete(CartItem).where(CartItem.dish_id.in_(ext_dids)))
        deleted_dishes = session.execute(delete(Dish).where(Dish.id.in_(ext_dids))).rowcount
        deleted_rests = session.execute(delete(Restaurant).where(Restaurant.id.in_(ext_rids))).rowcount
    print(f"removed extended: {deleted_rests} restaurants, {deleted_dishes} dishes")


def main(argv: list[str]) -> None:
    if "--generate" in argv:
        rests, dishes = write_extended_files()
        print(f"generated: {len(rests)} restaurants, {len(dishes)} dishes -> {EXT_DIR}")

    ext_rests, ext_dishes = load_and_validate_extended()
    if "--check" in argv:
        print(f"valid extended: {len(ext_rests)} restaurants, {len(ext_dishes)} dishes")
        return
    if "--remove" in argv:
        remove_extended()
        return

    from app.db import get_sessionmaker
    from app.models import Dish, Restaurant

    with get_sessionmaker().begin() as session:
        upsert(session, Restaurant, ext_rests)
        upsert(session, Dish, ext_dishes)
    print(f"seeded extended: {len(ext_rests)} restaurants, {len(ext_dishes)} dishes")


if __name__ == "__main__":
    main(sys.argv[1:])
