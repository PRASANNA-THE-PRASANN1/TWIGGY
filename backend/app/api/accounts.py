import uuid

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import (create_token, current_user_id, hash_password, limiter, verify_password)
from app.config import get_settings
from app.db import get_db
from app.errors import AppError
from app.models import Profile, User
from app.schemas import EvalTokenIn, LoginIn, ProfileOut, ProfilePatch, SignupIn

router = APIRouter()


def _client(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _ok(data: dict) -> dict:
    return {"ok": True, "data": data}


def _create_user(db: Session, user: User, body: SignupIn | EvalTokenIn) -> str:
    db.add(user)
    db.flush()
    db.add(Profile(user_id=user.id, diet=body.diet, allergens=body.allergens,
                   city=body.city, budget=body.budget))
    db.commit()
    return create_token(user.id)


@router.post("/api/v1/auth/signup", status_code=201)
def signup(body: SignupIn, request: Request, db: Session = Depends(get_db)):
    limiter.check(f"signup:{_client(request)}", 10)
    user = User(email=body.email, password_hash=hash_password(body.password))
    try:
        token = _create_user(db, user, body)
    except IntegrityError as exc:
        db.rollback()
        raise AppError("EMAIL_TAKEN", "An account with this email already exists.") from exc
    return _ok({"token": token})


@router.post("/api/v1/auth/login")
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    limiter.check(f"login:{_client(request)}:{body.email}", 10)
    user = db.scalar(select(User).where(User.email == body.email))
    if not verify_password(user.password_hash if user else None, body.password):
        raise AppError("UNAUTHORIZED", "Wrong email or password.")
    return _ok({"token": create_token(user.id)})


@router.post("/api/eval/token")
def eval_token(body: EvalTokenIn, request: Request, db: Session = Depends(get_db)):
    """Fresh, unprivileged, isolated user on every call."""
    if not get_settings().enable_eval_token:
        raise AppError("NOT_FOUND", "Not found.")
    limiter.check(f"eval:{_client(request)}", 120)
    return {"token": _create_user(db, User(is_eval=True), body)}


@router.get("/api/v1/profile")
def read_profile(user_id: uuid.UUID = Depends(current_user_id), db: Session = Depends(get_db)):
    return _ok(ProfileOut.model_validate(db.get(Profile, user_id)).model_dump())


@router.patch("/api/v1/profile")
def update_profile(body: ProfilePatch, user_id: uuid.UUID = Depends(current_user_id),
                   db: Session = Depends(get_db)):
    profile = db.get(Profile, user_id, with_for_update=True)
    changes = body.model_dump(exclude_unset=True)
    if ("lat" in changes) != ("lng" in changes) or (
            "lat" in changes and (changes["lat"] is None) != (changes["lng"] is None)):
        raise AppError("VALIDATION_ERROR", "lat and lng must be provided together.")
    if changes.get("city", profile.city) != profile.city and "lat" not in changes:
        changes.update(lat=None, lng=None)  # old coordinates belong to the old city
    changed = {k: v for k, v in changes.items() if getattr(profile, k) != v}
    if changed:
        for key, value in changed.items():
            setattr(profile, key, value)
        profile.version += 1  # invalidates outstanding order confirmations
    db.commit()
    return _ok(ProfileOut.model_validate(profile).model_dump())
