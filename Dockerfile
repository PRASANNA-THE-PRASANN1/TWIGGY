# Single-container production image: builds React 19 frontend + serves FastAPI, /mcp, and /api from one URL.
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim AS runtime
WORKDIR /app/backend

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    STATIC_DIR=/app/frontend/dist

# Install Python package dependencies first for better layer caching.
COPY backend/pyproject.toml ./
COPY backend/app ./app
RUN pip install --no-cache-dir .

# Copy backend code, official read-only dataset (/app/data), optional extended seed, and built frontend.
COPY backend/ ./
COPY data/ /app/data/
COPY --from=web /web/dist /app/frontend/dist

RUN useradd --system --no-create-home app && chown -R app /app
USER app

EXPOSE 8000

CMD ["sh", "-c", "alembic upgrade head && python seed.py && if [ \"${SEED_EXTENDED:-false}\" = \"true\" ]; then python seed_extended.py; fi && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
