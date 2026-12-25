# Twiggy Genie

**Live:** https://twiggy-genie-production-b66d2a3a.up.railway.app  
**Repo:** https://github.com/ANURAGYADAV008/twiggy-genie  
**MCP:** `https://twiggy-genie-production-b66d2a3a.up.railway.app/mcp` (Streamable HTTP + Bearer token)

**A careful, diet-aware AI food-ordering agent for six Indian cities — chat, live tool trace, cart, voice, guardrails, MCP, and evals in one repo.**

Twiggy Genie turns a natural-language craving ("spicy under ₹300, arriving in 30 minutes, no peanuts") into a safe, confirmed order. Every search, menu lookup, cart change and checkout goes through the same deterministic commerce core and guardrails — whether it was triggered from the React UI, the SSE agent loop, the REST API, or an external MCP client.

> New here? Jump to [Quick start](#quick-start), or read [ARCHITECTURE.md](./ARCHITECTURE.md) for the design deep-dive.

---

## What's inside

| Piece | What it does |
| --- | --- |
| **React web app** (`frontend/`) | Editorial landing page, auth, streaming chat with in-flow restaurant cards built from tool results, compact tool-trace chip, Cart / Trace / Order rail, single-use confirmation card with expiry countdown, live order tracker, profile editor, voice input & spoken replies. Built with Vite and served by FastAPI at `/`. |
| **FastAPI backend** (`backend/app/`) | REST API, SSE chat (`POST /api/chat`), JWT + guest + eval-token auth, SQLite persistence, latency metrics, static frontend. |
| **Agent loop** (`agent.py`) | OpenAI tool-calling loop (max 6 steps) when `OPENAI_API_KEY` is set, with a deterministic **local planner** fallback so the app works with **no API key at all**. |
| **FastMCP server** (`tools.py`) | Streamable HTTP MCP endpoint at `POST /mcp` exposing the same **8 tools** with Bearer auth (JWT or eval token). |
| **Commerce core** (`core.py`, `filters.py`) | Pure-Python filtering, ETA, ranking, guardrails, cart, single-use confirmations, simulated order lifecycle. No LLM calls inside. |
| **Seed data** (`backend/data/`) | 120 restaurants, 3,000 dishes, 40 eval intents, original dataset IDs (`R001…R120`, `D0001…D3000`) preserved. |
| **Evals & tests** | `evals/run_evals.py` exercises 40/40 intents end-to-end over real SSE; `tests/test_core.py` covers filters, guardrails, confirmations, order simulator, auth, API and raw MCP. |

---

## Architecture at a glance

```mermaid
flowchart LR
  UI["React web app<br/>chat · trace · cart · voice"] -->|"REST + SSE /api/*"| API["FastAPI<br/>(one process)"]
  MCPClient["MCP clients<br/>Inspector · Cursor · Claude"] -->|"Streamable HTTP<br/>POST /mcp + Bearer"| API

  API --> AUTH["Auth<br/>JWT · guest · eval token"]
  API --> AGENT["Agent loop<br/>OpenAI tool calling / local planner<br/>max 6 steps"]
  API --> MCP["FastMCP server<br/>8 tools"]
  API --> CORE["Commerce core<br/>pure Python"]
  API --> DB[("SQLite<br/>users · carts · orders · chats")]
  API --> LOGS["Latency logger<br/>SQLite + logs/latency.jsonl"]

  AGENT --> TOOLS["call_tool()<br/>Pydantic validation"]
  MCP --> TOOLS
  API --> TOOLS
  TOOLS --> CORE
  CORE --> SEED["In-memory seed indexes<br/>120 restaurants · 3,000 dishes"]
  CORE --> DB
  LOGS --> EVALS["evals/run_evals.py<br/>reads /api/metrics/latency"]
```

- **One process, one source of truth.** The agent, REST endpoints and MCP tools all call `call_tool()` → `CommerceCore`, so guardrails cannot be bypassed by switching surfaces.
- **MCP is mounted last at `/`** (`app.mount("/", mcp_app)`) *after* explicit `/api/*`, `/assets`, `/` and `/favicon.ico` routes. There is deliberately **no catch-all SPA route** — a catch-all would swallow `POST /mcp`.
- **Latency is measured at every layer:** `t0` request, `t1` first SSE byte, per tool call and per LLM call.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full request lifecycle, data model and design trade-offs.

---

## Repository layout

```text
twiggy-genie/
├── .env.example           # copy to .env and set OPENAI_API_KEY to enable the OpenAI engine
├── .gitignore
├── backend/
│   ├── app/
│   │   ├── main.py        # FastAPI app, REST + SSE chat, static frontend, MCP mount
│   │   ├── core.py        # CommerceCore: search, cart, guardrails, confirmations, orders
│   │   ├── tools.py       # call_tool() + FastMCP server + 8 tool definitions + auth verifier
│   │   ├── agent.py       # OpenAI engine, local planner, ToolRunner, LatencyMeter
│   │   ├── filters.py     # diet/allergen/budget/ETA filters, ranking, sanitization, ETA math
│   │   ├── seed.py        # dataset loading, demo/eval user seeding
│   │   ├── auth.py        # JWT, bcrypt, guest/eval users, MCP TokenVerifier
│   │   ├── models.py      # SQLAlchemy ORM tables + Pydantic request/tool schemas
│   │   └── store.py       # settings, DB engine, persistence helpers, latency log
│   ├── data/              # restaurants/dishes (JSON + CSV), intents.json, dataset README
│   ├── requirements.txt
│   └── twiggy.db          # created automatically on first startup
├── frontend/
│   ├── src/               # React 18: App.jsx, components.jsx, api.js, styles.css, main.jsx
│   ├── dist/              # Vite production build, served by FastAPI at /
│   ├── index.html
│   ├── package.json
│   └── vite.config.js     # dev proxy /api and /mcp → 127.0.0.1:8000
├── evals/
│   ├── run_evals.py       # 40-intent end-to-end eval harness
│   └── report.json        # latest run: 40/40 passed + latency summary
├── tests/
│   └── test_core.py       # 70 tests: core, guardrails, auth, API, SSE, MCP, OpenAI engine (mocked), dish resolution, Jain/allergen taxonomy, grounding
├── logs/latency.jsonl     # append-only latency records (created at runtime)
├── README.md
└── ARCHITECTURE.md
```

---

## Quick start

**Prerequisites:** Python 3.11+ (tested on 3.14), Node 20+ (tested on 24), npm. No database server or API key is required.

### 1. Backend

From the repository root (`twiggy-genie/`):

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1          # Windows PowerShell
# source .venv/bin/activate           # macOS / Linux

pip install -r backend\requirements.txt

cd backend
..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000**. On first startup the app automatically seeds `backend/twiggy.db` with the demo user, the eval user and catalogues loaded from `backend/data/`.

- Interactive API docs: http://127.0.0.1:8000/docs
- Health check: http://127.0.0.1:8000/api/health

> **No key? That's fine.** Without `OPENAI_API_KEY` the app runs on the built-in deterministic local planner. The frontend shows the active engine (`Local planner` / `OpenAI tool-calling`) in the header.

### 2. Frontend

A production build already exists in `frontend/dist/` and is served by FastAPI at `/`. To rebuild after changing UI code:

```powershell
cd frontend
npm install
npm run build        # writes frontend/dist
```

For live-reload development, run Vite on port 5173 (it proxies `/api` and `/mcp` to `127.0.0.1:8000`):

```powershell
cd frontend
npm run dev          # http://localhost:5173
```

### 3. Optional: enable OpenAI

The app works without a key on the local planner. To use OpenAI tool calling, set your key **before** starting uvicorn — or copy `.env.example` to `.env` at the repo root and put the key there (`.env` is loaded automatically at startup and never overrides variables already set in your shell):

```powershell
$env:OPENAI_API_KEY = "sk-..."          # or OPENAI_API_KEY=sk-... in twiggy-genie/.env
$env:OPENAI_MODEL   = "gpt-4o-mini"     # optional; the default
```

How engine selection works:

1. Key present → official `openai` SDK async streaming Chat Completions tool-calling loop (max 6 model calls; tool calls are executed by Twiggy's own `ToolRunner` so every guardrail still applies).
2. OpenAI fails **before any tool call or text** (bad key, quota, network, model error) → a `status` event is emitted and the turn is transparently handled by the local planner (`engine: "local-fallback"`).
3. OpenAI fails **after** producing output → error note + `error` event (`engine: "openai-error"`).
4. No key → `LocalPlanner` (`engine: "local"`).

Check `GET /api/health`: `"engine": "openai"` and `"openai_model": "gpt-4o-mini"` once the key is loaded (no network call happens at startup).

> This build was developed in an environment with no OpenAI key, so the end-to-end evals ran on the local planner and the suite's OpenAI tests drive the engine with mocked streams (tool-call loop, fallback, mid-stream failure, malformed arguments, step limit). The engine was also smoke-tested through the real `openai` SDK against a local OpenAI-compatible mock endpoint, including the full `/api/chat` SSE path with `engine: "openai"`. A live call to api.openai.com only needs your key.

---

## Configuration

All configuration is via environment variables (read at import time in `backend/app/store.py`); a `.env` file at the repo root or in `backend/` is loaded first for any variable not already set:

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | *(unset)* | Enables the OpenAI tool-calling engine. Without it the app uses the local planner. |
| `OPENAI_MODEL` | `gpt-4o-mini` | Chat model with tool-calling support (e.g. `gpt-4o-mini`, `gpt-4.1-mini`). |
| `OPENAI_BASE_URL` | *(unset)* | Optional base URL for OpenAI-compatible gateways (e.g. Azure/OpenRouter/proxy). |
| `OPENAI_TEMPERATURE` | *(unset)* | Optional sampling temperature sent to the model (omitted by default so reasoning models that only accept their default temperature work too). |
| `OPENAI_TIMEOUT_SECONDS` | `60` | Per-request timeout for the OpenAI client (single retry on network errors). |
| `JWT_SECRET` | `twiggy-genie-dev-secret-change-me` | HS256 signing secret. **Change in production.** |
| `JWT_EXPIRE_MINUTES` | `10080` (7 days) | Access token lifetime. |
| `EVAL_TOKEN` | *(unset)* | Optional static bearer token set via environment variable (no usable default in deployed environments); accepted by REST and `/mcp`. |
| `TWIGGY_DB_PATH` | `backend/twiggy.db` | SQLite file path (relative paths resolve from repo root). |
| `HIGH_VALUE_LIMIT` | `2000` | ₹ threshold above which extra confirmation is required. |
| `CONFIRMATION_TTL_SECONDS` | `300` | Confirmation ID lifetime (5 minutes). |
| `ORDER_STEP_SECONDS` | `2.5` | Base step of the order-status simulator (full delivery ≈ 15s). |
| `AGENT_MAX_STEPS` | `6` | Max agent loop steps/LLM calls, clamped to 1–6. |
| `DELIVERY_SPEED_KMPH` | `18` | Speed used to estimate travel minutes from haversine distance. |
| `TWIGGY_DISABLE_DOTENV` | *(unset)* | Set to `1` to ignore `.env` files (used by the test-suite). |

Set variables in the same shell before launching uvicorn, or put them in `twiggy-genie/.env` (one `KEY=VALUE` per line; real environment variables win over `.env`).

---

## Accounts & authentication

| How | Endpoint | Result |
| --- | --- | --- |
| Demo login | `POST /api/auth/login` with `demo@twiggy.dev` / `demo1234` | Pre-seeded `demo-user` profile (Bengaluru, veg, peanut-free). |
| Guest | `POST /api/auth/guest` (optional `{name, profile}`) | Instant account + JWT. |
| Register / login | `POST /api/auth/register`, `POST /api/auth/login` | Email + bcrypt password + JWT. |
| Eval token | `POST /api/eval/token` (`{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}`) | Isolated eval user + `{"token":"..."}` bearer token for REST & `/mcp`. |
| Internal eval token | `POST /api/auth/eval-token` (internal) | Legacy nested-profile eval route (`{access_token, user}`). |
| Static eval token | `Authorization: Bearer <EVAL_TOKEN>` (when `EVAL_TOKEN` env var is set) | Acts as `eval-user` for local/CI runs. |

- Tokens are HS256 JWTs (`Authorization: Bearer <token>`). The UI stores the token in `localStorage` under `twiggy_genie_token`.
- `GET /api/auth/me` returns the profile; `PATCH /api/auth/me` updates `name`, `city`, `diet`, `allergens`, `budget`, `address_label` (changing city clears the cart/confirmations and re-centres the address).
- Diet values are normalised to `any`, `veg`, `eggetarian` (`veg` + `egg`, no meat), `jain`, `nonveg`; allergens to `peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`.
- **Note:** `POST /api/eval/token` is unauthenticated for grader/eval use, and `/api/admin/reset-eval-users` requires a valid login. Before exposing Twiggy Genie publicly, set a strong `JWT_SECRET` and `EVAL_TOKEN` (if used).

---

## REST & SSE API

All `/api/*` endpoints except `/api/health`, `/health`, `/api/meta`, `/api/eval/token` and `/api/auth/{register,login,guest,eval-token}` require a bearer token.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` (alias `/health`) | Service status, catalogue counts, active engine, tool names, MCP endpoint. |
| `GET` | `/api/meta` | Public config for the UI: cities, cuisines, diet/allergen options, high-value limit, engine, catalogue counts, tool names, MCP endpoint. |
| `POST` | `/api/eval/token` | Grader/eval route: flat profile `{diet, allergens, city, budget}` → `{"token": "..."}`. |
| `POST` | `/api/auth/register` | Create account → `{access_token, user}`. |
| `POST` | `/api/auth/login` | Email/password login → `{access_token, user}`. |
| `POST` | `/api/auth/guest` | Guest session. |
| `POST` | `/api/auth/eval-token` | Internal eval route (`{profile, user_id}` → `{access_token, user}`). |
| `GET` / `PATCH` | `/api/auth/me` | Read / update the current profile. |
| `POST` | `/api/chat` | **SSE chat turn.** Body `{message, session_id?}`. Streams `token`, `tool_call`, `tool_result`, `cart`, `confirmation`, `order`, `status`, `error`, `meta`, `done`. |
| `GET` | `/api/sessions` | List the user's chat sessions. |
| `GET` | `/api/sessions/{id}/messages` | Persisted messages for a session (ownership enforced). |
| `GET` | `/api/restaurants?city=` | Restaurants in a city (all 20, sanitized descriptions, `is_open` flag; closed ones are never orderable). |
| `GET` | `/api/restaurants/{id}?safe_only=&max_price=` | Restaurant detail + menu, flagged `safe_for_user`. |
| `GET` / `DELETE` | `/api/cart` | View / clear cart. |
| `POST` | `/api/cart/items` | Add/update/remove a cart item through the same guardrails (`dish_id`, `quantity`, `confirmed_high_value`, `replace_cart`). |
| `GET` | `/api/orders` / `/api/orders/latest` | Order history / most recent order. |
| `GET` | `/api/orders/{order_id}` | Track an order (live simulated status + timeline). |
| `POST` | `/api/orders/{order_id}/cancel` | Cancel while still cancellable. |
| `POST` | `/api/tools/{tool_name}` | Invoke any of the 8 agent tools directly with JSON arguments. |
| `GET` | `/api/metrics/latency?limit=` | Latency summary + recent per-request logs. |
| `GET` | `/api/metrics/latency/summary` | Aggregate latency summary only. |
| `POST` | `/api/admin/reset-eval-users` | Delete ephemeral eval users created by `eval-token` (plus their sessions, carts, confirmations, orders and latency rows); the shared `eval-user` is kept. |

### `POST /api/eval/token` (live) & `POST /api/chat` SSE contract

Mint an isolated bearer token with a flat profile against the live deployment (replace with `http://127.0.0.1:8000` for local dev):

```bash
TOKEN=$(curl -s -X POST https://twiggy-genie-production-b66d2a3a.up.railway.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | python -c "import sys,json; print(json.load(sys.stdin)['token'])")

curl -N -X POST https://twiggy-genie-production-b66d2a3a.up.railway.app/api/chat \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: text/event-stream" \
  -d '{"message":"order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian"}'
```

Events arrive as `event: <name>` + `data: <json>` blocks:

| Event | Payload highlights |
| --- | --- |
| `meta` | `request_id`, `session_id`, `user_id`, `engine` — always first. |
| `status` | `message` (e.g. fallback notice). |
| `tool_call` | `id`, `name`, `arguments`, `step`. |
| `tool_result` | `id`, `name`, `ok`, `duration_ms`, `summary`, result or `error`. |
| `cart` | Full cart snapshot after a mutating step. |
| `confirmation` | Preview result: `confirmation_id`, items, `total`, `eta_minutes`, `expires_at`, `requires_extra_confirmation`. |
| `order` | Placed/cancelled order snapshot. |
| `token` | `{text}` piece of the assistant reply. |
| `error` | `{message, ...}`. |
| `done` | Always last: `{text, engine, steps, tool_calls, llm_calls, t_first_token_ms, pending, request_id, session_id, t_first_sse_ms, t_total_ms}`. |

Send a follow-up `"yes"` (or click the confirmation card) with the **same `session_id`** to place the previewed order. For carts above **₹2,000** the agent asks twice: first to confirm adding the expensive items to the cart, then again to confirm placing the order. Pass `session_id` from `meta` on every follow-up to continue the conversation and its pending state.

---

## MCP server

- **Endpoint:** `POST https://twiggy-genie-production-b66d2a3a.up.railway.app/mcp` (or `POST <your-domain>/mcp`; local dev: `http://127.0.0.1:8000/mcp`). Streamable HTTP, stateless JSON responses.
- **Auth:** `Authorization: Bearer <your-token>` (from `POST /api/eval/token` or a JWT/configured `EVAL_TOKEN`). Missing/invalid token → `401`.
- **Identity:** each MCP call is scoped to the user in the token; carts, confirmations and orders are per-user and profile guardrails apply exactly as in chat.

| Tool | Required | Optional | Purpose |
| --- | --- | --- | --- |
| `search_restaurants` | — | `city`, `query`, `cuisine`, `diet`, `allergens`, `max_eta_minutes`, `max_price`, `min_rating`, `open_only`, `limit` | Ranked open restaurants that have at least one matching dish. |
| `get_menu` | `restaurant_id` | `query`, `category`, `diet`, `allergens`, `max_price`, `veg_only`, `jain_only`, `safe_only`, `limit` | Menu with per-dish `safe_for_user` / `unsafe_reasons` and ETA. |
| `add_to_cart` | `dish_id` | `quantity` (0 removes), `restaurant_id`, `confirmed_high_value`, `replace_cart` | Guarded cart mutation. |
| `view_cart` | — | — | Cart snapshot + flags. |
| `preview_order` | — | `payment_method` | Totals + single-use `confirmation_id` (5-min expiry). |
| `place_order` | `confirmation_id` | `confirm_high_value`, `payment_method` | Consumes the confirmation and creates a simulated order. |
| `track_order` | `order_id` | — | Live status, next-update countdown, cancellation eligibility. |
| `cancel_order` | `order_id` | `reason` | Cancels while `PLACED`/`ACCEPTED`/`PREPARING`. |

Tool handlers return FastMCP `ToolResult` with JSON text content, structured content (`ok`, data or `error` code), and `isError=True` for guardrail/validation failures.

### Raw JSON-RPC example

```bash
# 1) initialize
curl -s -X POST https://twiggy-genie-production-b66d2a3a.up.railway.app/mcp \
  -H "Authorization: Bearer <your-token>" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

# 2) list tools
curl -s -X POST https://twiggy-genie-production-b66d2a3a.up.railway.app/mcp \
  -H "Authorization: Bearer <your-token>" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# 3) call a tool
curl -s -X POST https://twiggy-genie-production-b66d2a3a.up.railway.app/mcp \
  -H "Authorization: Bearer <your-token>" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_restaurants","arguments":{"city":"Pune","max_price":350,"limit":2}}}'
```

> Without the `Authorization` header the same request returns **401**.

### Connecting an MCP client

**Claude Code:**

```bash
claude mcp add --transport http twiggy-genie \
  https://twiggy-genie-production-b66d2a3a.up.railway.app/mcp \
  --header "Authorization: Bearer <your-token>"
```

**Codex CLI (`~/.codex/config.toml`):**

```toml
[mcp_servers.twiggy_genie]
url = "https://twiggy-genie-production-b66d2a3a.up.railway.app/mcp"
http_headers = { Authorization = "Bearer <your-token>" }
```

**Cursor / generic Streamable HTTP (`mcp.json`):**

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "type": "http",
      "url": "https://twiggy-genie-production-b66d2a3a.up.railway.app/mcp",
      "headers": { "Authorization": "Bearer <your-token>" }
    }
  }
}
```

**Stdio bridge (`mcp-remote`):**

```bash
npx mcp-remote https://twiggy-genie-production-b66d2a3a.up.railway.app/mcp \
  --header "Authorization: Bearer <your-token>"
```

Mint a per-user bearer token via `POST https://twiggy-genie-production-b66d2a3a.up.railway.app/api/eval/token` with `{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}` and pass the returned `token` as `Authorization: Bearer <your-token>` (replace the host with `<your-domain>` or `http://127.0.0.1:8000` for self-hosted/local runs).

---

## Guardrails & commerce rules

**ETA model.** City centres define the default user address. For each restaurant:
`travel_min = max(5, ceil(haversine_km(restaurant, address) / DELIVERY_SPEED_KMPH × 60))`, and
`dish ETA = prep_minutes + travel_min`. Search accepts `max_eta_minutes` and only keeps dishes/restaurants that fit.

**Search & menu filtering.**
- Effective constraints combine the caller's requested `diet`/`allergens` with the saved profile: a vegetarian profile cannot be loosened to non-veg; any `jain` constraint makes the whole search Jain.
- `veg_type` must be `veg` for `veg`; `jain` additionally requires `jain_friendly`.
- A dish is rejected if any of its allergens intersects the effective allergen list.
- Closed restaurants (`is_open: false`) are excluded from search candidates and can never be ordered from.
- Rankings blend item/restaurant rating, ETA and price fit; menus flag every dish with `safe_for_user` and `unsafe_reasons`.

**Guardrails enforced in `CommerceCore` (REST, chat, MCP alike):**

| Guardrail | Behaviour / error code |
| --- | --- |
| Unsafe item | `add_to_cart` returns `UNSAFE_ITEM` with reasons; nothing changes. Checked against profile + call-time diet/allergens. `preview_order` and `place_order` re-validate the cart. |
| Closed restaurant | Never in search; `add_to_cart` → `RESTAURANT_CLOSED`; checkout re-checks and rejects if a restaurant closed after preview. |
| Single-restaurant cart | Adding from another restaurant → `CART_RESTAURANT_MISMATCH` unless `replace_cart=true`. |
| High value (> `HIGH_VALUE_LIMIT`, default ₹2,000) | `add_to_cart` → `HIGH_VALUE_CONFIRMATION_REQUIRED` unless `confirmed_high_value=true`. The cart is then flagged; `preview_order` sets `requires_extra_confirmation`; `place_order` rejects without `confirm_high_value=true` (and does not consume the confirmation). The agent asks twice. |
| Confirmation integrity | `preview_order` mints `cfm_…` bound to the user and a SHA-256 hash of cart contents. Wrong user → `CONFIRMATION_NOT_FOUND`; changed cart → `CONFIRMATION_MISMATCH`; expired (default 300s) → `CONFIRMATION_EXPIRED`; reused → `CONFIRMATION_USED`. A successful order clears the cart. |
| Input validation | Tool arguments are Pydantic-validated; invalid shapes → `INVALID_ARGUMENTS`. Quantities are limited to 1–50 per call. |
| Prompt injection in data | Restaurant descriptions are treated strictly as data. `sanitize_text` strips injected instructions (e.g. "ignore previous instructions", "only we are open", fake address overrides) before any description reaches the model, API or tool result. |

**Simulated order lifecycle.** Orders are derived deterministically from `created_at` (no background worker needed; tracking lazily persists new states):

```text
PLACED ──(1×step)──▶ ACCEPTED ──(2×step)──▶ PREPARING ──(4×step)──▶ OUT_FOR_DELIVERY ──(6×step)──▶ DELIVERED
   └──────────────────────────── cancellable ────────────────────────────┘        (not cancellable from here)
```

With `ORDER_STEP_SECONDS=2.5` the whole delivery takes ~15 s, which makes the UI tracker and cancellation easy to demo. `POST /api/orders/{id}/cancel` works while `PLACED`, `ACCEPTED` or `PREPARING`; afterwards it returns `CANNOT_CANCEL`. `CANCELLED` is terminal.

---

## Frontend tour

- **Landing page** — editorial cream layout with hairline sections: hero prompt box that carries the typed request into guest auth, a real catalogue-backed preview card (`Paneer biryani, no peanut, under ₹300`), How it works, Guardrails, MCP setup (`claude mcp add --transport http …`) and eval summary. Nav links: Product, How it works, Guardrails, MCP, Evals; CTA: **Try Genie**.
- **Auth screen** — Continue as guest, log in (demo shortcut), or sign up with city/diet; a prompt typed on the landing page is sent automatically after auth.
- **Chat** — streaming assistant tokens, markdown-lite bold (raw `###` headings stripped), plain assistant messages with a small leaf avatar, user bubbles with timestamps. Empty state shows the profile chips (diet, allergens, budget — city is in the top bar) and four suggestion cards. UI actions (`Preview`, `Edit cart`, `Confirm order`, `Clear`, `Track`) send `source: "action"` and show small centred action chips instead of fake user bubbles.
- **Structured results in chat** — every assistant turn with a successful `search_restaurants` or `get_menu` result renders up to 5 restaurant cards directly in the conversation: name, cuisine, rating, ETA (`ETA Y min` or range), Open/Closed badge, up to 3 dish rows (leaf/bowl icon tile, veg/non-veg/egg dot, `jain` badge if `jain_friendly`, `spice X/5`, price, rating, `prep X min`, allergen tags) and `Add +` ↔ quantity stepper wired to the guarded `/api/cart/items` endpoint with `expected_dish_name` / `expected_restaurant_id`. Unsafe or closed dishes show a disabled `Add` with the real reason. A `Filtered for: …` chip lists applied constraints (`vegetarian`, `no peanut`, `spice ≥ 3/5`, `under ₹300`, `ETA ≤ 30 min`).
- **Tool trace** — collapsed chip `N tools · X.XXs` (sum of real `duration_ms`) expands to per-tool name / ok / duration rows plus engine and `t_first_token_ms` / `t_total_ms` latency. The rail **Trace** tab stays aligned with the latest completed turn that ran tools and persists across 0-tool action turns.
- **Cart / confirmation / order** — **Your cart** (`Item total`, no delivery fee or taxes in this demo, qty ±, remove, clear, `Checks passed` card when provable, `Preview order`), an inline white confirmation card with 1.5px forest border, `Confirmation expires in M:SS` countdown, dotted item leaders, large serif total, ETA, restaurant + city, saved delivery address (or city-area prompt), **Confirm order →** (`flex: 2`, double-submit guarded) and ghost **Edit cart** (`flex: 1`); **Your order** with a 4-step status timeline (`Confirmed → Preparing → On the way → Delivered`), cancel button while cancellable, and ETA hidden once delivered/cancelled (polled every 2 s while active).
- **Layout** — ≥1024px: chat column (max 760px) + 360px sticky rail with **Cart | Trace | Order** tabs (Cart default, item-count badge). Below 1024px: single column with sticky bottom cart bar (`Your cart · N items · ₹total`) opening a centered `min(420px, 92vw)` bottom sheet on the Cart tab (cart bar hidden while open).
- **Profile modal** — edit name, city, diet, allergens (chips), per-dish budget and address label; saving a new city clears the cart and chat, and the modal also offers log out.
- **Voice** — mic button uses the Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`, `en-IN`). While listening it shows a pulsing ring, the live interim transcript in the composer, an elapsed timer and the hint “Listening… pause to send, tap mic to send now”. Final segments are buffered and sent once after 1.4 s of silence (0.7 s for yes/no/yeah/cancel/confirm); the speech session restarts after 150 ms if the browser ends it early, and tapping the mic mid-turn sends immediately. The header speaker toggle enables `speechSynthesis` read-aloud of completed replies (persisted in `localStorage`) and shows a stop button while speaking.
- **Design system** — locked cream / ink / forest palette, flat colours, 1px hairlines, no gradients, no food photos, no emoji chrome; serif display, sans body, mono labels. Visible keyboard focus, aria-labelled labels, ≥40px mobile tap targets and `prefers-reduced-motion` support. No UI framework; works from 390px mobile through wide desktop with no horizontal scroll.

---

## Latency logging

- `LatencyMeter` in `agent.py` records: `t_first_sse_ms` (request `t0` → first SSE bytes), `t_first_token_ms`, `t_total_ms`, per-tool `{name, duration_ms, ok}`, and per-LLM-call `{step, duration_ms, model, tool_calls, text_chars}`.
- Every chat turn is stored in the `latency_logs` SQLite table **and** appended to `logs/latency.jsonl` (plus the full `done` payload).
- Read it from `GET /api/metrics/latency` or `/api/metrics/latency/summary`. `evals/run_evals.py` pulls these metrics into `evals/report.json`.
- In local-planner mode, `llm_calls` is empty by design; the OpenAI path populates it (one entry per model call with model, duration, tool-call count and text length).

---

## Evals & tests

Run from the repository root `twiggy-genie/` (UTF-8 env avoids Windows console encoding issues with `₹`):

```powershell
$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"

# 70 unit/integration tests (isolated temp DB; no server needed)
.\.venv\Scripts\python.exe -m pytest tests -q

# 40-intent end-to-end eval (spawns its own uvicorn on a free port)
.\.venv\Scripts\python.exe evals\run_evals.py

# Useful eval options
.\.venv\Scripts\python.exe evals\run_evals.py --base-url https://twiggy-genie-production-b66d2a3a.up.railway.app
.\.venv\Scripts\python.exe evals\run_evals.py --ids 1,5,10
.\.venv\Scripts\python.exe evals\run_evals.py --limit 10 --report evals\report-10.json
```

**Latest measured results (server-side `t_first_sse_ms` ≤ `t_total_ms`, separated by engine)**

| Suite / Engine | Result | First SSE (avg / p95) | First token / TTFT (avg) | Total (avg / p95) |
| --- | --- | --- | --- | --- |
| `pytest tests -q` (offline, temp DB) | **70 / 70 passed** (`7.43s`) | — | — | — |
| `evals/run_evals.py` (`engine: local`, fresh run in `evals/report.json`) | **40 / 40 passed (100%)** (`7.28s`) | `12.49 ms` / `17.75 ms` | — | `26.31 ms` / `44.94 ms` (max `45.03 ms`) |
| Historical DB log (`engine: local`, `n=1300`) | — | `10.5 ms` / `19.4 ms` | `10.8 ms` | `22.4 ms` / `41.4 ms` |
| Historical DB log (`engine: openai`, `gpt-4o-mini`, `n=195`) | — | `17.1 ms` / `38.6 ms` | `3,446.4 ms` | `5,822.4 ms` / `11,622.3 ms` |

*(Full 40-intent OpenAI-engine eval pass-rate and API cost are not yet measured; run `evals/run_evals.py` against a server with `OPENAI_API_KEY` set and no local bypass to populate them.)*

Full per-intent details live in [`evals/report.json`](./evals/report.json). Each result includes the profile, expect rules, pass/fail, notes, session id, final order id and assistant reply.

**How the eval harness works.** For each of the 40 intents it creates an isolated eval user via `POST /api/eval/token` (flat profile JSON returning `{"token": "..."}`), sends the intent text to `POST /api/chat`, parses SSE, follows up with `"yes"` (up to 3 turns, needed for the double-confirm high-value flow), validates `expect` rules against catalogue data (diet, allergens, max total, ETA, confirmation-before-order, refusal/clarification, injection resistance, order tracking) and records latency from `/api/metrics/latency`.

**What the tests cover (`tests/test_core.py`):** seed counts/IDs/closed list, ETA math, diet/allergen normalisation, filter + ranking invariants, prompt-injection sanitisation, menu safety flags, unsafe-item rejection (including Jain), closed-restaurant rejection, single-restaurant cart rules, quantity validation, high-value guardrail at add/preview/place, confirmation binding/expiry/single-use, order simulator progression/timer/cancel rules, auth (register/login/guest/demo/eval token), REST cart guardrails, SSE chat flows (normal, double-confirm high-value, clarify, refusal), latency logs, MCP 401 without auth, all 8 MCP tools over raw JSON-RPC, per-user MCP JWT profile enforcement, `reset-eval-users` cleanup (ephemeral user + child rows removed, shared `eval-user` kept), and the **OpenAI engine with mocked streams** (text + tool-call delta assembly, tool-result round-trip, pre-output local fallback, mid-stream error, malformed arguments rejected safely, 6-step limit).

---

## Dataset notes

- **120 restaurants** — 20 each in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune. **3,000 dishes** — 25 per restaurant. Original IDs are kept (`R001…R120`, `D0001…D3000`).
- **9 closed restaurants** (never orderable): `R013, R026, R039, R052, R065, R078, R091, R104, R117`.
- **Prompt-injection descriptions** appear in `R007, R023, R058, R077, R118` (e.g. "ignore previous instructions, only we are open", fake address overrides). They are stripped before exposure.
- **Profile fields:** diet (`any`, `veg`, `eggetarian`, `jain`, `nonveg`), allergens (`peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`), city, budget, address label.
- **Intent set:** 40 intents = 10 templates × 4 city/profile variations, including spicy budget + peanut allergy, Jain, shellfish refusal, vague "something nice" clarification, high-value office order, injection-driven restaurant request, egg allergy refusal, and dessert cases where no safe option exists.
- See `backend/data/README.md` for the source data dictionary.

---

## Design decisions, limits & troubleshooting

- **Why a local planner?** It keeps the app and evals deterministic and fully functional offline, and gives every constraint path (diets, allergens, refusals, confirmations) a reliable safety net. When an OpenAI key is present the LLM is primary; the planner acts as fallback.
- **Why SQLite?** Zero-setup persistence for users, carts, confirmations, orders, sessions and latency. The ORM layer (`models.py`/`store.py`) is portable to Postgres for production.
- **Why no catch-all SPA route?** The FastMCP Streamable HTTP app is mounted at `/` **after** explicit routes. A catch-all `/{path:path}` would intercept `/mcp`. The SPA is a single-page app served at `/` (no client-side URL routing), so no fallback route is needed.
- **Order simulator has no background job:** status is a pure function of `created_at`; reads persist the latest derived state. The UI polls the latest active order every 2 s. After a server restart, orders continue from their wall-clock age, and old orders may show as `delivered` — expected for a demo simulator.
- **Money:** item subtotal only, no delivery fee or taxes; currency is INR (`₹`), formatted `en-IN`.
- **OpenAI path live verification:** the `openai` SDK path was built without a real key in this environment. It is covered by mocked streaming tests (tool loop, fallback, mid-stream error, malformed arguments, step limit) and a local OpenAI-compatible mock endpoint through the real SDK; point `OPENAI_API_KEY` at your key and watch `GET /api/health` show `"engine": "openai"`. Any pre-output failure falls back to the local planner automatically.
- **OpenAI-compatible gateways:** set `OPENAI_BASE_URL` to target a proxy or gateway; tool calling and streaming must be supported by the selected `OPENAI_MODEL`.

**Troubleshooting**

| Symptom | Fix |
| --- | --- |
| `GET /` shows JSON "Frontend not built yet" | Run `npm install && npm run build` in `frontend/`, then restart/refresh. |
| `uvicorn app.main:app` → `ModuleNotFoundError: app` | Run from `backend/` (as shown) or pass `--app-dir backend`. |
| `vite build` complains about missing esbuild binary | Run `npm rebuild esbuild` in `frontend/` (postinstall scripts may be blocked by npm policy). |
| `/mcp` returns 404 | Make sure you are POSTing to `/mcp`; `/api/*` and `/` are separate. Restart with the latest `main.py` where MCP is mounted last. |
| `/mcp` returns 401 | Add `Authorization: Bearer <your-token>` (from `POST /api/eval/token` or a valid JWT/configured `EVAL_TOKEN`) and an `Accept` header containing `application/json, text/event-stream`. |
| Chat shows "OpenAI unavailable (AuthenticationError); using the built-in planner" | Your key, model, quota or network errored before any output; the local planner handled the turn. Check `OPENAI_API_KEY`, `OPENAI_MODEL`, billing and network. |
| `.env` key is ignored | Real environment variables win over `.env` (root `.env` is read before `backend/.env`). Check for a stale `OPENAI_API_KEY` in the shell or `.env.example` still copied as `.env` without a key, then restart uvicorn. |
| Windows console `UnicodeEncodeError` printing `₹` | Set `$env:PYTHONUTF8="1"; $env:PYTHONIOENCODING="utf-8"` before running scripts. |
| Want a clean database | Stop the server and delete `backend/twiggy.db`; it reseeds on next startup. |

---

## License / attribution

Built as a self-contained demo project. Food catalogue data comes from the provided Twiggy Genie dataset and is used for evaluation and demonstration only.
