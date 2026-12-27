# Twiggy Genie — Spec

Secure, multilingual, MCP-native food ordering. Modular monolith: FastAPI (`/api/v1`, `/mcp`, `/api/eval/token`) + PostgreSQL + React.

## Scope
P0: auth/profile, commerce API, remote MCP (Streamable HTTP), multi-turn agent, guardrails, evals.
P1: streaming chat, tool trace, live cart, SSE tracking. Bonus: voice in/out, Hinglish.
Out: group ordering, weather, real payments.

## Decisions
1. Backend enforces every rule; the LLM only suggests.
2. Genie reaches commerce through the real MCP endpoint.
3. Sync SQLAlchemy 2.0 + psycopg 3. No LangChain/LangGraph/vector DB/Redis.
4. One cart per user, one restaurant per cart.
5. Catalogue price is the final price (no fees or taxes).
6. `is_open` is authoritative; hours are enforced only if `ENFORCE_OPEN_HOURS=true` (IST).
7. Restaurant `description` is stored raw and never sent to clients or the LLM.
8. Profiles without coordinates use city-centre coordinates.
9. Dataset files are read-only. IDs are never changed.

## Known dataset conflicts (report, never fake)
- No biryani in Bengaluru, Delhi, Pune (intents 5, 15, 29).
- No Desserts-cuisine dish <= Rs150 without tree_nut in Chennai, Hyderabad, Mumbai (intents 20, 34).
- Every Chinese dish contains soy.
- "Spice House 7" (intent 6) does not exist.
- Spice level includes 0 (dataset README says 1-5).
- Intent 5: budget 400 blocks the order before the Rs2000 approval step.
