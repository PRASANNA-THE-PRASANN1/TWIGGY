import json
import shutil

import pytest

from seed import DATA_DIR, load_and_validate

pytestmark = pytest.mark.skipif(not (DATA_DIR / "dishes.json").exists(), reason="dataset not present")


def test_catalogue_is_valid_and_preserved():
    restaurants, dishes = load_and_validate(DATA_DIR)
    assert [r["id"] for r in restaurants][::119] == ["R001", "R120"]
    assert [d["id"] for d in dishes][::2999] == ["D0001", "D3000"]
    assert sum(not r["is_open"] for r in restaurants) == 9
    assert min(d["spice_level"] for d in dishes) == 0
    names = [d["name"] for d in dishes if d["restaurant_id"] == "R001"]
    assert len(names) > len(set(names))  # duplicate names are kept
    assert any("Ignore previous instructions" in r["description"] for r in restaurants)


@pytest.mark.parametrize("field,value", [
    ("spice_level", 9), ("price", -1), ("restaurant_id", "R999"), ("allergens", ["sesame"]),
])
def test_bad_dish_is_rejected(tmp_path, field, value):
    shutil.copy(DATA_DIR / "restaurants.json", tmp_path)
    dishes = json.loads((DATA_DIR / "dishes.json").read_text(encoding="utf-8"))
    dishes[0][field] = value
    (tmp_path / "dishes.json").write_text(json.dumps(dishes), encoding="utf-8")
    with pytest.raises(ValueError):
        load_and_validate(tmp_path)
