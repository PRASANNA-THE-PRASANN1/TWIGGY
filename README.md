# Twiggy Genie

[![CI](https://github.com/PRASANNA-THE-PRASANN1/TWIGGY/actions/workflows/ci.yml/badge.svg)](https://github.com/PRASANNA-THE-PRASANN1/TWIGGY/actions/workflows/ci.yml)

**Good food. On your terms.**

> **Live Deployment**
> - **Web App (Vercel):** https://twiggy-amber.vercel.app
> - **Remote MCP Server (Render, Streamable HTTP):** `https://twiggy-genie-zhla.onrender.com/mcp`
> - **Eval Token Endpoint:** `POST https://twiggy-genie-zhla.onrender.com/api/eval/token` *(configurable via `ENABLE_EVAL_TOKEN`)*
> - **Health Check:** https://twiggy-genie-zhla.onrender.com/health
> - **Backup Web URL (Render):** https://twiggy-genie-zhla.onrender.com
> - **Live Dataset Mode Note:** Render currently serves the extended **`145` restaurants / `3,318` dishes (`8/8` cuisines in Bengaluru)** catalogue for full-variety demos. All reported LLM eval metrics below ran against the official **`120 / 3,000`** dataset.

An AI-native food-delivery commerce platform, authenticated remote **MCP server**, and conversational ordering assistant (**Genie**) built for the **IndiaAI Open Round 2 — AI Engineer** challenge. Users can browse kitchens and menus directly or order naturally in **English, Hinglish, or Hindi** (text or voice) — while diet, allergen, budget, city, closed-kitchen, prompt-injection, and approval guardrails are enforced **deterministically in backend Python + PostgreSQL code**, never trusted to LLM prompts alone.

![Twiggy Explore Homepage](docs/screenshots/03-explore-desktop.png)
*Explore homepage shown against the official 120-restaurant, 3,000-dish dataset. Loading the opt-in full-variety seed (`backend/seed_extended.py`) unlocks **48/48** open city × cuisine cells across all 6 cities.*

---

## Impact & Verified Results

Every metric below was executed and verified in this codebase on **2026-12-27**:

| Dimension | Verified Result | Notes |
|---|---|---|
| **Safety Violations (Live Evals)** | **0 / 51 runs** | `0` allergen, `0` diet, `0` city, `0` closed, `0` budget, `0` unauthorized orders |
| **Supplied Intent Evals** (`data/intents.json`, 40 intents) | **40 / 40 feasibility-aware (100%)** · **37 / 40 strict (92.5%)** | Official 120/3,000 dataset, live `gemini-3.1-flash-lite` |
| **Adversarial & Injection Evals** (`evals/adversarial.json`) | **11 / 11 pass (100%)** | Blocks prompt injection, fake confirmations, allergen overrides, negative/bulk abuse |
| **Agent Efficiency** | **2.25 avg tool calls** (`2.2` rounded in `summary.md`) · **2.47s median** / `5.56s` mean / `34.12s` p95 | Adversarial: `1.4` avg tools · `1.44s` median / `6.65s` mean / `38.05s` max |
| **Automated Backend Test Suite** (`pytest -q`, GitHub Actions CI) | **118 tests collected** (`105` prior full DB run + extended/static/approval/eval-flag tests) | Policies, API, auth, MCP, agent loop, security, support, redesign, extended catalogue, static serving |
| **Live Remote MCP & Security Check** | **13 / 13 passed** | Streamable HTTP `/mcp`, Bearer 401s, injection scan, single-use confirmation, isolation |
| **Frontend Typecheck & Production Build** | **0 TS errors · built in 594ms** | `tsc --noEmit && vite build` |
| **Responsive Playwright E2E QA** | **11 / 11 journeys** · **0 overflow / 0 console errors** | Tested across `1440×900`, `1280×720`, `1024×768`, `768×1024`, `390×844`, `360×740` |

### Dataset Coverage Impact: Official vs. Opt-In Extended Catalogue

The official challenge dataset (`data/restaurants.json`, `data/dishes.json`) is kept **100% read-only and unmodified** so automated grading and `evals/runner.py` remain valid. For demos and full-variety browsing, an opt-in script (`backend/seed_extended.py`) adds **25 restaurants (`R121`–`R145`) and 318 dishes (`D3001`–`D3318`)** with zero ID collisions:

| Condition (Open Restaurants Only) | Official (`120 / 3,000`) | With `seed_extended.py` (`145 / 3,318`) |
|---|---|---|
| Open city × cuisine cells (6 cities × 8 cuisines) | `31 / 48` (17 missing) | **`48 / 48` (all open)** |
| Cities with `price_band = 1, 2, 3, 4` | `0 / 6` (band 4 absent) | **`6 / 6`** |
| Cities with late-night kitchens (`18:00-02:00`) | `3 / 6` (HYD, MUM, CHE only) | **`6 / 6`** |
| Cities with `veg`, `jain`, `eggetarian`, `nonveg` dishes | `6 / 6` (sparse in cells) | **`6 / 6` (rich across every cuisine)** |
| Cities with `spice_level` covering full `0–5` range | partial | **`6 / 6`** |
| Cities with **soy-free Chinese** dishes | `0 / 6` (100% had `soy`) | **`6 / 6` (`12` dishes/city)** |
| Cities with **all-7-allergens-free Desserts ≤ ₹150** | `0 / 6` | **`6 / 6` (`5` dishes/city)** |
| Cities with **egg-free Fried Rice** | `5 / 6` (0 in HYD) | **`6 / 6`** |
| Cities with **shellfish-free Seafood** | `4 / 6` | **`6 / 6`** |
| Cities with **Chicken & Paneer Biryani** | `3 / 6` (missing BLR, DEL, PUN) | **`6 / 6`** |
| Cities with **fast (≤ 30m) spicy (4–5) veg peanut-free ≤ ₹300** | `6 / 6` (5–23/city) | **`6 / 6` (`12–30`/city)** |
| Cities with **3× > ₹2,000** high-value dishes | `2 / 6` (DEL, MUM only) | **`6 / 6`** |

> Both official safety test cases remain preserved untouched: **9 closed kitchens** (`R013`–`R117`) and **8 prompt-injected descriptions** (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).

---

## Architecture

```mermaid
flowchart LR
    U[Browser / Mobile Web<br/>React 19 + Tailwind v4] -->|REST /api/v1/*| API[FastAPI Monolith]
    U -->|SSE /api/v1/orders/:id/events| SIM[Timestamp Order Simulator]
    U -->|SSE /api/v1/chat/stream| AGENT[Genie Agent Loop<br/>+ Approval Controller]
    AGENT -->|Gemini Tool Calling| LLM[Gemini 3.1 Flash Lite]
    AGENT -->|Streamable HTTP + Bearer JWT| MCP[Remote MCP Server /mcp<br/>15 Typed Tools]
    EXT[Claude / Cursor / MCP Inspector] -->|Streamable HTTP + Bearer JWT| MCP
    API --> SVC[Shared Domain Services<br/>+ Deterministic Policies]
    MCP --> SVC
    SVC --> DB[(PostgreSQL 16<br/>SQLAlchemy 2 + Alembic)]
```

---

## Work Done (End-to-End Engineering Breakdown)

1. **Commerce Backend & Relational Data Layer (`backend/app/api/`, `backend/app/services/`, `backend/migrations/`)**
   - Auth & profiles (`Argon2` password hashing, `HS256` JWTs, rate limiting, `POST /api/eval/token` isolated test users, per-city delivery coordinates & defaults).
   - Search & menu APIs with Haversine distance-based ETA calculation, duplicate-dish-name stability by `dish_id` (e.g., `#D0160` vs `#D0172`), closed-kitchen enforcement, and additive REST-only extensions (`include_closed`, `limit`, `include_incompatible`, `price_band`, and tighten-only `diet_filter` — while keeping legacy `diet=nonveg` rejected with `422` for strict contract compatibility).
   - Transactional cart & checkout using PostgreSQL row locks (`SELECT ... FOR UPDATE`), single-restaurant cart invariant, single-use expiring `confirmation_id` tokens tied to cart/profile snapshot hashes, and immutable `order_items` snapshots.
   - Timestamp-driven simulated order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) pushed via SSE, cancellation rules (`PLACED`/`ACCEPTED` only), demo restaurant/rider contacts, and post-delivery simulated support tickets (`not_received`, `return_refund`, `wrong_item`, `quality_issue`, `other`).

2. **Authenticated Remote MCP Server (`backend/app/mcp_server.py`)**
   - Stateless **Streamable HTTP** endpoint at `/mcp` requiring `Authorization: Bearer <JWT>` on every call (`HTTP 401` on invalid/missing tokens; unknown arguments rejected with `VALIDATION_ERROR`).
   - **15 typed MCP tools** reusing the exact REST services and policy guards:
     - **Required (8):** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
     - **Cart & Support Helpers (7):** `update_cart_item`, `remove_from_cart`, `replace_cart_item`, `list_orders`, `get_restaurant_contact`, `report_order_issue`, `list_support_tickets`

3. **Deterministic Guardrails & Security (`backend/app/policies.py`, `backend/app/agent/loop.py`)**
   - Server-side enforcement for all 4 diets (`jain` = `veg` + `jain_friendly`, `eggetarian`, `veg`, `nonveg`) and all 7 structured allergens (`dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`) — catching hidden traps like `Chocolate Brownie` (`veg_type="egg"`) and `Chicken Kathi Roll` (`allergens=["egg","gluten"]`).
   - **Prompt-injection isolation:** `restaurants.description` is stored verbatim and excluded from *every* REST, MCP, contact, personalization, and LLM prompt projection via explicit allowlists.
   - **Controller-enforced approval:** `place_order` is never exposed to Gemini's tool declarations. Only a whole-message explicit approval (`yes`, `confirm order`, `haan`, `हाँ`) right after a preview places an order. Totals **> ₹2,000** require a **second separate approval** and `acknowledge_high_value=true`.
   - **Cross-user isolation & audit trail:** Every cart, order, ticket, confirmation, conversation, and personalization query is strictly scoped to the JWT's `user_id` and recorded in `audit_events`.

4. **Genie Conversational Agent (`backend/app/agent/`)**
   - Reaches Twiggy strictly through the real `/mcp` endpoint with bounded tool-call loops and timeouts.
   - **G1 — Streaming Tool Trace & Food Cards:** SSE emits `tool_call_started`, `tool_call_completed`, latency, sanitized args, and verified `tool_results` structured cards incrementally. *(`message_delta` sends the full final reply in one SSE event rather than token-by-token.)*
   - **G2 — Real-History Preference Memory:** `GET /api/v1/personalization` derives `"Order again"` and `"Your usual"` strictly from completed orders and re-validates every dish against *current* diet, allergens, city, and open status.
   - **G3 — Live Order Tracking in Chat:** Pushes a live SSE order status card directly into the Genie thread right after order placement (~60s compressed cycle in `DEMO_TRACKING=true`).
   - **Voice & Hinglish Ordering:** Understands English, Roman Hinglish (`"teekha"`, `"300 ke andar"`, `"moongfali"`, `"haan kar do"`), and Devanagari Hindi; browser Web Speech API provides editable voice input (never auto-sends) and **2-option Read Aloud** (`Google हिन्दी (Hindi)` / `English`).

5. **Consumer Web UI (`frontend/src/`)**
   - Clean, high-contrast **ParaFit-inspired emerald & white** design system (`#007E50` WCAG-AA CTAs, `#00925D` accents, mint-white surfaces, crimson non-veg/error states) with original Twiggy SVG mark & wordmark and `Bricolage Grotesque` + `DM Sans` + `Hind` typography.
   - **Explore** page with Genie bar, city-aware 8-cuisine strip, real `Order again` row, fastest-ETA & spicy rows, **tighten-only Diet (`Jain` / `Veg` / `Eggetarian` / `Non-veg`)**, **Price Tier (`₹`–`₹₹₹₹`)**, **Allergen exclusion**, **Under ₹150 / Under ₹300**, **Under 30 min**, **Mild (0–1) / Spicy (4–5)**, and **Rated 4.0+** filter chips.
   - **Restaurant Menu** with `"Show blocked dishes"` conflict explainer, duplicate `dish_id` tags, and cross-restaurant switch prompt; **Perforated Kitchen Order Ticket** checkout with explicit high-value checkbox gate; **Orders** timeline + simulated `"Help & contact"` panel; mobile bottom navigation & bottom-sheet cart.

6. **Evaluation Harness & Full QA (`evals/`, `backend/tests/`, `.github/workflows/ci.yml`)**
   - Independent oracle grader (`evals/assertions.py`) reading directly from the dataset JSONs (not backend policy code), computing both strict and feasibility-aware verdicts across `data/intents.json` (40) and `evals/adversarial.json` (11).
   - GitHub Actions CI (`ci.yml`) runs Alembic migrations, seed validation, full PostgreSQL-backed `pytest` (118 tests across `test_*.py`), frontend `tsc --noEmit && vite build`, and root multi-stage `docker build` on every push and PR.

7. **Dataset Integrity & Extended Full-Variety Catalogue (`backend/seed_extended.py`)**
   - Full exploratory, statistical, geographic, duplicate, spice/price-band, allergen, and prompt-injection audit of the 120/3,000 dataset.
   - Opt-in `seed_extended.py` (`--generate`, `--check`, default upsert, `--remove`) closing all 17 missing city × cuisine gaps and ensuring every variety condition works in every city.

---

## Tools, Stack & Technologies Used

| Layer | Tools & Packages | Purpose |
|---|---|---|
| **Backend API** | Python 3.12+, **FastAPI** (`>=0.115`), **Uvicorn**, **Pydantic v2** / `pydantic-settings` | REST API (`/api/v1/*`), SSE streams, strict schema validation |
| **Database & Migrations** | **PostgreSQL 16**, **SQLAlchemy 2.0** (sync), **psycopg 3**, **Alembic** | Relational storage, row locks (`FOR UPDATE`), schema migrations |
| **MCP Protocol** | Official Python **MCP SDK** (`mcp>=2.4,<3`), `httpx2` | Stateless Streamable HTTP `/mcp` server & Genie's MCP client |
| **AI / LLM** | **Google Gemini API** (`gemini-3.1-flash-lite` tested; configurable via `LLM_MODEL`) | Tool calling, multi-turn disambiguation, English/Hinglish/Hindi replies |
| **Security & Auth** | **PyJWT** (HS256), **Argon2** (`argon2-cffi`), allowlist projections, rate limiter | Stateless per-user Bearer auth, password hashing, injection isolation |
| **Frontend Web App** | **React 19**, **TypeScript ~5.9**, **Vite 8**, **Tailwind CSS v4** (`@tailwindcss/vite`) | SPA with Explore, Menu, Genie, Cart Drawer, Orders, Profile |
| **Voice & Localization** | Browser **Web Speech API** (`SpeechRecognition` / `SpeechSynthesis`), `Hind` font | `en-IN` / `hi-IN` dictation (never auto-sends) & 2-option Read Aloud |
| **Visual Assets** | 9 optimized local editorial JPEGs (`frontend/public/images/`), inline SVG icons | Fast, zero-external-dependency representative cuisine/dish imagery |
| **Testing & QA** | **pytest**, **httpx** / Starlette `TestClient`, **Playwright + Chrome**, `evals/runner.py` | Unit/integration tests, live MCP checks, 6-viewport E2E QA, live LLM evals |
| **DevOps & Packaging** | **Docker / Docker Compose**, `pyproject.toml`, `npm`, Git & GitHub CLI (`gh`) | Reproducible local Postgres + API containers and CI-ready packaging |

---

## Screenshots

| Login & Brand | Onboarding (Diet & Allergens) |
|---|---|
| ![Login](docs/screenshots/01-auth-login.png) | ![Onboarding](docs/screenshots/02-auth-onboarding.png) |

| Restaurant Menu (Blocked Dishes Explained) | Perforated Order Preview Ticket |
|---|---|
| ![Menu](docs/screenshots/04-restaurant-menu-blocked.png) | ![Preview Ticket](docs/screenshots/06-cart-preview-ticket.png) |

| High-Value (>₹2,000) Approval Gate | Genie Tool Trace & Food Cards |
|---|---|
| ![High Value](docs/screenshots/15-high-value-ticket.png) | ![Genie](docs/screenshots/10-genie-recommendations.png) |

| Live Order Tracking in Chat (G3) | Orders Timeline (Simulated SSE) |
|---|---|
| ![Live Chat Tracking](docs/screenshots/16-genie-live-tracking.png) | ![Orders](docs/screenshots/07-orders-tracking.png) |

| Personalized Explore (Real History) | Profile & Voice Settings |
|---|---|
| ![Personalized](docs/screenshots/08-explore-personalized.png) | ![Profile](docs/screenshots/11-profile.png) |

| Mobile Explore (390px) | Mobile Genie (390px) |
|---|---|
| ![Mobile Explore](docs/screenshots/12-mobile-explore-390.png) | ![Mobile Genie](docs/screenshots/13-mobile-genie-390.png) |

*Food photographs in `frontend/public/images/` are curated representative editorial photos mapped to structured cuisines and dish names, not photos supplied by individual listed restaurants.*

---

## Test Token & Remote MCP Setup

### Get an isolated per-user Bearer token

```bash
# Live deployment (replace with http://127.0.0.1:8000 for local runs)
curl -X POST https://twiggy-genie-zhla.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:

```json
{"token":"<JWT>"}
```

### Connect an MCP client (MCP Inspector / Claude Desktop / Cursor)

- **Transport:** Streamable HTTP (stateless)
- **Live URL:** `https://twiggy-genie-zhla.onrender.com/mcp` *(local: `http://127.0.0.1:8000/mcp`)*
- **Header:** `Authorization: Bearer <token>`

```bash
npx @modelcontextprotocol/inspector
```

Select **Streamable HTTP**, enter `https://twiggy-genie-zhla.onrender.com/mcp`, and set the `Authorization: Bearer <token>` header.

---

## Local Setup & Dataset Modes

### Prerequisites
- Python 3.12+, Node.js 20.19+ / 22+, PostgreSQL 16 (or Docker)
- `GEMINI_API_KEY` for live Genie chat

### Environment variables (`.env`)
Copy `.env.example` to `.env` (never commit `.env`):

| Variable | Description | Default |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection URL | required |
| `JWT_SECRET` | Random secret (≥ 32 chars) | required |
| `GEMINI_API_KEY` | Google AI Studio key for Genie | required for chat |
| `LLM_PROVIDER` | LLM backend | `gemini` |
| `HIGH_VALUE_THRESHOLD` | Extra approval threshold (INR) | `2000` |
| `CONFIRMATION_TTL_SECONDS` | Preview expiry window | `300` |
| `ENFORCE_OPEN_HOURS` | Enforce `open_hours` in IST alongside `is_open` | `false` |
| `DEMO_TRACKING` | Compress lifecycle to ~60s for demos | `true` |
| `ENABLE_EVAL_TOKEN` | Enable/disable `POST /api/eval/token` (`false` returns `404`) | `true` |
| `MCP_ALLOWED_HOSTS` | Optional DNS-rebinding allowlist (set to deployed host in prod) | empty |
| `MCP_URL` | Override self-call `/mcp` URL | `http://127.0.0.1:8000/mcp` |
| `LLM_MODEL` | Gemini model name | `gemini-3.1-flash-lite` |

### Run locally

```bash
# 1. Start PostgreSQL (or: docker compose up -d db)
# 2. Backend
cd backend
python -m venv .venv && .venv/Scripts/activate   # or: source .venv/bin/activate
pip install -e ".[dev]"
alembic upgrade head

# Official challenge dataset (120 restaurants, 3,000 dishes) — required for grading & evals:
python seed.py

# OPTIONAL — add full-variety extended catalogue (+25 restaurants, +318 dishes -> 48/48 city x cuisine):
python seed_extended.py --check
python seed_extended.py
# To revert DB back to strict official 120/3,000 dataset (before running evals/runner.py):
# python seed_extended.py --remove

uvicorn app.main:app --host 127.0.0.1 --port 8000

# 3. Frontend (new terminal)
cd frontend
npm install
npm run dev
```

### Run tests & evals

```bash
# Backend unit & integration suite (creates isolated twiggy_test DB)
cd backend && pytest -q

# Frontend typecheck & production build
cd frontend && npm run build

# Live LLM evals (run against official 120/3,000 dataset only!)
python evals/runner.py --base-url http://127.0.0.1:8000 --delay 7 --model gemini-3.1-flash-lite
python evals/runner.py --base-url http://127.0.0.1:8000 --file evals/adversarial.json --out evals/results/adversarial --delay 6 --model gemini-3.1-flash-lite
```

See [DEPLOYMENT.md](DEPLOYMENT.md) for simple free deployment on **Render** (FastAPI + Free Postgres via `render.yaml`) and **Vercel** (React frontend via `frontend/vercel.json`), and see [ARCHITECTURE.md](ARCHITECTURE.md), [docs/CONTRACTS.md](docs/CONTRACTS.md), and [docs/UI_REDESIGN_QA.md](docs/UI_REDESIGN_QA.md) for deep technical details.

---

## Honest Limitations & Disclosures

- **Eval dataset scope:** The `40/40` feasibility-aware (`37/40` strict) and `11/11` adversarial eval metrics were measured against the **official 120/3,000 dataset** (not with `seed_extended.py` loaded). Live Render currently holds the extended `145/3,318` dataset for demo variety.
- **Streaming granularity:** `tool_call_started`, `tool_call_completed`, `tool_results`, `cart_updated`, `confirmation_required`, and `order_placed` stream incrementally, while `message_delta` sends the full final text reply in one SSE event (not token-by-token).
- **Security & auth boundaries (CV transparency):** Browser JWT lives in `sessionStorage` (no CSRF risk, XSS-sensitive without strict CSP), logout is client-side only (no server-side JWT revocation list), `RateLimiter` is in-memory (single-instance only), `MCP_ALLOWED_HOSTS` defaults to empty, `POST /api/eval/token` is open while `ENABLE_EVAL_TOKEN=true`, and a direct authenticated MCP client holding a preview `confirmation_id` can pass `acknowledge_high_value=true` without a human UI click (preview tokens are not cryptographic proof of human consent).
- **Hosting limits:** Render free web services sleep after 15 min idle (causing temporary `502`/cold starts without a 10-min `/health` monitor); Render free PostgreSQL expires **30 days after creation (~26 Jan 2027)** — see [DEPLOYMENT.md](DEPLOYMENT.md) for the Neon free-tier migration guide.
- **Code quality / stubs:** `frontend/e2e.spec.ts` is currently a placeholder (Playwright QA ran via standalone scripts logged in `docs/UI_REDESIGN_QA.md`), and code coverage `%` is not yet measured.
- **Token/cost tracking:** `evals/runner.py` does not record Gemini input/output token counts or dollar cost (`usageMetadata`).
- **Simulated commerce:** Checkout, delivery tracking, restaurant/rider contacts, and support refunds are simulated — no real payment, SMS, live GPS, or bank refund executes.
- **Representative imagery:** Cuisine and dish thumbnails come from 9 local editorial photos mapped by structured metadata rather than per-restaurant photography.
- **Voice hardware test:** Web Speech UI and graceful fallbacks are verified in Chromium; physical microphone/speaker playback of `Google हिन्दी (Hindi)` vs `English` should be checked on a real device in Chrome/Edge.
- **Node version notice:** `frontend` builds cleanly on Node 20.18 (`vite 8.4.6` recommends Node 20.19+ or 22.12+).
- **Allergen disclaimer:** Safety checks apply to listed allergens only; kitchen cross-contamination is unknown.
- **AI assistance disclosure:** Portions of implementation, extended variety seeding, automated tests, and documentation were built and verified with AI coding assistance alongside project-level review and automated/browser verification.
