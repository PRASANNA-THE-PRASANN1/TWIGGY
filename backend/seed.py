"""Validate the catalogue JSON and upsert it. Safe to re-run.

Usage: python seed.py [data_dir] [--check]
"""
import json
import re
import sys
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.dialects.postgresql import insert

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
Allergen = Literal["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"]


class RestaurantRow(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(pattern=r"^R\d{3}$")
    name: str = Field(min_length=1, max_length=120)
    city: Literal["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]
    cuisine: str = Field(min_length=1, max_length=40)
    description: str
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    rating: float = Field(ge=0, le=5)
    open_hours: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$")
    is_open: bool
    price_band: int = Field(ge=1, le=4)


class DishRow(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(pattern=r"^D\d{4}$")
    restaurant_id: str
    name: str = Field(min_length=1, max_length=120)
    veg_type: Literal["veg", "egg", "nonveg"]
    jain_friendly: bool
    spice_level: int = Field(ge=0, le=5)
    allergens: list[Allergen]
    price: int = Field(gt=0)
    prep_minutes: int = Field(gt=0)
    rating: float = Field(ge=0, le=5)


def load_and_validate(data_dir: Path) -> tuple[list[dict], list[dict]]:
    """Return (restaurants, dishes) as dicts or raise ValueError."""
    def read(name, model):
        with open(data_dir / name, encoding="utf-8") as fh:
            return [model.model_validate(row).model_dump() for row in json.load(fh)]

    restaurants = read("restaurants.json", RestaurantRow)
    dishes = read("dishes.json", DishRow)
    for label, rows, expected in (("restaurants", restaurants, 120), ("dishes", dishes, 3000)):
        if len(rows) != expected:
            raise ValueError(f"expected {expected} {label}, got {len(rows)}")
        if len({r["id"] for r in rows}) != len(rows):
            raise ValueError(f"duplicate {label} id")
    known = {r["id"] for r in restaurants}
    orphans = [d["id"] for d in dishes if d["restaurant_id"] not in known]
    if orphans:
        raise ValueError(f"dishes with unknown restaurant: {orphans[:5]}")
    bad_jain = [d["id"] for d in dishes if d["jain_friendly"] and d["veg_type"] != "veg"]
    if bad_jain:
        raise ValueError(f"non-veg dishes marked jain_friendly: {bad_jain[:5]}")
    return restaurants, dishes


def upsert(session, model, rows: list[dict]) -> None:
    stmt = insert(model)
    columns = {c.name: stmt.excluded[c.name] for c in model.__table__.columns if c.name != "id"}
    session.execute(stmt.on_conflict_do_update(index_elements=["id"], set_=columns), rows)


def main(argv: list[str]) -> None:
    paths = [a for a in argv if not a.startswith("--")]
    restaurants, dishes = load_and_validate(Path(paths[0]) if paths else DATA_DIR)
    if "--check" in argv:
        print(f"valid: {len(restaurants)} restaurants, {len(dishes)} dishes")
        return

    from app.db import get_sessionmaker
    from app.models import Dish, Restaurant

    with get_sessionmaker().begin() as session:  # all-or-nothing
        upsert(session, Restaurant, restaurants)
        upsert(session, Dish, dishes)
    print(f"seeded: {len(restaurants)} restaurants, {len(dishes)} dishes")


if __name__ == "__main__":
    main(sys.argv[1:])
