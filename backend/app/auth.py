import time
import uuid
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta
from threading import Lock

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import Argon2Error, InvalidHashError
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.errors import AppError
from app.models import User

ALGORITHM = "HS256"
_hasher = PasswordHasher()
_DUMMY_HASH = _hasher.hash("timing-equaliser")
_bearer = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    """Spends the same time whether or not the account exists."""
    try:
        _hasher.verify(password_hash or _DUMMY_HASH, password)
    except (Argon2Error, InvalidHashError):
        return False
    return password_hash is not None


def create_token(user_id: uuid.UUID) -> str:
    now = datetime.now(UTC)
    settings = get_settings()
    claims = {"sub": str(user_id), "iat": now,
              "exp": now + timedelta(minutes=settings.jwt_ttl_minutes)}
    return jwt.encode(claims, settings.jwt_secret, algorithm=ALGORITHM)


def user_id_from_token(token: str, db: Session) -> uuid.UUID:
    """The only source of identity, for both REST and MCP."""
    try:
        claims = jwt.decode(token, get_settings().jwt_secret, algorithms=[ALGORITHM],
                            options={"require": ["sub", "exp"]})
        user_id = uuid.UUID(claims["sub"])
    except (jwt.InvalidTokenError, ValueError) as exc:
        raise AppError("UNAUTHORIZED", "Invalid or expired token.") from exc
    if db.get(User, user_id) is None:
        raise AppError("UNAUTHORIZED", "Invalid or expired token.")
    return user_id


def current_user_id(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> uuid.UUID:
    if credentials is None:
        raise AppError("UNAUTHORIZED", "Bearer token required.")
    return user_id_from_token(credentials.credentials, db)


class RateLimiter:
    """Sliding one-minute window, in memory (single-instance deployment)."""

    def __init__(self):
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(self, key: str, limit: int) -> None:
        now = time.monotonic()
        with self._lock:
            if len(self._hits) > 10_000:  # bound memory
                self._hits.clear()
            hits = self._hits[key]
            while hits and now - hits[0] > 60:
                hits.popleft()
            if len(hits) >= limit:
                raise AppError("RATE_LIMITED", "Too many requests. Retry in a minute.")
            hits.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()
