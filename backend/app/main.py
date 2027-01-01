import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.routing import Route

from app.api import accounts, chat, commerce
from app.config import get_settings
from app.db import get_db
from app.errors import AppError, register_error_handlers
from app.mcp_server import endpoint as mcp_endpoint

RESERVED_PREFIXES = ("api/", "mcp/", "health/", "assets/", "images/")
RESERVED_EXACT = frozenset({"api", "mcp", "health", "docs", "redoc", "openapi.json"})


def _resolve_static_dir() -> Path:
    configured = os.getenv("STATIC_DIR")
    if configured:
        return Path(configured)
    return Path(__file__).resolve().parents[2] / "frontend" / "dist"


@asynccontextmanager
async def lifespan(_: FastAPI):
    get_settings()  # fail fast on missing or weak configuration
    async with mcp_endpoint.run():
        yield


app = FastAPI(title="Twiggy Genie", version="0.1.0", lifespan=lifespan)
register_error_handlers(app)


@app.middleware("http")
async def security_headers(request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), payment=(), usb=()")
    return response


app.include_router(accounts.router)
app.include_router(commerce.router)
app.include_router(chat.router)
app.router.routes.append(Route("/mcp", endpoint=mcp_endpoint))


@app.get("/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError:
        return JSONResponse({"status": "degraded", "database": "down"}, status_code=503)
    return {"status": "ok", "database": "up"}


def _serve_spa(root: Path, full_path: str):
    """Serve built frontend assets or index.html without shadowing API/MCP routes."""
    normalized = full_path.lstrip("/")
    if normalized in RESERVED_EXACT or normalized.startswith(RESERVED_PREFIXES[:3]):
        raise AppError("NOT_FOUND", "Not found.")

    if normalized:
        target = (root / normalized).resolve()
        if target.is_relative_to(root) and target.is_file():
            headers = (
                {"Cache-Control": "public, max-age=31536000, immutable"}
                if normalized.startswith("assets/")
                else {"Cache-Control": "public, max-age=3600"}
            )
            return FileResponse(target, headers=headers)
        if normalized.startswith(RESERVED_PREFIXES[3:]):
            raise AppError("NOT_FOUND", "Asset not found.")

    index = root / "index.html"
    if not index.is_file():
        raise AppError("NOT_FOUND", "Frontend bundle not found.")
    return FileResponse(index, headers={"Cache-Control": "no-cache"})


_static_dir = _resolve_static_dir().resolve()
if (_static_dir / "index.html").is_file():
    @app.get("/", include_in_schema=False)
    def spa_root():
        return _serve_spa(_static_dir, "")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa_fallback(full_path: str):
        return _serve_spa(_static_dir, full_path)
