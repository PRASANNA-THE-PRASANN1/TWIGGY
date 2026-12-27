# Twiggy Genie — Architecture

Twiggy Genie is a modular monolith composed of three tightly integrated pieces backed by PostgreSQL:

1. **Twiggy Commerce API** (`backend/app/api/`, `backend/app/services/`) — FastAPI REST endpoints (`/api/v1/*`) and automated test-token provisioning (`POST /api/eval/token`).
2. **Remote MCP Server** (`backend/app/mcp_server.py`) — Stateless Streamable HTTP mounted at `/mcp`, authenticated per user with `Authorization: Bearer <JWT>`, invoking the exact same backend services and deterministic policy rules as REST.
3. **Genie Web App** (`frontend/src/`) — React 19 + TypeScript + Tailwind CSS v4 + Vite 8 consumer food-delivery interface integrating conventional browsing (`Explore`, `RestaurantMenu`, `Cart`, `Orders`, `Profile`) with conversational AI ordering (`Genie`) powered by the same `/mcp` endpoint.

```text
Browser (React SPA)
  ├─ REST (/api/v1/*) ─────────────────────────► FastAPI Services ──► PostgreSQL 16
  ├─ SSE  (/api/v1/orders/{id}/events) ────────► Order Simulator  ──► (timestamps only)
  └─ SSE  (/api/v1/chat/stream) ──► Genie Loop ──► MCP Client ──► /mcp (Streamable HTTP)
                                        │                              ▲
External MCP Client (Inspector/Claude) ─┴──────────────────────────────┘
```

## Key Design Decisions

- **Deterministic Backend Guardrails (`backend/app/policies.py`, `services/commerce.py`)**: Diet (`jain`, `veg`, `eggetarian`, `nonveg`), structured allergens (`dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`), city matching, open-restaurant enforcement, budget caps, and single-use expiring order confirmations are enforced in Python and PostgreSQL row locks (`SELECT ... FOR UPDATE`), never delegated to LLM prompts.
- **Prompt-Injection Isolation**: `restaurants.description` contains adversarial instructions in 8 dataset records. It is stored verbatim in PostgreSQL (read-only dataset) and excluded from every REST, MCP, personalization, contact, and LLM projection via explicit field allowlists.
- **Approval Controller (`backend/app/agent/loop.py`)**: `place_order` is never exposed in the tool declarations sent to Gemini. The application executes `place_order` only when the user's very next message after `preview_order` is a whole-message approval (`yes`, `confirm order`, `haan`, `हाँ`, etc.). Orders above ₹2,000 require a second separate approval step and `acknowledge_high_value=true`.
- **Single Source of Truth**: Conventional menus, cart drawer, persistent Genie cart sidebar, MCP tools, and the order preview ticket all read and mutate the same per-user PostgreSQL `carts` table.
- **Additive REST Extensions (MCP Unchanged)**:
  - `RestSearchQuery` adds optional `include_closed`, `limit`, `diet_filter` (strictly tighten-only via `strictest_diet()`), and `price_band` (`1..4`). Defaults and the legacy `diet` rejection (`422`) preserve existing `/api/v1/restaurants` behavior; MCP `SearchIn` is unchanged.
  - `RestMenuQuery` adds optional `include_incompatible` so the menu UI can explain blocked dishes with exact backend reasons without bypassing restrictions (MCP `MenuQuery` is unchanged).
  - `backend/seed_extended.py` + `data/extended/` provide an **opt-in** 25-restaurant / 318-dish full-variety pack (`R121`–`R145`, `D3001`–`D3318`) closing all 17 missing city × cuisine cells and adding `price_band=4`, late-night coverage, soy-free Chinese, zero-allergen `≤ ₹150` desserts, egg-free fried rice, shellfish-free seafood, and all 4 diet tiers across all 6 cities without modifying the read-only official 120/3,000 challenge dataset.
  - `GET /api/v1/personalization` derives real order-history insights (`usual_restaurant`, `frequent_dishes`, `preferred_cuisines`, `typical_order_total`) strictly scoped to `user_id` and re-validated against the user's *current* diet, allergens, city, and restaurant open status. A safe summary is injected into Genie's system prompt (G2).
  - `POST /api/v1/chat/stream` emits sanitized `tool_results` SSE events alongside `tool_call_started` / `tool_call_completed` so Genie renders structured food cards from verified MCP responses rather than parsing free-form LLM text.
- **Simulated Order Lifecycle (`backend/app/services/orders.py`)**: Status is computed purely from `placed_at` and `cancelled_at` (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, compressed to ~60s when `DEMO_TRACKING=true`, or spread across the order's ETA when `DEMO_TRACKING=false`). Cancellation is permitted only in `PLACED` or `ACCEPTED`.
- **Hinglish & Voice Ordering (`frontend/src/hooks/useVoice.ts`, `agent/loop.py`)**: Uses browser-native Web Speech API (`SpeechRecognition` / `SpeechSynthesis`) with `en-IN` and `hi-IN` modes. Voice transcripts fill an editable input and never auto-send. Hinglish terms are normalized and translated in prompt guidance while passing through identical MCP validation.
