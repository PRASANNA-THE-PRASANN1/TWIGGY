"""Tests for additive REST discovery, menu conflict annotations, and real-history personalization."""
from test_api import place_order
from test_policies import SECRET, auth, seeded  # noqa: F401  (shared fixture)


def test_rest_include_closed_and_limit_keep_defaults_and_hide_description(seeded):
    headers = auth(seeded)
    default_res = seeded.get("/api/v1/restaurants", headers=headers).json()["data"]
    assert {r["id"] for r in default_res["restaurants"]} == {"R001", "R002"}

    with_closed = seeded.get(
        "/api/v1/restaurants?include_closed=true&limit=50", headers=headers
    )
    assert with_closed.status_code == 200
    assert SECRET not in with_closed.text and "description" not in with_closed.text
    by_id = {r["id"]: r for r in with_closed.json()["data"]["restaurants"]}
    assert set(by_id) == {"R001", "R002", "R003"}
    assert by_id["R001"]["open"] is True and by_id["R003"]["open"] is False
    assert by_id["R003"]["open_hours"] == "10:00-23:00"
    assert [r["id"] for r in with_closed.json()["data"]["restaurants"]][-1] == "R003"


def test_menu_include_incompatible_explains_conflicts_safely(seeded):
    headers = auth(seeded, allergens=["peanut"], budget=180)
    data = seeded.get(
        "/api/v1/restaurants/R001/menu?include_incompatible=true", headers=headers
    ).json()["data"]
    assert data["restaurant"]["open_hours"] == "10:00-23:00"
    assert SECRET not in str(data)
    dishes = {d["id"]: d for d in data["dishes"]}
    assert dishes["D0002"]["orderable"] is False
    assert any(b["code"] == "ALLERGEN_CONFLICT" for b in dishes["D0002"]["blocked_reasons"])
    assert dishes["D0003"]["orderable"] is False
    assert any(b["code"] == "DIET_CONFLICT" for b in dishes["D0003"]["blocked_reasons"])
    assert dishes["D0001"]["orderable"] is False
    assert any(b["code"] == "BUDGET_EXCEEDED" for b in dishes["D0001"]["blocked_reasons"])


def test_personalization_is_real_isolated_and_filters_stale_history(seeded):
    owner = auth(seeded, diet="nonveg", allergens=[])
    other = auth(seeded, diet="nonveg", allergens=[])

    empty = seeded.get("/api/v1/personalization", headers=owner).json()["data"]
    assert empty["order_count"] == 0 and empty["frequent_dishes"] == []

    # Place an order with D0001 (veg, no allergens).
    place_order(seeded, owner)
    pers = seeded.get("/api/v1/personalization", headers=owner).json()["data"]
    assert pers["order_count"] == 1
    assert pers["usual_restaurant"]["id"] == "R001"
    assert pers["frequent_dishes"][0]["dish_id"] == "D0001"
    assert pers["excluded_from_history"] == 0

    # Other user sees zero history.
    other_pers = seeded.get("/api/v1/personalization", headers=other).json()["data"]
    assert other_pers["order_count"] == 0 and other_pers["frequent_dishes"] == []

    # Tighten owner's profile to Jain: D0001 is not jain_friendly -> excluded!
    seeded.patch("/api/v1/profile", headers=owner, json={"diet": "jain"})
    jain_pers = seeded.get("/api/v1/personalization", headers=owner).json()["data"]
    assert jain_pers["order_count"] == 1
    assert jain_pers["frequent_dishes"] == []
    assert jain_pers["excluded_from_history"] == 1
