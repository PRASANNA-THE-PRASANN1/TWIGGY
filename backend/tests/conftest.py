"""Tests use a separate *_test database, created on demand and wiped per test."""
import os

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

TEST_URL = make_url(os.getenv(
    "TEST_DATABASE_URL", "postgresql+psycopg://twiggy:twiggy@localhost:5432/twiggy_test"))
assert TEST_URL.database.endswith("_test"), "refusing to wipe a non-test database"
os.environ["DATABASE_URL"] = TEST_URL.render_as_string(hide_password=False)
os.environ["JWT_SECRET"] = "test-only-secret-" + "x" * 32


@pytest.fixture(scope="session")
def engine():
    admin = create_engine(TEST_URL.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        if not conn.scalar(text("SELECT 1 FROM pg_database WHERE datname = :n"),
                           {"n": TEST_URL.database}):
            conn.execute(text(f'CREATE DATABASE "{TEST_URL.database}"'))
    admin.dispose()
    from app.db import get_engine
    return get_engine()


@pytest.fixture
def client(engine):
    from fastapi.testclient import TestClient

    from app.auth import limiter
    from app.db import Base
    from app.main import app

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    limiter.reset()
    with TestClient(app) as test_client:
        yield test_client
