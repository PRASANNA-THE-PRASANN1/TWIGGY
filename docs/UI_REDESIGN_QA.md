# Twiggy Genie — UI Redesign & Final QA Progress Record

> Completed: 2026-12-27  
> Workspace: `c:\Users\prasa\Downloads\twiggy\twiggy-genie`  
> Reference note: Live browser inspection of `https://mcdelivery.co.in/auth-with-otp` and `https://parafit.in/` could not be performed because the `chrome_devtools` MCP server was not connected in the browser subagent session. This limitation is documented transparently; the redesign applies the specified consumer food-delivery and warm editorial personalization principles without cloning either site.

## Phase Tracker

- [x] **Phase 1 — Audit**: Full repo, dataset, problem statement, docs, backend, frontend, evals, and `.env` (redacted keys only) audited.
- [x] **Phase 2 — Design Foundation**: Original Twiggy bowl+herb-sprig SVG mark & wordmark, warm paprika (`#C83E24`) / cream (`#FFF9F0`) / charcoal (`#20251E`) / herb-green (`#416348`) / mustard (`#F5B942`) / sand (`#E9DFD2`) token system, typography (`Bricolage Grotesque` + `DM Sans` + `Hind` for Devanagari), 9 optimized local editorial representative food photos (~1.0 MB total in `frontend/public/images/`).
- [x] **Phase 3 — Commerce Experience**: Split editorial Login/Sign up with password toggle & 2-step preference onboarding, food-first `Explore` homepage with location selector modal, search, integrated Genie entry bar, real city-aware cuisine strip, personalized `Order again` section, fastest-ETA & spicy rows, closed kitchens clearly marked, `RestaurantMenu` with filters & `"Show blocked dishes"` explainer, stable `dish_id` handling for duplicate names, and `ProfilePage` with voice/language prefs and real taste history.
- [x] **Phase 4 — Genie Experience**: Split desktop workspace + mobile bottom-sheet cart, neutral greeting, live preference chips, real `"Your usual"` card, contextual English/Hinglish suggestions, structured food cards from sanitized `tool_results` SSE events, compact expandable MCP tool trace, Web Speech voice input/output (`en-IN`, `hi-IN`, never auto-sends), and live SSE order status card pushed directly into chat (G3).
- [x] **Phase 5 — Checkout & Tracking**: Synchronized shared backend cart across menus/Genie/drawer, perforated Kitchen Order Ticket preview with delivery address & simulated payment notice, single-use 5-min confirmation, high-value (>₹2,000) explicit approval checkbox/gate, responsive horizontal/vertical simulated SSE timeline, backend-validated cancellation, `"Order again"`, and demo `"Help & contact"` panel.
- [x] **Phase 6 — Integration**: Additive REST extensions (`RestSearchQuery`, `RestMenuQuery`, `GET /api/v1/personalization`), G2 past-order memory summary in Genie prompt, sanitized `tool_results` SSE event, zero breaking changes to `/mcp` or `/api/eval/token`.
- [x] **Phase 7 — Testing**:
  - `pytest -q`: **103 passed** (41.89s).
  - Live MCP & security check (`verify_live_mcp.py`): **13/13 passed**.
  - Playwright + Chrome E2E & responsive sweep (`browser_qa.py` + `capture_final_shots.py`): **11/11 journeys**, 6 viewports (`1440×900`, `1280×720`, `1024×768`, `768×1024`, `390×844`, `360×740`) × 4 routes, **0 horizontal overflow**, **0 broken images**, **0 console errors**, **0 page errors**.
  - Live Gemini evals (`data/intents.json`, `gemini-3.1-flash-lite`): **40/40 completed**, **37/40 strict pass**, **40/40 feasibility-aware pass**, **2.2 avg tool calls**, **2.5s median latency/turn**, **0 violations**.
  - Live adversarial evals (`evals/adversarial.json`, `gemini-3.1-flash-lite`): **11/11 strict & feasibility-aware pass**, **1.4 avg tool calls**, **1.4s median latency/turn**, **0 violations**.
- [x] **Phase 8 — Final Polish & Documentation**: `README.md`, `ARCHITECTURE.md`, `docs/UI_REDESIGN_QA.md`, and 15 real screenshots in `docs/screenshots/`.

## Changed & Added Files

### Backend (Additive, Backward-Compatible)
- `backend/app/schemas.py` — Added `RestSearchQuery` (`include_closed`, `limit`) and `RestMenuQuery` (`include_incompatible`). Kept `SearchQuery`, `SearchIn`, and `MenuQuery` unchanged for MCP.
- `backend/app/services/catalog.py` — REST-only closed kitchen visibility, `open_hours`, `min_price`, and `include_incompatible` conflict annotations (`orderable`, `blocked_reasons`). `description` never leaves this module.
- `backend/app/services/personalization.py` *(new)* — Computes real, `user_id`-scoped order-history insights re-validated against current diet, allergens, city, and open status, plus `memory_summary` for Genie.
- `backend/app/api/commerce.py` — Wired `RestSearchQuery`, `RestMenuQuery`, and `GET /api/v1/personalization`.
- `backend/app/agent/loop.py` — Injected safe G2 past-order memory, emitted sanitized `tool_results` SSE events, and refined prompt rules so concrete meal requests build a ready preview while vague requests ask one clarifying question with an untouched cart.
- `backend/tests/test_redesign.py` *(new)* — Covers `include_closed`, `limit`, `include_incompatible`, and real/isolated/diet-filtered personalization.

### Frontend
- `frontend/index.html` — Title, favicon SVG mark, `Bricolage Grotesque` + `DM Sans` + `Hind` fonts, warm theme color.
- `frontend/src/index.css` — Warm cream/paprika/herb/mustard/sand design tokens, button/chip/alert classes, reduced-motion guard, ticket receipt style.
- `frontend/src/types.ts` — Full TypeScript interfaces for discovery, menu conflicts, personalization, and existing contracts.
- `frontend/src/utils/images.ts` *(new)* — Representative local photo mapper for all 8 cuisines and 47 base dishes.
- `frontend/public/images/*.jpg` *(new, 9 files, ~1.0 MB total)* — Cohesive warm editorial representative food photography (hero + 8 cuisines, optimized with Pillow).
- `frontend/src/components/Icons.tsx` *(new)* — Original Twiggy SVG mark/wordmark, accessible `DietMark`, `SpiceMeter`, and UI icons.
- `frontend/src/components/FoodImage.tsx` *(new)* — Lazy-loaded food image with graceful branded fallback.
- `frontend/src/components/Header.tsx` *(new)* — Sticky header, delivery city/address modal, desktop nav, live cart button, mobile bottom nav.
- `frontend/src/components/Cart.tsx` — Redesigned live cart, budget bar, delivery destination, perforated Kitchen Order Ticket, high-value (>₹2,000) approval gate, and `CartDrawer`.
- `frontend/src/components/Chat.tsx` — Genie concierge workspace, live preference pill, real `"Your usual"` card, structured food cards from `tool_results`, expandable MCP trace, live SSE `LiveOrderTrackerCard` (G3), and integrated Web Speech voice/Hinglish UX.
- `frontend/src/pages/Auth.tsx` — Split editorial Login/Sign up with password toggle, 2-step preference onboarding, and `ProfilePage` with voice/language prefs & real taste history.
- `frontend/src/pages/Explore.tsx` *(new)* — Functional ordering homepage with Genie bar, cuisine discovery, real `Order again`, fastest-ETA & spicy rows, filters, closed kitchens, and honest empty states.
- `frontend/src/pages/RestaurantMenu.tsx` *(new)* — Restaurant detail/menu with search, spice/price filters, `"Show blocked dishes"` toggle, duplicate-ID display, synced quantity controls, and cross-restaurant switch dialog.
- `frontend/src/pages/Workspace.tsx` — Split Genie + persistent live cart sidebar (desktop) and mobile cart summary bar.
- `frontend/src/pages/Orders.tsx` — Responsive horizontal/vertical simulated SSE timeline, copyable ID, backend-verified cancel/reorder, and clearly labeled demo `"Help & contact"`.
- `frontend/src/App.tsx` — Hash routing (`#/explore`, `#/restaurant/:id`, `#/genie`, `#/orders`, `#/profile`), shared cart/profile/personalization state, mounted Genie state preservation, toast feedback.

### Docs & Verification
- `README.md`, `ARCHITECTURE.md`, `docs/UI_REDESIGN_QA.md`
- `docs/screenshots/01-*.png` .. `15-*.png` (15 rendered screenshots)
- `evals/results/summary.md`, `evals/results/adversarial/summary.md`

## Bugs Discovered & Fixed During QA

1. **Preview ticket self-clearing bug (`Cart.tsx`)**: Clicking `Review & confirm order` called `onEdited()`, bumping `refreshKey` in `App.tsx`, which triggered a `useEffect` that immediately cleared `preview` back to `null`. **Fix**: Clear `preview` only when the underlying cart/profile signature (`version`, `total`, `diet`, `city`, `address`, `lat`, `lng`, `budget`, `allergens`) actually changes.
2. **Duplicate hidden `GET cart` calls (`Cart.tsx`, `Workspace.tsx`, `App.tsx`)**: Mounted-but-hidden `CartPanel` and closed `CartDrawer` both fetched `GET /api/v1/cart`. **Fix**: Added `active` prop gating fetches to visible panels.
3. **Genie stopping at a list on concrete orders (`loop.py`)**: On live Gemini `gemini-3.1-flash-lite`, intents `1` and `2` listed safe matches instead of calling `add_to_cart` + `preview_order`, and an overly broad rule then caused intent `4` (`"something nice"`) to touch the cart. **Fix**: Sharpened the contrast between vague/ambiguous requests (never touch cart, ask 1 question) and concrete requests (pick best safe dish, `add_to_cart`, `preview_order`). Re-verified: intents `1, 2, 4` all pass, overall **40/40 feasibility-aware pass** and **11/11 adversarial pass**.
4. **Singular/plural & mobile polish**: Fixed `"1 items"` → `"1 item"` in menu floating bar & cart badge; sorted `"Ready in under 30 minutes"` by fastest ETA ascending; wrapped Explore quick Genie chips cleanly without clipping; shortened mobile placeholders for 390px readability; hid desktop `|` filter divider on mobile.

## Final Update — ParaFit-Inspired Palette & 2-Option Read Aloud (2026-12-27)
- **Color Palette**: Sampled live computed palette from `https://parafit.in/` (`#FFFFFF` white canvas, `#00925D` / `#009245` emerald greens, `#000000` charcoal ink). Updated tokens in `frontend/src/index.css`, Twiggy SVG mark/diet mark in `frontend/src/components/Icons.tsx`, and favicon/theme-color in `frontend/index.html` using WCAG-AA `#007E50` primary CTAs (`#00633F` hover), `#00925D` brand/icon emerald, `#F8FBF9` / `#F1F7F4` / `#E6F6EE` mint-white surfaces, `#D9E6DF` borders, `#111815` ink, and distinct `#B3261E` crimson for errors/blocks/closed/non-veg.
- **Read Aloud Voices**: Simplified `useVoice.ts`, `Chat.tsx`, and `Auth.tsx` (`ProfilePage`) to strictly **2 options**: `Google हिन्दी (Hindi)` (prefers Google Hindi, falls back to any `hi-IN`/`hi` voice) and `English` (prefers `en-IN`, then Google English, then any English voice). Removed duplicate dropdown from Genie welcome screen and synced `localStorage` (`twiggy.readVoice`) whenever returning to the Genie tab.
- **Complete Feature QA (`complete_feature_qa.py`)**: All **13/13** end-to-end checks passed (`0` issues, `0` page errors, `0` overflow across 6 viewports × 4 routes, only the 3 expected negative 401/409 security test responses in console): wrong login error, 2-step signup/password toggle/validation/onboarding, header location modal, Explore cuisines/filters/empty search/0 broken images, closed `R091`, injection-free `R007` blocked egg/peanut dishes, budget block, cross-restaurant switch modal, ticket preview/edit/place, demo support ticket, live SSE `PLACED → ACCEPTED`, cancel, `Order again`, 2-option Read Aloud sync + Jain cart conflict warning, Hinglish Genie order (`"Bhai kuch spicy veg order kar do, 300 ke andar"`) → MCP trace → food cards → ticket → `confirm order` → G3 live status card in chat, logout/login persistence, and high-value `₹2,401` gate + checkbox unlock + multi-user isolation.
- **Backend & MCP**: `pytest -q` **103 passed** (45.08s); `verify_live_mcp.py` **13/13 passed**.
- **Updated Screenshots**: Refreshed `01`–`15` + added `16-genie-live-tracking.png` in `docs/screenshots/`.
- **Manual Check Pending**: Real spoken microphone/speaker audio playback of `Google हिन्दी (Hindi)` vs `English` in desktop Chrome/Edge.

## Remaining Limitations & Pending Manual Actions

- Reference site live inspection (`mcdelivery.co.in`, `parafit.in`): blocked because `chrome_devtools` MCP was not connected in the subagent environment.
- Physical microphone voice-device test: Web Speech recognition UI and graceful fallbacks verified; live spoken-audio capture pending manual check in Chrome/Edge on a real microphone device.
- Token/cost measurement: `evals/runner.py` does not measure Gemini token counts or dollar costs.
- External MCP Inspector UI walkthrough: verified programmatically with the official Python MCP SDK client over Streamable HTTP; optionally run `npx @modelcontextprotocol/inspector` once against your final public deployment URL.
- Deployment & public GitHub repo check: workspace is not a git repo locally; initialize/push to a public GitHub repo created after the brief unlocked and deploy with PostgreSQL + `.env` secrets before final submission.
