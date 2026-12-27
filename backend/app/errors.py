import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

log = logging.getLogger(__name__)

STATUS = {
    "VALIDATION_ERROR": 422, "UNAUTHORIZED": 401, "NOT_FOUND": 404, "ORDER_NOT_FOUND": 404,
    "TICKET_NOT_FOUND": 404, "RATE_LIMITED": 429, "AGENT_UNAVAILABLE": 503,
}  # every other code is a business conflict -> 409


class AppError(Exception):
    def __init__(self, code: str, message: str, details: dict | None = None):
        super().__init__(message)
        self.code, self.message, self.details = code, message, details or {}
        self.status = STATUS.get(code, 409)

    def body(self) -> dict:
        """Shared by REST and MCP."""
        return {"ok": False, "error": {"code": self.code, "message": self.message,
                                       "details": self.details}}


def _respond(error: AppError, status: int | None = None, headers: dict | None = None):
    if error.status == 401:
        headers = {"WWW-Authenticate": "Bearer"}
    return JSONResponse(error.body(), status_code=status or error.status, headers=headers)


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def app_error(_: Request, exc: AppError):
        return _respond(exc)

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, exc: RequestValidationError):
        # Never echo the input back: it may contain a password.
        fields = [{"field": ".".join(map(str, e["loc"])), "message": e["msg"]} for e in exc.errors()]
        return _respond(AppError("VALIDATION_ERROR", "Invalid request.", {"fields": fields}))

    @app.exception_handler(HTTPException)
    async def http_error(_: Request, exc: HTTPException):
        code = "NOT_FOUND" if exc.status_code == 404 else "VALIDATION_ERROR"
        return _respond(AppError(code, str(exc.detail)), exc.status_code, exc.headers)

    @app.exception_handler(Exception)
    async def unexpected(_: Request, exc: Exception):
        log.error("unhandled error: %s", type(exc).__name__, exc_info=exc)
        return _respond(AppError("INTERNAL_ERROR", "Something went wrong."), 500)
