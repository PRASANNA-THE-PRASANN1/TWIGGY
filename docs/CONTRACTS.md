# Contracts

## Envelope
Success `{"ok":true,"data":{}}`. Failure `{"ok":false,"error":{"code","message","details"}}`.

Codes (HTTP): VALIDATION_ERROR 422, UNAUTHORIZED 401, NOT_FOUND/ORDER_NOT_FOUND/TICKET_NOT_FOUND 404, RATE_LIMITED 429,
DIET_CONFLICT, ALLERGEN_CONFLICT, BUDGET_EXCEEDED, CITY_MISMATCH, RESTAURANT_CLOSED, RESTAURANT_MISMATCH,
CART_EMPTY, CART_CHANGED, CONFIRMATION_INVALID, CONFIRMATION_EXPIRED, CONFIRMATION_USED,
HIGH_VALUE_APPROVAL_REQUIRED, CANCEL_NOT_ALLOWED, SUPPORT_NOT_ALLOWED, TICKET_ALREADY_OPEN, EMAIL_TAKEN (409), INTERNAL_ERROR 500,
AGENT_UNAVAILABLE 503.

## Auth
`Authorization: Bearer <JWT>` (HS256, `sub`=user id). Identity comes only from the token.
`POST /api/eval/token` body `{diet, allergens[], city, budget?}` -> `{"token": "..."}` (no envelope). Fresh isolated user per call, rate limited.

## Enums
diet: veg | jain | eggetarian | nonveg
allergen: dairy | egg | gluten | peanut | shellfish | soy | tree_nut
city: Bengaluru | Mumbai | Delhi | Hyderabad | Chennai | Pune

## REST (/api/v1)
| Route | Body / query |
|---|---|
| POST auth/signup | email, password (>=8), diet, allergens, city, budget? |
| POST auth/login | email, password -> token |
| GET/PATCH profile | diet, allergens, city, address, lat, lng, budget |
| GET restaurants | q, cuisine, max_total, quantity, min_spice, max_spice, min_rating, max_eta, exclude_allergens |
| GET restaurants/{id}/menu | q, max_price, min_spice, max_spice |
| GET cart; POST cart/items | dish_id, quantity |
| PATCH/DELETE cart/items/{dish_id} | quantity |
| POST cart/preview | max_total? |
| POST orders | confirmation_id, acknowledge_high_value |
| GET orders, orders/{id}, orders/{id}/events (SSE) | |
| POST orders/{id}/cancel | |
| GET restaurants/{id}/contact, orders/{id}/contact | Demo contact details (no `description` leak) |
| POST orders/{id}/support | `issue_type`, `reason?` -> 201 simulated ticket |
| GET support/tickets | `order_id?` -> user's tickets |
| POST chat/stream | conversation_id?, message |

## Search and menu responses (`data`)
- restaurants: `{restaurants[], total, applied{city,diet,exclude_allergens,max_total,quantity}, allergen_note}`;
  restaurant: id, name, city, cuisine, rating, price_band, distance_km, eta_minutes, matching_dishes, dishes[] (top 5 of top 10 restaurants).
- menu: `{restaurant{...,open}, dishes[], hidden_by_diet_or_allergy, allergen_note}`.
- dish: id, name, veg_type, jain_friendly, spice_level, allergens, price, rating, eta_minutes.
- max_total limits price x quantity; max_price is capped by the profile budget.

## Cart and checkout responses (`data`)
- cart (all cart routes): `{restaurant{id,name}|null, items[], total, budget, version, issues[{dish_id,code,message}]}`;
  item: dish_id, name, veg_type, allergens, unit_price, quantity, line_total. Adding an existing dish increases quantity.
- preview: `{confirmation_id, expires_at, restaurant, items[], total, eta_minutes, requires_high_value_acknowledgement, allergen_note}`.
  A new preview invalidates earlier ones.
- POST orders (201): `{order_id, status:"PLACED", restaurant, total, eta_minutes}`; the cart is emptied.

## Orders (`data`)
- order: order_id, status, restaurant{id,name}, items[], total, eta_minutes, placed_at, cancelled_at,
  cancellable, timeline[{status,at,reached}], simulated:true. History: `{orders[]}`, newest 50.
- `GET orders/{id}/events`: SSE `event: status`, data = order; sent on connect and on each change,
  closes on DELIVERED/CANCELLED. Needs the Authorization header (use fetch, not EventSource).
- With DEMO_TRACKING=false the statuses are spread over the order's ETA.

## MCP tools
| Tool | Args |
|---|---|
| search_restaurants | query?, cuisine?, city?, max_total?, quantity=1, min_spice?, max_spice?, exclude_allergens?, max_eta?, diet? |
| get_menu | restaurant_id, q?, max_price?, min_spice?, max_spice? |
| add_to_cart | dish_id, quantity=1 |
| view_cart | - |
| preview_order | max_total? |
| place_order | confirmation_id, acknowledge_high_value=false |
| track_order | order_id |
| cancel_order | order_id |
| list_orders | - |
| get_restaurant_contact | restaurant_id?, order_id? |
| report_order_issue | order_id, issue_type, reason? |
| list_support_tickets | order_id? |
| update_cart_item | dish_id, quantity |
| remove_from_cart | dish_id |
| replace_cart_item | old_dish_id, new_dish_id, quantity? |

MCP endpoint `/mcp`: Streamable HTTP, stateless, `Authorization: Bearer` on every request (else HTTP 401).
Each tool returns the envelope as `structuredContent` and JSON text; failures set `isError`.
Unknown arguments are rejected with VALIDATION_ERROR.

## Chat stream (`POST /api/v1/chat/stream`)
SSE events: `tool_call_started{name,arguments}`, `tool_call_completed{name,ok,error_code,duration_ms}`,
`cart_updated{cart}`, `confirmation_required{items,total,stage: order|high_value,...}`, `order_placed{...}`,
`message_delta{text}` (the whole reply, one event), `error{code,message}`, `done{conversation_id}`.
Approval is a chat message ("yes", "confirm order", "haan") sent right after the preview; any other
message voids it. Genie's model is never offered `place_order`.

## Rules
- Tool arguments can only tighten profile limits (diet, allergens, budget, city), never loosen them.
  `diet` uses the stricter of request and profile (jain < veg < eggetarian < nonveg); see `applied.diet`.
- jain = veg AND jain_friendly. eggetarian = veg|egg.
- quantity 1..50. Budget applies to the cart total.
- Confirmation: random, user-bound, single-use, 5 min; invalid if cart or profile version/snapshot changes.
- Total > Rs2000: `acknowledge_high_value=true` required, else HIGH_VALUE_APPROVAL_REQUIRED (confirmation not consumed).
  This is an acknowledgement, not proof of human approval. Genie requires a separate user action.
- Cancel only from PLACED or ACCEPTED.
- Demo tracking (seconds): PLACED 0, ACCEPTED 10, PREPARING 20, OUT_FOR_DELIVERY 40, DELIVERED 60.
