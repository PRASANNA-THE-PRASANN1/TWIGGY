"""Tests for production single-container SPA static serving in app.main."""
from pathlib import Path

from fastapi.responses import FileResponse

from app import main


def test_spa_serving_caches_assets_and_blocks_traversal_and_api_shadowing(tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "images").mkdir()
    index = tmp_path / "index.html"
    index.write_text("<!doctype html><title>Twiggy</title>", encoding="utf-8")
    asset = tmp_path / "assets" / "app-abc123.js"
    asset.write_text("console.log('ok');", encoding="utf-8")
    img = tmp_path / "images" / "hero.jpg"
    img.write_bytes(b"\xff\xd8\xff\xe0")
    outside = tmp_path.parent / "secret.txt"
    outside.write_text("top-secret", encoding="utf-8")

    root = tmp_path.resolve()

    # Root & client-side SPA routes serve index.html with no-cache.
    res_root = main._serve_spa(root, "")
    assert isinstance(res_root, FileResponse)
    assert Path(res_root.path) == index
    assert res_root.headers["cache-control"] == "no-cache"

    res_route = main._serve_spa(root, "explore")
    assert Path(res_route.path) == index

    # Hashed Vite assets get immutable caching; images get standard caching.
    res_asset = main._serve_spa(root, "assets/app-abc123.js")
    assert Path(res_asset.path) == asset
    assert "immutable" in res_asset.headers["cache-control"]

    res_img = main._serve_spa(root, "images/hero.jpg")
    assert Path(res_img.path) == img

    # Missing API/MCP/assets never fall back to index.html.
    for blocked in ("api/v1/missing", "mcp", "mcp/foo", "assets/missing.js", "images/missing.jpg"):
        try:
            main._serve_spa(root, blocked)
            raise AssertionError(f"Expected NOT_FOUND for {blocked}")
        except main.AppError as err:
            assert err.code == "NOT_FOUND" and err.status == 404

    # Path traversal outside STATIC_DIR must never serve parent files.
    res_trav = main._serve_spa(root, "../secret.txt")
    assert Path(res_trav.path) == index


def test_health_and_api_mcp_routes_not_shadowed(client):
    health = client.get("/health")
    assert health.status_code == 200
    assert health.headers["x-content-type-options"] == "nosniff"
    assert health.headers["x-frame-options"] == "DENY"
    assert health.headers["referrer-policy"] == "no-referrer"
    assert client.get("/api/v1/does-not-exist").status_code == 404
    assert client.post("/mcp").status_code == 401
