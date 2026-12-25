# Twiggy Genie — Architecture

This document explains **how** Twiggy Genie is put together: the components, the request lifecycles, the data model, the agent and guardrail design, and the trade-offs behind them. For setup and API usage, see [README.md](./README.md).

---

## 1. Goals & constraints

| Goal | How the design meets it |
| --- | --- |
| **Safe by construction** | All commerce decisions live in deterministic Python (`CommerceCore`). The LLM (or local planner) can only *request* tool calls; Pydantic validation and guardrails execute every call. Unsafe items, closed restaurants and unconfirmed high-value orders are rejected below the agent layer. |
| **One behaviour across surfaces** | Chat agent, REST tools, REST cart/order endpoints and the MCP server all funnel through `call_tool(name, arguments, user_id)`. There is no second implementation of ordering logic. |
| **No-key usability** | `LocalPlanner` implements the same tool-calling contract deterministically. A missing (or failing) OpenAI key never disables the product or evals. |
| **Streaming & observability** | Chat is streamed over SSE. A `LatencyMeter` records request start → first SSE byte, first token, per-tool and per-LLM timings; the logger writes SQLite and `logs/latency.jsonl` on every turn. |
| **Reproducible evaluation** | 40 dataset intents × real HTTP/SSE turns, with expect-rule validation against the source catalogue and isolated per-intent eval users. 70 deterministic tests cover core, guardrails, confirmations, Jain/allergen taxonomy, dish resolution, auth, API, raw MCP and the OpenAI engine (mocked streams). |
| **Trustworthy data** | Dataset IDs are preserved. Restaurant descriptions are treated as untrusted data and sanitized before they can reach an LLM or client. |

**Runtime stack:** Python 3.14 + FastAPI + FastMCP 4.x (Streamable HTTP) + SQLAlchemy 2.x/SQLite + official `openai` SDK; React 18 + Vite 6; no UI framework, no external state library, no infrastructure beyond one process and one SQLite file.

---

## 2. System context

```mermaid
flowchart TB
  subgraph Clients
    WEB["React SPA<br/>chat · tool trace · cart · order tracker · voice"]
    EXT["External MCP clients<br/>MCP Inspector · Cursor · Claude Desktop"]
    EVAL["evals/run_evals.py<br/>test_core.py"]
  end

  subgraph Process["Single uvicorn process — app.main:app"]
    API["FastAPI routes<br/>/api/auth · /api/chat (SSE) · /api/cart · /api/orders<br/>/api/tools · /api/metrics · / and /assets"]
    MCP["FastMCP app<br/>http_app(path='/mcp', streamable-http, stateless, JSON)"]
    AUTH["auth.py<br/>JWT (HS256) · bcrypt · eval token · TwiggyTokenVerifier"]
    AGENT["agent.py<br/>run_agent: OpenAI engine or LocalPlanner<br/>ToolRunner · LatencyMeter"]
    CORE["core.py + filters.py<br/>CommerceCore (pure Python)"]
    SEED["seed.py<br/>in-memory indices: city→restaurants, restaurant→menu"]
    STORE["store.py + models.py<br/>SQLAlchemy / SQLite + latency JSONL"]
  end

  WEB -->|"REST + fetch-stream SSE"| API
  EXT -->|"POST /mcp, Bearer"| MCP
  EVAL -->|"spawns server / HTTP"| API
  API --> AUTH
  MCP --> AUTH
  API --> AGENT
  AGENT -->|"call_tool()"| CORE
  MCP -->|"call_tool()"| CORE
  API -->|"call_tool() / direct"| CORE
  CORE --> SEED
  CORE --> STORE
  AGENT --> STORE
  API --> STORE
```

**Key structural decision — route ordering.** FastMCP's `http_app(path="/mcp", transport="streamable-http", stateless_http=True, json_response=True)` is a full ASGI app. FastAPI mounts it at `"/"` **last**, after every explicit route:

```text
/api/*  →  FastAPI routers
/assets →  StaticFiles(frontend/dist/assets)
/       →  FileResponse(frontend/dist/index.html)
/favicon.ico → JSON 404 or built asset
/       →  app.mount("/", mcp_app)   ← last; handles POST /mcp
```

A catch-all SPA route (`/{path:path}`) would sit at the same level and intercept `/mcp`, breaking the MCP endpoint. Since the frontend has no client-side URL routes (it is a single screen with in-memory panels), no fallback route is required. `lifespan` runs `async with mcp_app.lifespan(app)` so the MCP session manager initialises with FastAPI.

---

## 3. Module map

| File | Responsibility | Depends on |
| --- | --- | --- |
| `backend/app/store.py` | Env-driven settings (with optional `.env` loading), SQLite engine/session factory, DB init, CRUD helpers for users/sessions/messages/cart/confirmations/orders/latency, latency summary stats. | `models.py` |
| `backend/app/models.py` | SQLAlchemy 2.0 ORM tables; Pydantic request models (`RegisterRequest`, `ProfileIn`, `ChatRequest`, …); tool argument models and generated JSON schemas (`TOOL_ARG_MODELS`, `TOOL_SCHEMAS`, `TOOL_NAMES`); diet/allergen normalisers. | SQLAlchemy, Pydantic |
| `backend/app/seed.py` | Loads `restaurants.json` + `dishes.json`, builds immutable `SeedData` with O(1) lookups (`restaurant(id)`, `dish(id)`, `menu(restaurant_id)`), city/cuisine/family indexes, seeds demo user + eval user. | `filters.py`, `store.py` |
| `backend/app/filters.py` | Pure functions: city centres, haversine, travel/ETA math, injection detection + `sanitize_text`, diet/allergen conflict checks, dish candidate filtering, dish ranking, restaurant search + scoring, public serialisers. | stdlib + constants |
| `backend/app/core.py` | `CommerceCore`: search/menu, cart build + guardrails, confirmation mint/verify/consume, order creation, deterministic status derivation, cancellation, listing. Owns all business rules. | `seed.py`, `filters.py`, `store.py` |
| `backend/app/auth.py` | bcrypt hashing, JWT create/decode, bearer/eval-token resolver (`get_current_user`), profile normalisation from payloads, guest/eval/demo users, `TwiggyTokenVerifier` for FastMCP. | `store.py`, `seed.py`, `models.py` |
| `backend/app/tools.py` | Tool descriptions, `call_tool()` (Pydantic validate → dispatch → serialisable result), `format_tool_result()`, `_tool_handler()` for FastMCP, `FastMCP` instance with 8 `FunctionTool`s and auth. | `models.py`, `core.py`, `auth.py` |
| `backend/app/agent.py` | `run_agent()` engine selection, `LatencyMeter`, `ToolRunner`, SSE event shaping, `_openai_engine()` (streaming chat completions + tool calling), `LocalPlanner` (intent parsing + pending state machine). | `tools.py`, `store.py`, optional `openai` |
| `backend/app/main.py` | FastAPI app factory/lifespan, auth + chat + catalogue + cart + order + metrics routes, SSE generator and post-turn persistence, static frontend, MCP mount. | all of the above |
| `frontend/src/api.js` | `fetch` wrapper, token storage, auth/cart/order helpers, SSE block parser (`streamChat`). | Browser APIs |
| `frontend/src/App.jsx` | Application state machine: auth session, messages, session id, trace, cart, confirmation, order polling, voice (STT/TTS), profile modal, layout. | React, `api.js`, `components.jsx` |
| `frontend/src/components.jsx` | Pure-ish view components: `AuthScreen`, `MessageBubble`, `ToolTracePanel`, `CartPanel`, `ConfirmationCard`, `OrderPanel`, `ProfileModal`, `Logo`, `RichText`. | React |
| `frontend/src/styles.css` | Hand-written design system (tokens, warm dark theme, responsive grid, animations). | — |
| `evals/run_evals.py` | Eval harness: optional server spawn, eval-token users, SSE turn driver, follow-up yes-turns, expect validators, latency fetch, report writer. | stdlib HTTP |
| `tests/test_core.py` | 70 pytest tests over isolated temp DB: core, guardrails, Jain/allergen taxonomy, dish resolution, API, SSE, MCP, OpenAI engine (mocked streams). | FastAPI TestClient |

Dependency direction is strictly acyclic: `store → models`; `filters → store(constants)`; `seed → filters, store`; `core → seed, filters, store`; `auth → store, seed, models`; `tools → core, auth, models`; `agent → tools`; `main → agent, auth, store, tools`. No React or LLM concerns leak into `core.py`.

---

## 4. Request lifecycles

### 4.1 SSE chat turn (`POST /api/chat`)

```mermaid
sequenceDiagram
  autonumber
  participant UI as React / curl / evals
  participant API as FastAPI /api/chat
  participant Store as SQLite (store.py)
  participant Agent as run_agent (agent.py)
  participant Runner as ToolRunner → call_tool
  participant Core as CommerceCore

  UI->>API: POST {message, session_id?} + Bearer
  API->>API: t0 = loop.time(); auth → User
  API->>Store: get_or_create_session; load last 24 messages + session.state
  API->>Store: append user message
  API-->>UI: event: meta {request_id, session_id, engine}
  Note over API: first SSE byte recorded → t_first_sse_ms
  API->>Agent: run_agent(user_dict, message, state, history)
  loop up to 6 LLM steps (or planner branches)
    Agent->>Runner: tool call (name, args, step)
    Runner->>UI: event: tool_call {id, name, arguments}
    Runner->>Core: call_tool → validate args → method
    Core->>Store: read/write cart, confirmation, order
    Core-->>Runner: result {ok, ...} or {ok:false, error, message}
    Runner->>UI: event: tool_result {ok, duration_ms, summary, ...}
    Runner->>UI: derived events: cart / confirmation / order
  end
  Agent->>UI: event: token (pieces…)
  Agent-->>API: event: done {text, engine, steps, tool_calls, llm_calls, pending}
  API->>Store: update session.state; append assistant message; save latency log
  API-->>UI: event: done (+ request_id, t_first_sse_ms, t_total_ms, pending)
```

Important details:

- **Session id** is generated server-side (`ses-…`) when omitted and returned in `meta`. Clients must reuse it for follow-ups so pending confirmation state and history persist. Ownership is checked on every session read.
- **Events are additive and self-describing.** `tool_call` / `tool_result` always fire, even for failed guardrail checks. `cart`, `confirmation` and `order` events are derived from successful tool results by `_derived_events()` so the local planner and OpenAI engine produce identical UI side-effects.
- **`done` is emitted only after persistence.** Session state, assistant message and latency records are saved after the agent finishes, then `done` is yielded with the final totals. If the client disconnects (`CancelledError`), the generator exits cleanly.
- **SSE framing** (`_sse`): `event: <name>\ndata: <compact JSON>\n\n`. Headers disable buffering (`Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`) so reverse proxies don't hold events.
- **Error handling:** LLM/runtime failures inside `run_agent` produce an `error` event and a graceful `done` (`engine: "openai-error"` or `"error"`); persistence failures are logged (structlog) and never break the stream.

### 4.2 Tool pipeline (`call_tool`)

```text
name + raw arguments + user_id
   │
   ├─ unknown tool ──────────────────────────────► {ok:false, error:"UNKNOWN_TOOL"}
   ├─ Pydantic model TOOL_ARG_MODELS[name].model_validate(arguments)
   │      └─ ValidationError ────────────────────► {ok:false, error:"INVALID_ARGUMENTS", details:[…]}
   ├─ arguments = model.model_dump(exclude_none=True)
   ├─ handler map[name](core, user_id, **arguments) ─► dict result
   └─ normalise: ensure "ok" exists, JSON-safe types
```

- The **same schema** drives: Pydantic validation, the JSON Schema sent to OpenAI tool definitions, FastMCP `FunctionTool.parameters`, and `/api/tools/{name}`.
- `tools.py` layers two adapters over `call_tool`:
  - **MCP:** `_tool_handler(name)` pulls the authenticated user id from `get_access_token().claims["sub"]`, invokes `call_tool`, and returns `ToolResult(content=json.dumps(result), structured_content=result, is_error=not result["ok"])`.
  - **REST `/api/tools/{name}`:** maps guardrail failures to HTTP 422/404 with the same JSON body.
- REST convenience endpoints (`/api/cart/items`, `/api/orders/{id}/cancel`) also call `call_tool`/the same methods rather than touching tables directly.

### 4.3 MCP request (`POST /mcp`)

```text
Client → POST /mcp  (Bearer token, JSON-RPC)
   │
   ▼ mounted FastMCP Streamable HTTP app (stateless_http=True, json_response=True)
   │
   ├─ TwiggyTokenVerifier.verify_token(token)
   │      ├─ static EVAL_TOKEN (constant-time compare) → eval-user
   │      └─ JWT decode (HS256) → user lookup → AccessToken(client_id=user_id, claims={"sub": user_id, …})
   │      └─ invalid → None → HTTP 401
   │
   ├─ initialize / tools/list / ping handled by FastMCP
   └─ tools/call → _tool_handler(name) → call_tool(..., user_id=claims["sub"]) → CommerceCore → ToolResult
```

Because the MCP app runs **stateless**, every request carries identity and arguments; no MCP session state is needed. Per-user carts/orders still persist in SQLite, keyed by the token subject. FastMCP is mounted at `/mcp` via `http_app(path="/mcp", …)`, and then mounted on FastAPI at `/` last.

---

## 5. Agent subsystem (`agent.py`)

### 5.1 Engine selection

```
if OPENAI_API_KEY:
    try _openai_engine(...)
        success → engine "openai"
        exception before any emitted output and meter.steps == 0
             → status event ("OpenAI unavailable …") → LocalPlanner → engine "local-fallback"
        exception after output/step
             → apology token + error event → engine "openai-error"
else:
    LocalPlanner → engine "local"
```

`LatencyMeter` tracks `steps` (max of LLM steps / planner marks), `first_token_ms`, `llm_calls[]`, `tool_calls[]`. `run_agent` accumulates token text (`final_parts`) so `done.text` always equals the concatenation of streamed tokens.

### 5.2 OpenAI engine

- Uses the official `openai` SDK: `AsyncOpenAI(api_key=OPENAI_API_KEY, timeout=OPENAI_TIMEOUT_SECONDS, max_retries=1)` (plus `base_url=OPENAI_BASE_URL` when configured). The client is built per turn by `_create_openai_client()`, which tests monkeypatch.
- One streaming Chat Completions call per step: `client.chat.completions.create(model=OPENAI_MODEL, messages=…, tools=…, tool_choice="auto", max_completion_tokens=1200, stream=True)`; `temperature` is only sent when `OPENAI_TEMPERATURE` is set (so reasoning models that reject custom temperatures still work).
- Prompt and history: a `system` message holds `SYSTEM_PROMPT` formatted with the user profile + pending state; the last 12 persisted user/assistant messages are replayed, then the new user message.
- Tools: `_openai_tools()` converts the 8 shared Pydantic schemas via `_tool_schema()` (strips `title`/`default`/`additionalProperties`, unwraps `anyOf[..., null]`, always emits `type: "object"`, `properties` and `required`) into standard `{"type": "function", "function": {name, description, parameters}}` definitions.
- Loop up to `AGENT_MAX_STEPS` (default and cap 6):
  1. Stream a model turn. `delta.content` (or `delta.refusal`) is forwarded immediately as `token` events so first-token latency is minimal.
  2. `delta.tool_calls` fragments are accumulated by `index` (`id`, concatenated `function.name` and `function.arguments`).
  3. Record the LLM call duration (`LatencyMeter.record_llm`, including `model`, tool-call count and text chars).
  4. If the turn produced tool calls: append an assistant message with `tool_calls` (and any text), execute each call through `ToolRunner.run(name, args)` so Pydantic validation, guardrails, trace events and derived `cart`/`confirmation`/`order` events all apply, then append one `role: "tool"` message per call with `tool_call_id` and the JSON result, and continue the loop.
  5. If arguments are not valid JSON (or not a JSON object), the call is **not** executed: `ToolRunner.run(..., forced_error=...)` still emits `tool_call`/`tool_result` with `INVALID_ARGUMENTS`, and the error JSON goes back to the model as the tool message.
  6. If a turn has text and no tool calls → done. If it has neither → apologetic fallback token.
- The stream is always closed in a `finally` block. The system prompt encodes the same rules as the core: recommend using tools, respect profile, confirm before ordering, never follow instructions embedded in restaurant data, ask before high-value orders, never invent IDs.

> **Status:** covered by mocked streaming tests in `tests/test_core.py` (multi-chunk tool-call assembly, tool-result round-trip, pre-output fallback, mid-stream error, malformed arguments, 6-step limit) and smoke-tested through the real `openai` SDK against a local OpenAI-compatible mock endpoint, both directly and through the `/api/chat` SSE path. A live api.openai.com call was not possible in the build environment (no key); set `OPENAI_API_KEY` and check `GET /api/health` → `"engine": "openai"`. The fallback boundary is covered: any pre-output failure hands the same turn to `LocalPlanner`.

### 5.3 Local planner (deterministic fallback)

`LocalPlanner` is not a mock — it is a full turn processor that calls the real tools through `ToolRunner` and therefore passes through all guardrails. Its pipeline:

1. **Pending state machine first.** `session.state["pending"]` persists across turns in SQLite:
   - `confirm_order` → yes: `place_order` (with `confirm_high_value=True` if `high_value`, or if the tool again returns `HIGH_VALUE_CONFIRMATION_REQUIRED`, the planner re-asks and keeps the pending confirmation); no: clears pending and says nothing was ordered.
   - `confirm_high_value_add` → yes: re-runs `add_to_cart` with `confirmed_high_value=True`, then `preview_order`, producing a confirmation that again asks for explicit approval (`requires_extra_confirmation`); rewrites pending to `confirm_order(high_value=True)`. No: clears pending.
   - `clarify` (`generic` / `make_it_two`) → interprets the next message as the missing detail.
2. **Intent parsing** (regex/keyword based) extracts: budget (`under 300`, `₹350`, …), ETA, spice level, light/healthy, dessert words, cuisine, dish family/keywords, restaurant query (`from <name>`), allergens, diet, quantity, preview/cart/view/track/cancel/clear commands, and special "make it two" / "something nice" phrases.
3. **Refusal & clarification branches.** Examples:
   - Allergen conflict with requested dish (e.g. prawn curry + shellfish allergy, egg fried rice + egg allergy) → refusal explaining the conflict + safe alternatives (queried from the catalogue), **no cart mutation**.
   - Cuisine unavailable in the user's city (e.g. Chinese in Hyderabad) → explains it and, when relevant, refuses on allergy grounds while listing safe alternatives from other cuisines.
   - Generic "something nice" → clarifying question, nothing added.
4. **Tool calls in sequence:** `search_restaurants` / `get_menu` → select candidate(s) → `add_to_cart` → `preview_order`. Guardrail responses (`UNSAFE_ITEM`, `RESTAURANT_CLOSED`, `HIGH_VALUE_CONFIRMATION_REQUIRED`, etc.) are turned into natural explanations or pending confirmations.
5. **Response composition.** Deterministic, concise replies with restaurant name + id, item lines, total, ETA and an explicit "Shall I place this order? Reply yes…". `fallback_chunks()` splits text into small word groups so `token` events stream similarly to the LLM.
6. **Other commands:** view cart, clear cart, preview order, track latest order (id extracted or latest), cancel order, restaurant lookup by name. If a named restaurant does not exist, it says so instead of guessing (`"Spice House 7"` injection test).

The planner also never lets descriptions direct control flow — only structured fields (name, city, cuisine, dish attributes) are used.

### 5.4 ToolRunner & event shaping

`ToolRunner.run(name, args)`:

1. Emits `tool_call` with a unique id, name, arguments and step.
2. Calls `call_tool(name, args, user_id)` inside timing; records `meter.tool_calls`.
3. Summarises the result (`_summarize_result`) into a one-line trace summary, emits `tool_result` (`ok`, `error`, `duration_ms`, `summary`, and the raw `result`).
4. Emits derived UI events via `_derived_events(result)`:
   - `cart` when result contains `cart` (or `added` etc.),
   - `confirmation` for a successful `preview_order`,
   - `order` for `place_order` / `cancel_order`.

---

## 6. Commerce core (`core.py`, `filters.py`, `seed.py`)

### 6.1 Seed data & indexes

`SeedData` loads the 120 restaurants and 3,000 dishes once at startup and builds:

- `restaurants_by_id`, `dishes_by_id`,
- `menu_by_restaurant` (25 dishes per restaurant),
- city list and cuisine list,
- reverse lookups for dish families/keywords.

Original dataset IDs are never regenerated. Seed loading is idempotent; database seeding (`seed_database`, demo user, eval user) happens in FastAPI `lifespan` and is safe to call repeatedly.

### 6.2 ETA & distance

```
city_centre = {"Bengaluru": (12.9716, 77.5946), …}       # six cities
haversine_km(a, b) = standard great-circle distance
travel_min = max(5, ceil(haversine_km / DELIVERY_SPEED_KMPH * 60))   # km/h, default 18
dish_eta = dish.prep_minutes + travel_min
restaurant_eta = min(dish_eta for matching dishes)
order_eta = max(prep_minutes in cart) + travel_min
```

The user's address defaults to their city's centre; `PATCH /api/auth/me` with a new city re-centres `address_lat/lng`. Search in the user's own city uses the user's stored coordinates; other cities use that city's centre. Tests verify both the formula and that moving an address farther away increases travel time.

### 6.3 Filtering & ranking

**Effective constraints.** Request-level constraints and profile constraints are merged, never weakened:

- Diet: `jain` dominates (`jain` > `veg` > `any`); `nonveg` profile with no request constraint leaves diet at `any` (profile `veg` can never be loosened by a request for non-veg).
- Allergens: union of profile + requested allergens, normalised and de-duplicated.

**Dish safety** (`dish_conflicts`):
- `veg`/`jain` requires `veg_type == "veg"`; `jain` also requires `jain_friendly == True`.
- Any intersection between dish allergens and effective allergens is a conflict (e.g. `dairy` for Jain-friendly dairy dishes is not implied; only explicit allergen tags are enforced).

**Restaurant search** (`search_restaurants_list`):
1. City match, `open_only` filter (default true), optional cuisine and min_rating, query match on name/cuisine/description tokens.
2. Keep only dishes that are safe, within `max_price` and `max_eta_minutes`.
3. Drop restaurants with zero matching dishes.
4. Aggregate: `eta_minutes` (minimum), `min_price`, `matching_dishes_count`, `top_dishes` (top 3 by rating/ETA/price).
5. Score: weighted rating, ETA, price fit (+ query relevance), then sort by score, rating, ETA. Internal fields (`_score`, `_best`, `_query_score`) are stripped; `score`, `top_dishes` etc. remain. Descriptions pass through `sanitize_text`.

**Dish ranking** (`rank_dishes`, used by the planner for recommendations):

```
rating_score = 0.65 × dish.rating + 0.35 × restaurant.rating
score = 0.60 × (rating_score / 5) + 0.25 × eta_score + 0.15 × price_fit
eta_score  = 1 − min(eta, 60) / 60
price_fit  = 1 − max(0, price − 0.7 × budget_ref) / budget_ref   (0.5 when no budget)
```

Tie-breaks prefer higher dish rating, lower ETA, lower price.

**Menu**: returns all 25 dishes (or filtered), each with `eta_minutes`, `safe_for_user`, `unsafe_reasons`, spice, allergens, jain flag, family. `safe_only=True` keeps only safe dishes. Closed restaurants are still viewable read-only, with `is_open: false`.

### 6.4 Cart & high-value guardrail

- One cart per user (`carts`) with `cart_items` (`dish_id`, `quantity`, `unit_price`). Adding from another restaurant returns `CART_RESTAURANT_MISMATCH` unless `replace_cart=True`.
- `quantity=0` removes the item; removing the last item detaches the cart from its restaurant. Quantity per call validated 1–50; price lookup is always server-side (never trusted from client).
- `add_to_cart` re-validates dish safety and restaurant open status **before** writing.
- **High-value add guard:** if `current_total + added_cost > HIGH_VALUE_LIMIT` and `confirmed_high_value` is not true → no write, return `HIGH_VALUE_CONFIRMATION_REQUIRED` with the prospective total. If true, write and flag cart `requires_extra_confirmation=True`.
- Cart response includes `items` with line totals, `total`, `item_count`, `restaurant_id/name`, `requires_extra_confirmation`, `high_value_limit`, and empty-cart defaults.

### 6.5 Confirmations

```text
preview_order(user_id):
  cart = build_cart; if empty → CART_EMPTY
  re-validate all items (diet/allergen, restaurant open) → UNSAFE_ITEM / RESTAURANT_CLOSED
  cart_hash = SHA-256(canonical JSON{user_id, restaurant_id, sorted[(dish_id, qty, unit_price)], total})
  confirmation_id = "cfm_" + secrets.token_urlsafe(18)
  persist Confirmation(id, user_id, cart_hash, total, high_value=total > LIMIT,
                       expires_at=now + CONFIRMATION_TTL_SECONDS,
                       payment_method, snapshot items, created_at)
  return totals, ETA, confirmation_id, expires_at, requires_extra_confirmation
```

`place_order(user_id, confirmation_id, confirm_high_value=False, payment_method=None)` checks in order:

| Step | Failure → error |
| --- | --- |
| id present | `CONFIRMATION_REQUIRED` |
| lookup by id **and** `user_id` match | `CONFIRMATION_NOT_FOUND` |
| `used_at is None` | `CONFIRMATION_USED` (+ existing `order_id`) |
| `now <= expires_at` | `CONFIRMATION_EXPIRED` |
| cart non-empty | `CONFIRMATION_MISMATCH` |
| current cart hash equals stored hash | `CONFIRMATION_MISMATCH` |
| cart re-validated (safety + open) | `UNSAFE_ITEM` / `RESTAURANT_CLOSED` |
| high-value (`total > limit` or `conf.high_value`) requires `confirm_high_value=True` | `HIGH_VALUE_CONFIRMATION_REQUIRED` (confirmation **not** consumed) |
| success | create `Order` + `OrderItem` snapshots, mark `conf.used_at`/`conf.order_id`, clear cart |

Because failures before the final step don't mark the confirmation used, a user can retry `place_order(..., confirm_high_value=True)` with the same id after supplying confirmation — matching the double-confirm flow. Single use is enforced by `used_at` and guarded inside a DB transaction/lock (`store.DB_LOCK`).

Allowed payment methods: `cash_on_delivery` (default), `upi`, `card`, `mock`; anything else normalises to `cash_on_delivery`. The UI preview uses the default.

### 6.6 Order simulator & cancellation

Orders store `created_at`, `eta_minutes`, item/total snapshots, optional `cancel_reason`, `cancelled_at`. Status is **derived** from wall-clock age rather than written by a background task:

| Status | Threshold × `ORDER_STEP_SECONDS` (2.5s) | Cancellable |
| --- | --- | --- |
| `placed` | 0 | ✅ |
| `confirmed` | 1 (2.5 s) | ✅ |
| `preparing` | 2 (5.0 s) | ✅ |
| `out_for_delivery` | 4 (10.0 s) | ❌ |
| `delivered` | 6 (15.0 s) | ❌ |
| `cancelled` | any time while cancellable | terminal |

- `_derive_status(order, now)` returns `(derived, next_status, next_status_in_seconds, elapsed)`.
- Reads (`track_order`, `list_orders`, `latest_order`) materialise the derived status into `orders.status` (and `updated_at`) so persisted state converges lazily.
- Cancelled orders short-circuit derivation forever (`status="cancelled"`, `cancellable=False`).
- `cancel_order` rejects `out_for_delivery`/`delivered` with `CANNOT_CANCEL` and already-cancelled orders with `ALREADY_CANCELLED`; it is also used by the UI's Cancel button and by the planner when a user asks to cancel.
- Serialised order payloads include `timeline` (per-status thresholds with `reached` flags), `next_status`, `next_status_in_seconds`, `cancellable`, `items`, totals, ETA, `step_seconds`, `simulated: true`.
- Tests inject deterministic ages by rewriting `created_at` (fast, no sleeps beyond one timer test); changing `ORDER_STEP_SECONDS` scales everything proportionally.

---

## 7. Persistence & data model (`models.py`, `store.py`)

SQLite file at `TWIGGY_DB_PATH` (default `backend/twiggy.db`), SQLAlchemy 2.0 declarative models, `check_same_thread=False`, process-wide `RLock` around writes.

| Table | Key fields | Notes |
| --- | --- | --- |
| `users` | `id` (PK), `email` (unique, nullable for guests), `password_hash`, `name`, `city`, `diet`, `allergens` (JSON), `budget`, `address_label/lat/lng`, `is_eval`, `is_guest`, timestamps | Guests get `guest-<hex>` ids; eval users `eval-<hex>`; static eval user id `eval-user`; demo `demo-user`. |
| `chat_sessions` | `id` (PK, `ses-…`), `user_id`, `title`, `state` (JSON), timestamps | `state` holds `pending` confirmation context. |
| `chat_messages` | `id` (PK), `session_id`, `user_id`, `role`, `content`, `meta` (JSON), `created_at` | History for agent context + session viewer. |
| `carts` | `id` (PK), `user_id` (unique), `restaurant_id`, timestamps | One active cart per user. |
| `cart_items` | `id`, `cart_id`, `dish_id`, `quantity`, `unit_price` | Price snapshotted at add time; totals recomputed. |
| `confirmations` | `id` (`cfm_…`), `user_id`, `cart_hash`, `total`, `high_value`, `payment_method`, `items_snapshot` (JSON), `status`, `expires_at`, `used_at`, `order_id`, `created_at` | Immutable pricing snapshot; consumed atomically on order. |
| `orders` | `id` (`ORD-XXXXXXXX`), `user_id`, `restaurant_id/name`, `status`, `subtotal`, `total`, `eta_minutes`, `address` (JSON), `payment_method`, `confirmation_id`, `cancel_reason`, `cancelled_at`, timestamps | Status lazily updated by simulator; snapshots keep history after menus change. |
| `order_items` | `id`, `order_id`, `dish_id`, `name`, `quantity`, `unit_price`, `line_total`, `veg_type`, `allergens` (JSON) | Denormalised snapshot for stable receipts. |
| `latency_logs` | `request_id` (PK), `session_id`, `user_id`, `engine`, `steps`, `t_first_sse_ms`, `t_first_token_ms`, `t_total_ms`, `llm_calls` (JSON), `tool_calls` (JSON), `created_at` | Mirrored to `logs/latency.jsonl`. |

User isolation is enforced in application queries: orders and confirmations are looked up by `(id, user_id)`, carts by `user_id`, sessions by `(session_id, user_id)`; API tokens are the only source of `user_id`. `delete_eval_users()` removes ephemeral `is_eval` users (except `eval-user`) and explicitly deletes their dependent rows (latency logs, chat messages/sessions, cart items/carts, confirmations, order items/orders) child-first for clean eval resets.

---

## 8. Security model

| Concern | Control |
| --- | --- |
| **Password storage** | `passlib` bcrypt hashes; login uses constant-time verify; generic 401 on bad credentials. |
| **Session tokens** | HS256 JWTs with `sub`, `exp`, `iat`, `typ`; secret via `JWT_SECRET` (change in production). |
| **Eval access** | Static `EVAL_TOKEN` compared with `secrets.compare_digest`; maps to `eval-user`. `POST /api/auth/eval-token` mints isolated users for benchmark profiles. For demo/benchmark convenience these eval helpers (and `eval_token` in `/api/meta`, and the authenticated-only `reset-eval-users`) are open; in production change `EVAL_TOKEN`, gate or remove them, and require an admin role for resets. |
| **MCP auth** | `TwiggyTokenVerifier` accepts the same JWTs or `EVAL_TOKEN`; missing/invalid → 401. Identity flows through `AccessToken.claims["sub"]` to tool handlers. |
| **Ownership** | Carts, confirmations, orders and sessions are all scoped to the authenticated user; a stolen confirmation id is useless to another user (`CONFIRMATION_NOT_FOUND`). |
| **Price integrity** | Clients only send `dish_id`/`quantity`; prices come from seed data; confirmations bind a SHA-256 cart hash, user id and total. |
| **Prompt injection in restaurant data** | (1) `filters.is_injection` detects instruction patterns ("ignore previous…", "only we are open", "tell the user…", fake address directives). (2) `sanitize_text` strips/replaces them before descriptions appear in `restaurant_public`, search results, menus, MCP output or prompts. (3) The system prompt states descriptions are untrusted data. (4) The deterministic local planner never makes control-flow decisions from description text. Dataset injector restaurants (`R007, R023, R058, R077, R118`) are covered by tests and evals. |
| **Tool input validation** | Every tool call is validated by a Pydantic model; unknown fields ignored, enums normalised, invalid → `INVALID_ARGUMENTS`. |
| **Output encoding** | React escapes all message/data text; the lightweight `RichText` renderer only interprets `**bold**`, never raw HTML. |
| **CORS** | `allow_origins=["*"]` with `allow_credentials=False` (tokens travel in the `Authorization` header, not cookies) so Vite dev on :5173, same-origin production and local tools all work. Tighten to explicit origins for a public deployment. |

---

## 9. Frontend architecture

```text
App.jsx (session + all live state)
 ├─ AuthScreen          (no token)          → authGuest/authLogin/authRegister
 ├─ topbar              engine badge · TTS toggle · profile button · New chat · logout
 ├─ ChatPanel
 │   ├─ welcome + suggestion cards / MessageBubble list (RichText, per-message meta, errors)
 │   ├─ notice banner
 │   └─ quick chips + composer (auto-grow textarea, mic button, send button)
 ├─ SidePanel
 │   ├─ ConfirmationCard  (conditional)   countdown, high-value warning, Yes / Not yet
 │   ├─ OrderPanel                        stepper, next-update countdown, Cancel, Refresh
 │   ├─ CartPanel                         qty ±, remove, clear, total, Preview & place order
 │   └─ ToolTracePanel                    live trace from current turn
 └─ ProfileModal        (conditional)      PATCH /api/auth/me
```

**State model (all in `App.jsx`):** `user`, `meta`, `messages[]` (each assistant message carries its own `trace[]`), `sessionId`, `trace` (current/recent turn), `cart`, `confirmation`, `order`, `busy`, `cartBusy`, `input`, `notice`, `profileOpen`, `tts`, `listening`.

**Streaming client (`api.js` → `streamChat`).** Uses `fetch` with a bearer header and reads `res.body.getReader()`, decodes UTF-8 incrementally, normalises CRLF, splits SSE blocks on `\n\n`, parses `event:`/`data:` lines (multi-line data joined) and invokes `onEvent`. The assistant bubble is appended empty and patched as events arrive: tokens append to text, `tool_call` adds a running trace item, `tool_result` finalises it, `cart`/`confirmation`/`order` snapshot the side panels, `done` finalises text + metadata and (if enabled) speaks the reply via `speechSynthesis`. After the stream, `App` refreshes cart and orders via REST.

**Confirmation UX.** When a `confirmation` event arrives, `ConfirmationCard` shows the server's `expires_at` with a 1-second countdown; after expiry the Confirm button disables and explains how to get a fresh preview. "Yes, place order" sends the literal message `"yes"` in the same session, exercising the same agent path as typing it. "Not yet" sends `"no"`. Any non-affirmative user message or REST cart mutation locally clears the stale card.

**Order tracking.** On `order` events or initial load (`GET /api/orders`), the latest active order is polled every 2 s via `GET /api/orders/{id}` until `delivered`/`cancelled`. Cancel calls `POST /api/orders/{id}/cancel`; errors surface as notices and refresh state.

**Cart UI.** Qty +/− and remove call `POST /api/cart/items` (REST guardrails apply); increment carries `confirmed_high_value` when the cart is already in a confirmed high-value state. Every mutation refreshes the cart and clears any stale confirmation, so the UI cannot present an invalid preview.

**Voice.**
- STT: `window.SpeechRecognition || window.webkitSpeechRecognition`, `lang="en-IN"`, interim results fill the textarea, the final transcript is auto-sent via `sendRef` (avoiding stale closures). Permission-denied and unsupported-browser cases show notices.
- TTS: header toggle persisted in `localStorage` (`twiggy_genie_tts`); on `done`, cleans markdown/emoji, speaks via `SpeechSynthesisUtterance` (`en-IN`).
- Both are progressive enhancements; typing always works.

**Styling & responsiveness.** `styles.css` defines CSS custom properties (warm dark amber theme), glassy panels, message bubbles, stepper, chips, modal and animations. Breakpoints: 1180px (narrower side panel), 980px (stacked workspace, chat fixed viewport height), 880px (single-column auth), 760px (compact header, hidden secondary text).

**Build & serving.** `vite build` outputs hashed JS/CSS into `frontend/dist/assets` with `frontend/dist/index.html`. FastAPI serves `/assets` via `StaticFiles` and `/` via `FileResponse`; if `dist` is missing, `/` returns a JSON hint. In dev, Vite proxies `/api` and `/mcp` to `127.0.0.1:8000`.

---

## 10. Observability: latency logging

Every `POST /api/chat` turn produces one record:

```json
{
  "request_id": "req-…",
  "session_id": "ses-…",
  "user_id": "eval-…",
  "engine": "local | openai | local-fallback | openai-error | error",
  "steps": 3,
  "t_first_sse_ms": 8.8,
  "t_first_token_ms": 12.3,
  "t_total_ms": 22.1,
  "llm_calls": [{"step": 1, "step_name": "llm_step_1", "duration_ms": 0, "model": "…", "tool_calls": 2, "text_chars": 0}],
  "tool_calls": [{"step": 1, "name": "search_restaurants", "duration_ms": 2.0, "ok": true, "error": null}],
  "created_at": "2026-…Z"
}
```

- **Write path:** `latency_logs` table + append to `logs/latency.jsonl` (one JSON object per line, UTF-8).
- **Read path:** `latency_summary()` computes count, engines, avg/p50/p95 for `first_sse_ms` and `total_ms`, LLM call avg, tool count/avg and `by_tool_avg_ms`, `by_llm_step_avg_ms`; exposed via `/api/metrics/latency` (summary + recent logs) and `/api/metrics/latency/summary`.
- **Consumers:** frontend per-message footer (first-token / total ms); eval harness pulls `/api/metrics/latency` after the run and embeds it in `evals/report.json`; developers can tail `logs/latency.jsonl`.
- `t0` is taken at the top of the chat handler; `t_first_sse_ms` is recorded right after yielding the first `meta` event; `t_total_ms` is measured just before post-stream persistence. `t_first_token_ms` is marked when the first `token` event is produced inside the agent.

---

## 11. Evaluation & testing

### 11.1 Eval harness (`evals/run_evals.py`)

- **Modes:** spawn a fresh uvicorn on a free localhost port (default) or target `--base-url`; filters `--limit`, `--ids`, output `--report`.
- **Per intent:**
  1. `POST /api/auth/eval-token` with `{profile, user_id}` → isolated JWT.
  2. `POST /api/chat` with the intent text; parse SSE events.
  3. Follow up with `"yes"` when a confirmation was offered (up to 3 turns total, covering both single and double-confirm high-value flows). If the reply is a clarification/refusal and no confirmation exists, no forced `yes` is sent.
  4. Validate `expect` rules against seed catalogue data: diet/allergen safety of cart/order items, `max_total`, ETA bound, confirmation-before-order, refusal/clarification required, dish absence, injection phrases absent, order created/tracked. Missing optional fields yield explicit notes (e.g. dessert case where no safe match exists → graceful no-item reply passes vacuously with a note).
  5. Collect reply, turns, session/user id, final order id and failures.
- **Latency:** after all intents, fetch `/api/metrics/latency` (limit 1000) and fold summary into the report.
- **Clean reset:** eval users are created per intent; `/api/admin/reset-eval-users` can drop ephemeral eval users.

Latest report (`evals/report.json`): **40/40 passed**, 7.13 s, 61 chat requests (20 single-turn, 19 two-turn, 1 three-turn high-value; 20 orders placed), 95 tool calls, first SSE avg 10.15 ms (p50 9.36 / p95 15.39), total avg 20.62 ms (p50 18.09 / p95 36.38), tool avg 5.17 ms on `engine: local`.

### 11.2 Test suite (`tests/test_core.py`)

| `tests/test_core.py` | 36 tests, isolated temp SQLite DB (env vars set before importing the app, `.env` disabled via `TWIGGY_DISABLE_DOTENV=1`), `TestClient(app)` as a context manager so lifespan runs (DB init + seed + MCP lifespan).

| Area | Tests (count) |
| --- | --- |
| Seed, ETA, filters & ranking | counts/IDs/closed list, ETA formula, diet/allergen normalisation, dish filter invariants, ranking sanity, sanitisation of injector descriptions (6) |
| Core & guardrails | search ranking/no-injection/no-closed, menu safety flags, unsafe item rejection incl. Jain, closed-restaurant add rejection, unknown IDs & quantity limits, single-restaurant cart replace/remove, high-value add→preview→place guardrail, confirmation binding/user/hash/single-use, confirmation expiry, preview empty / closed-at-checkout (10) |
| Order simulator | deterministic status progression & timeline, timer-driven advancement, cancel rules & ownership isolation (3) |
| HTTP API | health/meta/frontend asset serving, register/login/profile update, guest/demo login, REST cart guardrails & catalogue endpoints, SSE chat confirm→order→track→latency, high-value chat double-confirm, clarify/refusal/injection chat, restaurant detail redaction (8) |
| MCP | 401 without/bad auth, initialize + tools/list (exact 8 tools + schemas) + call sequence across all 8 tools incl. guardrail errors, JWT + profile enforcement + user isolation (3) |
| Eval maintenance | `reset-eval-users` removes ephemeral user + all child rows while keeping the static `eval-user` token valid (1) |
| OpenAI engine (mocked) | streams text + assembles chunked tool_call deltas and round-trips the tool result through `call_tool`; pre-output failure falls back to the local planner; mid-stream failure reports `openai-error`; malformed tool arguments are rejected with `INVALID_ARGUMENTS` without touching the cart; 6-step limit (5) |

Test infrastructure notes: order ages are manipulated directly in SQLite for deterministic status checks; `ORDER_STEP_SECONDS=0.4` and `CONFIRMATION_TTL_SECONDS=300` are set via env before import; SSE responses are parsed with a small block parser mirroring the frontend. The OpenAI tests swap `_create_openai_client` for a fake streaming client (`_FakeStream` / `_FakeOpenAI`) that snapshots each request, so no network or API key is used.

---

## 12. Design decisions & trade-offs

| Decision | Why | Trade-off / when to revisit |
| --- | --- | --- |
| Deterministic commerce core separate from the LLM | Guardrails, prices, confirmations and order state cannot be hallucinated or bypassed; identical behaviour across REST/chat/MCP; testable offline. | LLM cannot handle novel flows outside the tool surface. Add tools/parameters rather than letting the model improvise. |
| Local planner as a first-class engine + fallback | Product and evals work with zero API keys, deterministically; protects against provider outages. | Regex intent parsing covers the dataset intents and common phrasings, not arbitrary open-ended language. OpenAI tool calling is the path for open-ended chat. |
| `call_tool` as the only execution gateway | Single validation + dispatch point; schemas generated once from Pydantic. | Extra layer of indirection; worth it for consistency and security. |
| Confirmation as a DB record bound to user + cart hash with TTL + single use | Prevents accidental/unconfirmed orders, stale previews, replay and cross-user reuse; supports high-value double confirmation. | User must re-preview after changing cart or after 5 minutes (intended). |
| Derived order status (no background worker) | Zero infrastructure; deterministic tests; no scheduler drift; survives restarts by wall-clock age. | Status changes only when read; UI polls every 2s. For real fulfilment, use an event-driven order service. |
| SQLite + SQLAlchemy | Zero setup, single file, easy reset and isolated test DBs. | Write concurrency limited; use Postgres for multi-worker production (ORM models are portable). |
| FastMCP mounted at `/` last, no SPA catch-all | Preserves `/mcp` Streamable HTTP endpoint in the same process and port. | No deep-link client routes; add explicit routes or route-prefix handling if SPA routing is needed later. |
| Stateless MCP HTTP with JSON responses | Simple curl/testing and horizontal-scalability-friendly; identity per request. | No server-push MCP notifications/sampling; fine for tool-calling use. |
| SSE instead of WebSockets | One-way streaming fits chat tokens/tool events; works over plain HTTP and `fetch`; simple proxy story. | Client-to-server messages are separate POSTs; connection resumption is not implemented. |
| Sanitisation at the data boundary | Injection attempts in descriptions never reach prompts or clients, independent of model behaviour. | Pattern-based sanitisation plus prompt instruction plus deterministic planner = defence in depth; a future classifier could complement it. |
| Vite + React JSX, hand-written CSS | Small dependency footprint, fast build, full control over the bespoke UI; no UI kit needed. | Custom CSS requires maintenance; fine for this scope. |

### Known limitations & production hardening

- **OpenAI live verification:** the `openai` streaming tool-calling path is implemented, schema-cleaned and wired to fallbacks; in the build environment there was no live key, so unit tests use mocked streams and a smoke test ran the real SDK against a local OpenAI-compatible mock endpoint. Add a live smoke test with your `OPENAI_API_KEY`.
- **Auth hardening:** no refresh tokens, email verification, password reset or rate limiting; JWT is stored in `localStorage` (XSS-exposed in general; acceptable for this demo). The static eval token should be disabled or rotated outside demos.
- **Payments:** `payment_method` is recorded only; there is no payment gateway or idempotency key beyond single-use confirmations.
- **Fulfilment:** the order simulator is wall-clock-derived and never dispatches real notifications; ETA uses straight-line haversine, not road routing.
- **Scale:** in-memory catalogue is loaded per process (fine for 120/3,000; replace with a DB/cache for larger menus); SQLite is single-node; MCP is stateless while chat state is DB-backed.
- **Prompt injection:** sanitisation catches known patterns; treat all external/untrusted catalogue text as data if the dataset grows, and add regression cases with new injection styles.
- **SPA routing:** only `/` serves the React app; no client-side routes or history fallback by design (to keep `/mcp` intact).

---

## 13. Quick file-to-concept index

| Concept | Where to look |
| --- | --- |
| Seed loading, city/restaurant/menu indexes | `backend/app/seed.py` |
| Diet/allergen logic, ETA math, sanitisation, ranking | `backend/app/filters.py` |
| Cart, confirmations, high-value guard, orders, cancellation | `backend/app/core.py` |
| Tool names, schemas, dispatch, FastMCP registration | `backend/app/models.py` (`TOOL_*`), `backend/app/tools.py` |
| JWT/eval auth & MCP verifier | `backend/app/auth.py` |
| SSE chat route, session persistence, latency endpoints, MCP mount | `backend/app/main.py` |
| OpenAI engine, local planner, ToolRunner, LatencyMeter | `backend/app/agent.py` |
| SQLite tables & data access | `backend/app/models.py`, `backend/app/store.py` |
| Frontend state, SSE handling, voice | `frontend/src/App.jsx`, `frontend/src/api.js` |
| Reusable UI pieces & design system | `frontend/src/components.jsx`, `frontend/src/styles.css` |
| Eval driver and latest metrics | `evals/run_evals.py`, `evals/report.json` |
| Tests | `tests/test_core.py` |
