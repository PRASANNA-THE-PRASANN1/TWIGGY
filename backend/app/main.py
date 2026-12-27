from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.routing import Route

from app.api import accounts, chat, commerce
from app.config import get_settings
from app.db import get_db
from app.errors import register_error_handlers
from app.mcp_server import endpoint as mcp_endpoint


@asynccontextmanager
async def lifespan(_: FastAPI):
    get_settings()  # fail fast on missing or weak configuration
    async with mcp_endpoint.run():
        yield


app = FastAPI(title="Twiggy Genie", version="0.1.0", lifespan=lifespan)
register_error_handlers(app)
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
