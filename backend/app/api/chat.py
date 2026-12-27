import asyncio
import json
import logging
import uuid

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.agent.llm import LLM, get_llm, unavailable
from app.agent.loop import Turn, finish_turn, run_turn, start_turn
from app.agent.mcp_client import mcp_session
from app.auth import current_user_id, limiter
from app.config import get_settings
from app.db import get_db, get_sessionmaker
from app.errors import AppError
from app.schemas import ChatIn

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1")


def _finish(turn: Turn, reply: str) -> None:
    with get_sessionmaker()() as db:
        finish_turn(db, turn, reply)


async def _events(llm: LLM, token: str, turn: Turn):
    """The turn runs in its own task; this generator only relays its events."""
    queue: asyncio.Queue = asyncio.Queue()

    async def emit(event: str, data: dict) -> None:
        await queue.put(f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n")

    async def work() -> None:
        try:
            failure = None
            async with mcp_session(get_settings().agent_mcp_url, token) as tools:
                try:
                    reply = await run_turn(llm, tools, turn, emit)
                except AppError as error:  # the MCP client would wrap it in an ExceptionGroup
                    failure = error
            if failure:
                await emit("error", failure.body()["error"])
            else:
                await run_in_threadpool(_finish, turn, reply)  # saved before it is shown
                await emit("message_delta", {"text": reply})
        except Exception as error:  # includes timeouts and MCP connection failures
            log.error("chat turn failed: %s", type(error).__name__, exc_info=error)
            await emit("error", unavailable().body()["error"])
        finally:
            await emit("done", {"conversation_id": str(turn.conversation_id)})
            await queue.put(None)

    task = asyncio.create_task(work())
    try:
        while (chunk := await queue.get()) is not None:
            yield chunk
    finally:
        task.cancel()  # a client that left must not get an approval armed for it


@router.post("/chat/stream")
def chat_stream(body: ChatIn, request: Request, user_id: uuid.UUID = Depends(current_user_id),
                db: Session = Depends(get_db), llm: LLM = Depends(get_llm)):
    """SSE: tool_call_started/completed, cart_updated, confirmation_required, order_placed,
    message_delta, error, done."""
    limiter.check(f"chat:{user_id}", 20)
    turn = start_turn(db, user_id, body.conversation_id, body.message)
    db.close()  # a stream must not hold a connection
    token = request.headers["authorization"].partition(" ")[2].strip()
    return StreamingResponse(_events(llm, token, turn), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
