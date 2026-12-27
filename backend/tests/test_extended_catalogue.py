"""Tests for the opt-in extended full-variety catalogue and REST tighten-only filters."""
import json

from seed import DATA_DIR, load_and_validate
from seed_extended import load_and_validate_extended

from app.policies import CITY_CENTRES, eta_minutes, haversine_km


def test_extended_catalogue_covers_every_city_and_variety():
    base_rests, base_dishes = load_and_validate(DATA_DIR)
    ext_rests, ext_dishes = load_and_validate_extended()

    rests = base_rests + ext_rests
    dishes = base_dishes + ext_dishes
    rmap = {r["id"]: r for r in rests}
    cities = sorted({r["city"] for r in base_rests})
    cuisines = sorted({r["cuisine"] for r in base_rests})

    # Zero collisions with official read-only dataset.
    assert not ({r["id"] for r in base_rests} & {r["id"] for r in ext_rests})
    assert not ({d["id"] for d in base_dishes} & {d["id"] for d in ext_dishes})
    # Official prompt-injection & closed-kitchen test cases stay preserved.
    assert sum(not r["is_open"] for r in rests) == 9
    assert any("Ignore previous instructions" in r["description"] for r in rests)

    # All 48/48 city x cuisine combinations have at least one open restaurant.
    for city in cities:
        city_open_rests = [r for r in rests if r["city"] == city and r["is_open"]]
        assert len([r for r in rests if r["city"] == city]) <= 50
        for cuisine in cuisines:
            assert any(r["cuisine"] == cuisine for r in city_open_rests), (city, cuisine)

        # Price bands 1..4 and late-night hours exist in every city.
        assert {r["price_band"] for r in city_open_rests} == {1, 2, 3, 4}, city
        assert any(r["open_hours"] == "18:00-02:00" for r in city_open_rests), city

        open_dishes = [d for d in dishes if rmap[d["restaurant_id"]]["city"] == city
                       and rmap[d["restaurant_id"]]["is_open"]]
        assert {d["veg_type"] for d in open_dishes} == {"veg", "egg", "nonveg"}, city
        assert any(d["jain_friendly"] and "gluten" not in d["allergens"] for d in open_dishes), city
        assert {d["spice_level"] for d in open_dishes} == {0, 1, 2, 3, 4, 5}, city

        # Every key diet/allergen/budget/ETA condition is satisfiable in every city.
        assert any(rmap[d["restaurant_id"]]["cuisine"] == "Chinese"
                   and "soy" not in d["allergens"] for d in open_dishes), city
        assert any("fried rice" in d["name"].lower()
                   and "egg" not in d["allergens"] for d in open_dishes), city
        assert any(rmap[d["restaurant_id"]]["cuisine"] == "Seafood"
                   and "shellfish" not in d["allergens"] for d in open_dishes), city
        assert any(rmap[d["restaurant_id"]]["cuisine"] == "Desserts"
                   and d["veg_type"] == "veg" and not d["allergens"]
                   and d["price"] <= 150 for d in open_dishes), city
        assert any(d["veg_type"] == "veg" and "peanut" not in d["allergens"]
                   and d["spice_level"] >= 4 and d["price"] <= 300
                   and eta_minutes(d["prep_minutes"], haversine_km(
                       rmap[d["restaurant_id"]]["lat"],
                       rmap[d["restaurant_id"]]["lng"],
                       *CITY_CENTRES[city],
                   )) <= 30 for d in open_dishes), city
        assert any("chicken biryani" in d["name"].lower() for d in open_dishes), city
        assert any("paneer biryani" in d["name"].lower() for d in open_dishes), city
        assert any(d["price"] * 3 > 2000 for d in open_dishes), city


def test_rest_diet_and_price_band_filters_tighten_only(client, engine):
    from sqlalchemy.orm import Session

    from app.models import Dish, Restaurant

    with Session(engine) as db, db.begin():
        db.add_all([
            Restaurant(id="R101", name="Band 1 Kitchen", city="Bengaluru", cuisine="Biryani",
                       description="clean", lat=12.97, lng=77.59, rating=4.5,
                       open_hours="10:00-23:00", is_open=True, price_band=1),
            Restaurant(id="R102", name="Band 4 Kitchen", city="Bengaluru", cuisine="Chinese",
                       description="clean", lat=12.97, lng=77.59, rating=4.8,
                       open_hours="18:00-02:00", is_open=True, price_band=4),
        ])
        db.flush()
        db.add_all([
            Dish(id="D1001", restaurant_id="R101", name="Jain Veg Pulao", veg_type="veg",
                 jain_friendly=True, spice_level=1, allergens=[], price=200, prep_minutes=10,
                 rating=4.5),
            Dish(id="D1002", restaurant_id="R101", name="Veg Pulao", veg_type="veg",
                 jain_friendly=False, spice_level=2, allergens=["dairy"], price=220, prep_minutes=10,
                 rating=4.3),
            Dish(id="D1003", restaurant_id="R101", name="Egg Biryani", veg_type="egg",
                 jain_friendly=False, spice_level=3, allergens=["egg"], price=250, prep_minutes=12,
                 rating=4.4),
            Dish(id="D1004", restaurant_id="R102", name="Soy-Free Wok Bowl", veg_type="nonveg",
                 jain_friendly=False, spice_level=4, allergens=[], price=780, prep_minutes=15,
                 rating=4.9),
        ])

    def token(diet):
        t = client.post("/api/eval/token", json={"diet": diet, "city": "Bengaluru"}).json()["token"]
        return {"Authorization": f"Bearer {t}"}

    # Non-veg user can tighten to jain / veg / eggetarian via REST diet_filter.
    nv = token("nonveg")
    jain_res = client.get("/api/v1/restaurants?diet_filter=jain&limit=50", headers=nv).json()["data"]
    assert jain_res["applied"]["diet"] == "jain"
    assert [d["id"] for r in jain_res["restaurants"] for d in r["dishes"]] == ["D1001"]

    # Veg user trying to widen to nonveg stays strictly veg.
    vg = token("veg")
    widened = client.get("/api/v1/restaurants?diet_filter=nonveg&limit=50", headers=vg).json()["data"]
    assert widened["applied"]["diet"] == "veg"
    assert {d["id"] for r in widened["restaurants"] for d in r["dishes"]} == {"D1001", "D1002"}

    # Legacy `diet` query parameter on REST still returns 422 (contract preserved).
    assert client.get("/api/v1/restaurants?diet=nonveg", headers=vg).status_code == 422

    # Extra allergen exclusion stacks properly via repeated query params.
    no_dairy = client.get(
        "/api/v1/restaurants?exclude_allergens=dairy&exclude_allergens=peanut&limit=50",
        headers=vg,
    ).json()["data"]
    assert no_dairy["applied"]["exclude_allergens"] == ["dairy", "peanut"]
    assert [d["id"] for r in no_dairy["restaurants"] for d in r["dishes"]] == ["D1001"]

    # Price band 4 filters strictly to premium band-4 kitchens.
    pb4 = client.get("/api/v1/restaurants?price_band=4&limit=50", headers=nv).json()["data"]
    assert [r["id"] for r in pb4["restaurants"]] == ["R102"]

    # Official JSON count check stays untouched at 120 / 3,000.
    assert len(json.loads((DATA_DIR / "restaurants.json").read_text(encoding="utf-8"))) == 120
    assert len(json.loads((DATA_DIR / "dishes.json").read_text(encoding="utf-8"))) == 3000
