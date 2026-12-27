# Twiggy Genie — Free Deployment Guide (Live Until 11 Jan 2027+)

The repository is configured for **single-container, single-URL deployment** via the root [`Dockerfile`](Dockerfile):
- `/` → React 19 + Tailwind CSS v4 SPA (Explore, Menu, Genie, Orders, Profile)
- `/api/v1/*` → FastAPI Commerce API & SSE streams
- `/api/eval/token` → Automated test-token endpoint
- `/mcp` → Authenticated remote MCP server (Streamable HTTP)
- `/health` → Health check (`{"status":"ok","database":"up"}`)

Because frontend and backend share one origin, **no CORS configuration or separate frontend rewrite proxy is needed**.

---

## Step 1 — Free PostgreSQL on Neon (No Credit Card, Never Expires)

1. Open [https://neon.tech](https://neon.tech) and sign up with **GitHub**.
2. Create a new project:
   - Name: `twiggy-genie`
   - Region: **AWS Asia Pacific (Singapore) `ap-southeast-1`** (closest to India)
   - Postgres version: **16** (or default)
3. Click **Connect** → **turn OFF "Connection pooling"** (direct connection works cleanest with Alembic migrations and `SELECT ... FOR UPDATE` row locks).
4. Copy the connection string (`postgresql://...neon.tech/neondb?sslmode=require...`). Keep it handy — `app/config.py` automatically converts `postgresql://` to `postgresql+psycopg://`.

---

## Step 2 — Generate a Strong `JWT_SECRET` (Locally, Never Commit)

Run this in your terminal and copy the printed value:

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

---

## Option A (Recommended for Smooth Grading) — Railway + Neon

**Why:** **No sleep / no 50-second cold starts**, 30-day free trial with **\$5 credit**, **no credit card required**. Putting Postgres on Neon keeps your \$5 credit strictly for the small FastAPI container so it easily stays live past **11 Jan 2027**.

1. Open [https://railway.com](https://railway.com) and sign in with **GitHub**.
2. Click **New Project → Deploy from GitHub repo → `PRASANNA-THE-PRASANN1/TWIGGY`**.
   - Railway auto-detects the root **`Dockerfile`** (no `railway.toml` needed).
3. Go to the service's **Variables** tab → add:
   | Key | Value |
   |---|---|
   | `DATABASE_URL` | *(your Neon direct connection URL)* |
   | `JWT_SECRET` | *(the random string from Step 2)* |
   | `GEMINI_API_KEY` | *(your Google AI Studio key from your local `.env`)* |
   | `LLM_PROVIDER` | `gemini` |
   | `LLM_MODEL` | `gemini-3.1-flash-lite` |
   | `DEMO_TRACKING` | `true` |
   | `ENFORCE_OPEN_HOURS` | `false` |
   | `HIGH_VALUE_THRESHOLD` | `2000` |
   | `CONFIRMATION_TTL_SECONDS` | `300` |
   | `SEED_EXTENDED` | `false` *(keep `false` for official 120/3,000 grading; set `true` only if you want 48/48 extended demo catalogue)* |
   - **Leave `MCP_URL` unset** so Genie automatically calls `http://127.0.0.1:$PORT/mcp`.
4. Go to **Settings → Networking → Generate Domain** to get your public `https://<app>.up.railway.app` URL.
5. Go to **Settings → Deploy → Healthcheck Path** → set to `/health` (timeout `120`).
6. Click **Deploy** (or let the variable update trigger a redeploy). On boot, the container automatically runs `alembic upgrade head && python seed.py && uvicorn ...`.
7. Check **Usage** every few days to confirm credit stays comfortably above \$0 until 11 Jan.

---

## Option B (Always-Free Backup, Zero Expiry) — Render + Neon + UptimeRobot

**Why:** **No credit card** and never expires, using the included [`render.yaml`](render.yaml) Blueprint.

1. Open [https://dashboard.render.com](https://dashboard.render.com) and sign in with **GitHub**.
2. Click **New → Blueprint** → select `PRASANNA-THE-PRASANN1/TWIGGY`.
3. Render reads `render.yaml` and asks for the 2 secret values (`sync: false`):
   - `DATABASE_URL` → your Neon direct URL
   - `GEMINI_API_KEY` → your Google AI Studio key
   - (`JWT_SECRET` is auto-generated securely by Render!)
4. Click **Apply** and wait ~2–4 minutes for the Docker build & seed to finish.
5. **Important — Prevent 15-minute Free-Tier Sleep:**
   - Open [https://uptimerobot.com](https://uptimerobot.com) (free, no card) → **Add New Monitor**:
     - Type: `HTTP(s)`
     - URL: `https://<your-service>.onrender.com/health`
     - Monitoring interval: **10 minutes**
   - One kept-awake service uses ~720 hrs/month (inside Render's 750 free hrs/month cap).

---

## Step 3 — Verify Your Live Deployment

Replace `<URL>` with your deployed `https://...` URL:

```bash
# 1. Health & database check
curl https://<URL>/health
# Expected: {"status":"ok","database":"up"}

# 2. Eval token contract check
curl -s -X POST https://<URL>/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# Expected: {"token":"eyJ..."}

# 3. MCP auth gate check (without token must return HTTP 401)
curl -i -X POST https://<URL>/mcp
# Expected: HTTP 401

# 4. Browser check: open https://<URL>/ in Chrome
#    Sign up -> Explore -> Restaurant Menu -> Genie chat ("Spicy under 300") -> Checkout -> Orders
```

### Optional — Verify Remote MCP via MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```
- Transport: **Streamable HTTP**
- URL: `https://<URL>/mcp`
- Header: `Authorization: Bearer <token from step 2>`

---

## Security & Submission Checklist

- Never paste `GEMINI_API_KEY`, `DATABASE_URL`, or `JWT_SECRET` into GitHub, screenshots, or chat.
- Keep `SEED_EXTENDED=false` when submitting for automated grading against the official 120/3,000 dataset (you can switch it to `true` later for full-variety demos and redeploy).
- Update your submission form with:
  - GitHub repo: `https://github.com/PRASANNA-THE-PRASANN1/TWIGGY`
  - Live Web App URL: `https://<URL>`
  - Remote MCP URL: `https://<URL>/mcp`
  - Eval Token Endpoint: `POST https://<URL>/api/eval/token`
