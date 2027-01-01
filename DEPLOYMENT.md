# Twiggy Genie — Simple Free Deployment (Render + Vercel)

No credit card required. **Render Free Postgres lasts 30 days** (plenty for results arriving **11 Jan 2027**), and `render.yaml` auto-wires `DATABASE_URL` and `JWT_SECRET` for you — the **only** secret you paste is `GEMINI_API_KEY`.

- **Render** hosts FastAPI (`/api/v1/*`, `/api/eval/token`, `/mcp`, `/health`) + Free PostgreSQL 16 (and even serves a backup copy of the frontend directly).
- **Vercel** hosts the React 19 frontend on a fast CDN and proxies `/api/*`, `/mcp`, and `/health` straight to Render via [`frontend/vercel.json`](frontend/vercel.json) (zero CORS setup).

---

## Step 1 — Deploy Backend + Free Postgres on Render (~3 min)

1. Open [https://dashboard.render.com](https://dashboard.render.com) and sign in with **GitHub**.
2. Click **New → Blueprint** → select **`PRASANNA-THE-PRASANN1/TWIGGY`**.
3. Render reads [`render.yaml`](render.yaml) and shows:
   - Web service: `twiggy-genie` (Free, Singapore)
   - Database: `twiggy-genie-db` (Free Postgres 16, Singapore)
4. Paste **`GEMINI_API_KEY`** (from your local `.env`). Leave everything else as configured — `DATABASE_URL` and `JWT_SECRET` are auto-generated and wired.
5. Click **Apply** and wait ~2–4 minutes until the web service shows **Live**.
   - On startup, it automatically runs `alembic upgrade head && python seed.py` (official 120 restaurants / 3,000 dishes).
6. Copy your exact Render URL (usually `https://twiggy-genie.onrender.com`; if Render adds a suffix like `twiggy-genie-abcd.onrender.com`, update that hostname in `frontend/vercel.json` and push to `main`).

> **Tip — Prevent Render's 15-minute Free-Tier Sleep:**  
> Render free web services sleep after 15 min idle (~50s wake-up). Add a free HTTP monitor on [https://uptimerobot.com](https://uptimerobot.com) pinging `https://<your-render-url>/health` every **10 minutes** (uses ~720 hrs/month, within Render's 750 free hrs/month cap).

---

## Step 2 — Deploy Frontend on Vercel (~1 min)

1. Open [https://vercel.com](https://vercel.com) and sign in with **GitHub**.
2. Click **Add New → Project** → import **`PRASANNA-THE-PRASANN1/TWIGGY`**.
3. **Important:** Set **Root Directory** to **`frontend`**.
   - Vercel auto-detects **Vite** (`npm run build`, output `dist`) and reads `frontend/vercel.json`.
   - No environment variables are needed on Vercel.
4. Click **Deploy** → copy your `https://<project>.vercel.app` URL.

*(Note: If you later change `render.yaml`'s `SEED_EXTENDED` to `"true"` in Render's Environment tab, it adds the optional 25 restaurants / 318 dishes for 48/48 city × cuisine demo coverage. Keep `"false"` for official 120/3,000 automated grading.)*

---

## Step 3 — Verify Both URLs

Replace `<VERCEL_URL>` and `<RENDER_URL>` with your live URLs:

```bash
# 1. Health & database check (through Vercel rewrite -> Render -> Postgres)
curl https://<VERCEL_URL>/health
# Expected: {"status":"ok","database":"up"}

# 2. Eval token contract check
curl -s -X POST https://<VERCEL_URL>/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# Expected: {"token":"eyJ..."}

# 3. MCP auth gate check (without token must return HTTP 401)
curl -i -X POST https://<RENDER_URL>/mcp
# Expected: HTTP 401
```

Open `https://<VERCEL_URL>/` in Chrome and test: Sign up → Explore → Restaurant Menu → Genie chat (`"Spicy under 300"`) → Checkout → Orders.

For your submission form:
- **GitHub repo:** `https://github.com/PRASANNA-THE-PRASANN1/TWIGGY`
- **Web App URL:** `https://<VERCEL_URL>`
- **Remote MCP URL:** `https://<RENDER_URL>/mcp` *(direct Render URL is best for external MCP clients like Inspector/Claude)*
- **Eval Token Endpoint:** `POST https://<RENDER_URL>/api/eval/token`

---

## Database Expiry Migration: Render Free Postgres → Neon Free Postgres (Before ~26 Jan 2027)

Render Free PostgreSQL (`twiggy-genie-db`, created `2026-12-27`) expires **30 days after creation (~26 Jan 2027)** and is deleted after a 14-day grace period. To keep Twiggy Genie live indefinitely for **₹0 / no credit card** (e.g., on your CV and portfolio):

1. Open [https://neon.tech](https://neon.tech) → sign in with GitHub → create project `twiggy-genie` in **AWS Singapore (`ap-southeast-1`)**, Postgres **16**.
2. Click **Connect** → turn **OFF "Connection pooling"** (direct URL works cleanest with Alembic and `SELECT ... FOR UPDATE`). Copy the `postgresql://...neon.tech/...` URL.
3. In Render Dashboard → `twiggy-genie` → **Environment**:
   - Replace `DATABASE_URL` with the Neon direct URL (if Blueprint auto-sync prevents overriding `fromDatabase`, first remove the `fromDatabase` block + `databases:` block in `render.yaml`, push to `main`, then set `DATABASE_URL` in Render Environment — **do NOT remove `databases:` before Neon is ready!**).
   - *(Optional after grading ends on 11 Jan)* Set `ENABLE_EVAL_TOKEN=false` to turn off anonymous eval-account creation.
   - *(Optional)* Set `MCP_ALLOWED_HOSTS=twiggy-genie-zhla.onrender.com` to enable DNS-rebinding Host/Origin protection on `/mcp`.
4. Redeploy Render — startup automatically runs `alembic upgrade head && python seed.py` (and `seed_extended.py` if `SEED_EXTENDED=true`).
5. Verify `https://twiggy-amber.vercel.app/health` returns `{"status":"ok","database":"up"}` and run one signup/search smoke test.
6. Keep **UptimeRobot** pinging `https://twiggy-genie-zhla.onrender.com/health` every **10 minutes** to prevent Render's 15-minute idle sleep (observed cold start causes temporary `502` on the first proxied Vercel hit until Render wakes up).
