"""FastAPI entrypoint: REST + SSE chat + mounted FastMCP server (/mcp) + React SPA."""
from __future__ import annotations

import asyncio
import json
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .agent import run_agent
from .auth import (
    create_access_token,
    create_eval_user,
    create_guest_user,
    ensure_demo_user,
    get_current_user,
    hash_password,
    profile_to_fields,
    verify_password,
)
from .core import CommerceCore
from .models import (
    AuthResponse,
    ChatRequest,
    EvalTokenRequest,
    GuestRequest,
    LoginRequest,
    ProfileIn,
    RegisterRequest,
    User,
    UserOut,
    iso_now,
    validate_allergens,
    validate_diet,
)
from .seed import ensure_eval_user, get_seed, seed_database
from .store import (
    EVAL_TOKEN,
    EVAL_USER_ID,
    FRONTEND_DIST,
    OPENAI_API_KEY,
    OPENAI_MODEL,
    HIGH_VALUE_LIMIT,
    JWT_EXPIRE_MINUTES,
    LATENCY_JSONL,
    add_chat_message,
    create_user,
    delete_eval_users,
    get_chat_session,
    get_or_create_session,
    get_user,
    get_user_by_email,
    latency_summary,
    list_chat_messages,
    list_latency_logs,
    list_user_sessions,
    save_latency_log,
    update_session_state,
    update_user,
)
from .tools import call_tool, get_core, mcp, reset_core

try:  # pragma: no cover - optional pretty logs
    import structlog

    structlog.configure(processors=[structlog.processors.TimeStamper(fmt="iso"), structlog.processors.JSONRenderer()])
    log = structlog.get_logger("twiggy-genie")
except Exception:  # pragma: no cover

    class _Log:
        def info(self, event: str, **kw: Any) -> None:
            print(f"[twiggy-genie] {event} {kw}")

        warning = info
        error = info

    log = _Log()


# ---------------------------------------------------------------------------
# MCP sub-app (Streamable HTTP). Mounted LAST at "/" so POST /mcp is handled.
# ---------------------------------------------------------------------------
mcp_app = mcp.http_app(
    path="/mcp",
    transport="streamable-http",
    stateless_http=True,
    json_response=True,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    seed_database()
    ensure_eval_user()
    ensure_demo_user()
    get_seed()  # warm in-memory indexes (120 restaurants, 3,000 dishes)
    get_core()
    log.info(
        "startup",
        restaurants=len(get_seed().restaurants),
        dishes=len(get_seed().dishes),
        engine="openai" if OPENAI_API_KEY else "local",
        mcp="/mcp",
    )
    async with mcp_app.lifespan(app):
        yield


app = FastAPI(
    title="Twiggy Genie",
    description="Food-ordering AI agent: FastAPI REST + SSE chat + FastMCP tools over a pure-Python commerce core.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:6274",
        "http://localhost:6274",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:8000",
        "http://localhost:8000",
    ],
    allow_origin_regex=r"https?://(127\.0\.0\.1|localhost)(:\d+)?",
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Mcp-Session-Id"],
)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _auth_response(user: User) -> AuthResponse:
    from .store import serialize_user

    return AuthResponse(access_token=create_access_token(user.id, email=user.email), user=UserOut(**serialize_user(user)))


def _user_public(user: User) -> UserOut:
    from .store import serialize_user

    return UserOut(**serialize_user(user))


def _parse_allergens_csv(value: str | None) -> list[str]:
    if not value:
        return []
    return validate_allergens([part for part in value.replace(";", ",").split(",") if part.strip()])


def _sse(event: str, data: Any) -> str:
    payload = json.dumps(data, ensure_ascii=False, default=str)
    return f"event: {event}\ndata: {payload}\n\n"


# ---------------------------------------------------------------------------
# Health & metadata
# ---------------------------------------------------------------------------
@app.get("/health")
@app.get("/api/health")
async def health() -> dict[str, Any]:
    seed = get_seed()
    return {
        "status": "ok",
        "service": "twiggy-genie",
        "version": "1.0.0",
        "engine": "openai" if OPENAI_API_KEY else "local",
        "openai_model": OPENAI_MODEL if OPENAI_API_KEY else None,
        "restaurants": len(seed.restaurants),
        "dishes": len(seed.dishes),
        "cities": seed.cities,
        "tools": ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"],
        "mcp_endpoint": "/mcp",
        "high_value_limit": HIGH_VALUE_LIMIT,
        "time": iso_now(),
    }


@app.get("/api/meta")
async def meta() -> dict[str, Any]:
    seed = get_seed()
    return {
        "cities": seed.cities,
        "cuisines": seed.cuisines,
        "diets": ["any", "veg", "jain", "eggetarian", "nonveg"],
        "allergens": ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"],
        "high_value_limit": HIGH_VALUE_LIMIT,
        "engine": "openai" if OPENAI_API_KEY else "local",
        "restaurants": len(seed.restaurants),
        "dishes": len(seed.dishes),
        "tools": ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"],
        "mcp_endpoint": "/mcp",
    }


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------
@app.post("/api/auth/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(body: RegisterRequest) -> AuthResponse:
    email = body.email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(status_code=422, detail="A valid email address is required")
    if get_user_by_email(email):
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    fields = profile_to_fields(
        ProfileIn(
            name=body.name,
            city=body.city,
            diet=body.diet,
            allergens=body.allergens or [],
        ),
        base_city="Bengaluru",
    )
    user = create_user(
        user_id=f"user-{secrets.token_hex(6)}",
        email=email,
        name=fields.get("name") or email.split("@")[0],
        password_hash=hash_password(body.password),
        diet=fields.get("diet", "any"),
        allergens=fields.get("allergens", []),
        city=fields.get("city", "Bengaluru"),
        address_label=fields.get("address_label", ""),
        address_lat=fields.get("address_lat"),
        address_lng=fields.get("address_lng"),
        budget=fields.get("budget"),
    )
    return _auth_response(user)


@app.post("/api/auth/login", response_model=AuthResponse)
async def login(body: LoginRequest) -> AuthResponse:
    user = get_user_by_email(body.email)
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    return _auth_response(user)


@app.post("/api/auth/guest", response_model=AuthResponse)
async def guest(body: GuestRequest | None = None) -> AuthResponse:
    body = body or GuestRequest()
    user = create_guest_user(body.profile)
    if body.name:
        user = update_user(user.id, name=body.name.strip()[:120] or user.name) or user
    return _auth_response(user)


@app.post("/api/eval/token")
async def flat_eval_token(body: ProfileIn | None = None) -> dict[str, str]:
    """Mint a bearer token for a fresh eval user from flat profile JSON."""
    user = create_eval_user(body or ProfileIn())
    token = create_access_token(user.id, email=user.email)
    return {"token": token}


@app.post("/api/auth/eval-token", response_model=AuthResponse)
async def eval_token(body: EvalTokenRequest | None = None) -> AuthResponse:
    """Mint a JWT for an isolated eval user, applying the profile from an intent."""
    body = body or EvalTokenRequest()
    user = create_eval_user(body.profile, user_id=body.user_id)
    return _auth_response(user)


@app.get("/api/auth/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user)) -> UserOut:
    return _user_public(user)


@app.patch("/api/auth/me", response_model=UserOut)
async def update_me(body: ProfileIn, user: User = Depends(get_current_user)) -> UserOut:
    from .filters import city_center, dish_safe, normalize_city
    from .seed import get_seed
    from .store import clear_user_cart, get_user_cart_items, invalidate_user_confirmations

    fields = profile_to_fields(body, base_city=user.city)
    data = body.model_dump(exclude_unset=True)
    old_city = normalize_city(user.city) or user.city
    new_city = normalize_city(fields.get("city") or user.city) or user.city
    city_changed = old_city.lower() != new_city.lower()

    if city_changed:
        clear_user_cart(user.id)
        invalidate_user_confirmations(user.id)
        if data.get("address_lat") is None and data.get("address_lng") is None:
            center = city_center(new_city)
            fields["address_lat"] = center["lat"]
            fields["address_lng"] = center["lng"]
            sent_label = str(data.get("address_label") or "").strip()
            prev_label = str(user.address_label or "").strip()
            if not sent_label or sent_label == prev_label:
                fields["address_label"] = center["label"]
    elif data.get("city") and data.get("address_lat") is None and data.get("address_lng") is None:
        center = city_center(new_city)
        fields["address_lat"] = center["lat"]
        fields["address_lng"] = center["lng"]
        fields.setdefault("address_label", center["label"])

    updated = update_user(user.id, **fields)
    if not updated:
        raise HTTPException(status_code=404, detail="User not found")

    if not city_changed and ("diet" in data or "allergens" in data):
        seed = get_seed()
        cart_items = get_user_cart_items(user.id)
        if cart_items:
            unsafe = False
            for ci in cart_items:
                dish = seed.dish(ci.dish_id)
                if dish and not dish_safe(dish, updated.diet, updated.allergens or []):
                    unsafe = True
                    break
            if unsafe:
                clear_user_cart(user.id)
                invalidate_user_confirmations(user.id)

    return _user_public(updated)


# ---------------------------------------------------------------------------
# Chat (SSE)
# ---------------------------------------------------------------------------
@app.post("/api/chat")
async def chat(request: Request, body: ChatRequest, user: User = Depends(get_current_user)) -> StreamingResponse:
    t0 = asyncio.get_running_loop().time()
    from .store import serialize_user

    user_dict = serialize_user(user)
    session_id = (body.session_id or "").strip() or f"ses-{secrets.token_hex(8)}"
    initial_title = "Order action" if body.source == "action" else body.message[:80]
    session = get_or_create_session(session_id, user.id, title=initial_title)
    history = list_chat_messages(session.id, limit=24)
    state: dict[str, Any] = dict(session.state or {})
    request_id = f"req-{secrets.token_hex(6)}"
    if body.source != "action":
        add_chat_message(session.id, user.id, "user", body.message, {"request_id": request_id})

    async def event_stream() -> AsyncIterator[str]:
        first_sse_ms: float | None = None

        def mark_first() -> float:
            nonlocal first_sse_ms
            if first_sse_ms is None:
                first_sse_ms = round((asyncio.get_running_loop().time() - t0) * 1000, 2)
            return first_sse_ms

        yield _sse(
            "meta",
            {
                "request_id": request_id,
                "session_id": session.id,
                "user_id": user.id,
                "engine": "openai" if OPENAI_API_KEY else "local",
            },
        )
        mark_first()

        done_payload: dict[str, Any] = {}
        final_text = ""
        try:
            async for name, data in run_agent(user_dict, body.message, state, history):
                if name == "done":
                    done_payload = dict(data)
                    final_text = str(data.get("text") or "")
                    continue
                if name == "error":
                    yield _sse("error", data)
                    continue
                yield _sse(name, data)
        except asyncio.CancelledError:  # client disconnected
            raise
        except Exception as exc:  # pragma: no cover - defensive
            log.error("chat_error", request_id=request_id, error=f"{type(exc).__name__}: {exc}")
            yield _sse("error", {"message": f"{type(exc).__name__}: {exc}", "request_id": request_id})
            done_payload = {
                "text": final_text or "Sorry — something went wrong while handling that request. Please try again.",
                "engine": "error",
                "steps": 0,
                "llm_calls": [],
                "tool_calls": [],
                "t_first_token_ms": None,
                "pending": state.get("pending"),
            }
            final_text = done_payload["text"]

        total_ms = round((asyncio.get_running_loop().time() - t0) * 1000, 2)
        record = {
            "request_id": request_id,
            "session_id": session.id,
            "user_id": user.id,
            "engine": done_payload.get("engine", "local"),
            "steps": int(done_payload.get("steps", 0)),
            "tool_count": len(done_payload.get("tool_calls", [])),
            "tool_budget": done_payload.get("tool_budget"),
            "over_budget": bool(done_payload.get("over_budget", False)),
            "t_first_sse_ms": first_sse_ms if first_sse_ms is not None else total_ms,
            "t_first_token_ms": done_payload.get("t_first_token_ms"),
            "t_total_ms": total_ms,
            "llm_calls": done_payload.get("llm_calls", []),
            "tool_calls": done_payload.get("tool_calls", []),
            "created_at": iso_now(),
        }
        done_payload.update(
            {
                "text": final_text,
                "request_id": request_id,
                "session_id": session.id,
                "t_first_sse_ms": record["t_first_sse_ms"],
                "t_total_ms": total_ms,
                "tool_count": len(record["tool_calls"]),
                "tool_budget": done_payload.get("tool_budget"),
                "over_budget": bool(done_payload.get("over_budget", False)),
                "pending": state.get("pending"),
            }
        )
        if done_payload.get("over_budget"):
            log.warning(
                "tool_budget_exceeded",
                request_id=request_id,
                engine=record["engine"],
                tool_count=len(record["tool_calls"]),
                tool_budget=done_payload.get("tool_budget"),
                t_total_ms=total_ms,
            )
        try:
            session_now = get_chat_session(session.id, user.id)
            if session_now is not None:
                update_session_state(session.id, state)
            add_chat_message(
                session.id,
                user.id,
                "assistant",
                final_text,
                {
                    "request_id": request_id,
                    "engine": done_payload.get("engine"),
                    "steps": done_payload.get("steps", 0),
                    "tool_calls": [
                        {k: c.get(k) for k in ("name", "ok", "duration_ms", "error", "step")}
                        for c in record["tool_calls"]
                    ],
                    "t_total_ms": total_ms,
                },
            )
            save_latency_log(record)
        except Exception as exc:  # pragma: no cover - persistence shouldn't break the stream
            log.warning("post_chat_persist_failed", request_id=request_id, error=str(exc))
        yield _sse("done", done_payload)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ---------------------------------------------------------------------------
# Chat sessions
# ---------------------------------------------------------------------------
@app.get("/api/sessions")
async def sessions(user: User = Depends(get_current_user)) -> dict[str, Any]:
    items = list_user_sessions(user.id)
    return {"sessions": items, "count": len(items)}


@app.get("/api/sessions/{session_id}/messages")
async def session_messages(session_id: str, limit: int = Query(default=60, ge=1, le=200), user: User = Depends(get_current_user)) -> dict[str, Any]:
    session = get_chat_session(session_id, user.id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    messages = list_chat_messages(session_id, limit=limit)
    return {"session_id": session_id, "title": session.title, "messages": messages, "state": session.state or {}}


# ---------------------------------------------------------------------------
# Catalogue
# ---------------------------------------------------------------------------
@app.get("/api/restaurants")
async def restaurants(city: str | None = None, user: User = Depends(get_current_user)) -> dict[str, Any]:
    core = get_core()
    items = core.list_restaurants(city or user.city)
    return {"restaurants": items, "count": len(items), "city": city or user.city}


@app.get("/api/restaurants/{restaurant_id}")
async def restaurant_detail(
    restaurant_id: str,
    query: str | None = None,
    category: str | None = None,
    diet: str | None = None,
    allergens: str | None = None,
    max_price: int | None = None,
    veg_only: bool | None = None,
    jain_only: bool | None = None,
    safe_only: bool = False,
    limit: int = Query(default=100, ge=1, le=200),
    user: User = Depends(get_current_user),
) -> dict[str, Any]:
    result = get_core().get_menu(
        user.id,
        restaurant_id,
        query=query,
        category=category,
        diet=diet,
        allergens=_parse_allergens_csv(allergens),
        max_price=max_price,
        veg_only=veg_only,
        jain_only=jain_only,
        safe_only=safe_only,
        limit=limit,
    )
    if not result.get("ok"):
        raise HTTPException(status_code=404, detail=result.get("message", "Restaurant not found"))
    return result


# ---------------------------------------------------------------------------
# Cart + orders
# ---------------------------------------------------------------------------
@app.get("/api/cart")
async def cart(user: User = Depends(get_current_user)) -> dict[str, Any]:
    return get_core().view_cart(user.id)


@app.delete("/api/cart")
async def clear_cart(user: User = Depends(get_current_user)) -> dict[str, Any]:
    return get_core().clear_cart(user.id)


@app.post("/api/cart/items")
async def add_cart_item(payload: dict[str, Any], user: User = Depends(get_current_user)) -> Any:
    args: dict[str, Any] = {
        "dish_id": payload.get("dish_id"),
        "quantity": payload.get("quantity", 1),
        "restaurant_id": payload.get("restaurant_id"),
        "confirmed_high_value": bool(payload.get("confirmed_high_value", False)),
        "replace_cart": bool(payload.get("replace_cart", False)),
    }
    if payload.get("expected_dish_name"):
        args["expected_dish_name"] = payload.get("expected_dish_name")
    if payload.get("expected_restaurant_id"):
        args["expected_restaurant_id"] = payload.get("expected_restaurant_id")
    result = call_tool("add_to_cart", args, user.id)
    if not result.get("ok"):
        code = result.get("error")
        http_status = 422
        if code in ("DISH_NOT_FOUND", "RESTAURANT_NOT_FOUND"):
            http_status = 404
        return JSONResponse(status_code=http_status, content=result)
    return result


@app.get("/api/orders")
async def orders(limit: int = Query(default=20, ge=1, le=100), user: User = Depends(get_current_user)) -> dict[str, Any]:
    return get_core().list_orders(user.id, limit=limit)


@app.get("/api/orders/latest")
async def latest_order(user: User = Depends(get_current_user)) -> dict[str, Any]:
    order = get_core().latest_order(user.id)
    return {"ok": True, "order": order}


@app.get("/api/orders/{order_id}")
async def track_order(order_id: str, user: User = Depends(get_current_user)) -> dict[str, Any]:
    result = get_core().track_order(user.id, order_id)
    if not result.get("ok"):
        raise HTTPException(status_code=404, detail=result.get("message", "Order not found"))
    return result


@app.post("/api/orders/{order_id}/cancel")
async def cancel_order(order_id: str, payload: dict[str, Any] | None = None, user: User = Depends(get_current_user)) -> Any:
    result = get_core().cancel_order(user.id, order_id, (payload or {}).get("reason"))
    if not result.get("ok"):
        if result.get("error") == "ORDER_NOT_FOUND":
            raise HTTPException(status_code=404, detail=result.get("message"))
        return JSONResponse(status_code=409, content=result)
    return result


# ---------------------------------------------------------------------------
# Direct tool invocation (same guardrails as MCP + agent)
# ---------------------------------------------------------------------------
@app.post("/api/tools/{tool_name}")
async def invoke_tool(tool_name: str, payload: dict[str, Any] | None = None, user: User = Depends(get_current_user)) -> Any:
    result = call_tool(tool_name, payload or {}, user.id)
    if not result.get("ok"):
        code = result.get("error")
        http_status = 422
        if code in ("UNKNOWN_TOOL",):
            http_status = 404
        if code in ("UNAUTHORIZED",):
            http_status = 401
        return JSONResponse(status_code=http_status, content=result)
    return result


# ---------------------------------------------------------------------------
# Latency metrics (read by evals + UI)
# ---------------------------------------------------------------------------
@app.get("/api/metrics/latency")
async def latency_metrics(limit: int = Query(default=50, ge=1, le=1000), user: User = Depends(get_current_user)) -> dict[str, Any]:
    return {
        "summary": latency_summary(),
        "logs": list_latency_logs(limit=limit),
        "jsonl_path": str(LATENCY_JSONL),
    }


@app.get("/api/metrics/latency/summary")
async def latency_metrics_summary(user: User = Depends(get_current_user)) -> dict[str, Any]:
    return latency_summary()


# ---------------------------------------------------------------------------
# Admin / test helpers
# ---------------------------------------------------------------------------
@app.post("/api/admin/reset-eval-users")
async def reset_eval_users(user: User = Depends(get_current_user)) -> dict[str, Any]:
    removed = delete_eval_users()
    return {"ok": True, "removed": removed}


# ---------------------------------------------------------------------------
# Frontend (Vite build output) — explicit routes only, then mount MCP last.
# ---------------------------------------------------------------------------
if FRONTEND_DIST.exists() and (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")


@app.get("/", include_in_schema=False)
async def index() -> Any:
    index_file = FRONTEND_DIST / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return JSONResponse(
        {
            "service": "Twiggy Genie",
            "message": "Frontend not built yet. Run `npm install && npm run build` in ./frontend, or use the API directly.",
            "docs": "/docs",
            "health": "/api/health",
            "mcp": "/mcp",
        }
    )


@app.get("/favicon.ico", include_in_schema=False)
async def favicon() -> Any:
    for name in ("favicon.ico", "favicon.svg", "vite.svg"):
        candidate = FRONTEND_DIST / name
        if candidate.exists():
            return FileResponse(candidate)
    return JSONResponse({"ok": False}, status_code=404)


# MCP Streamable HTTP endpoint at POST /mcp (Bearer auth: JWT or EVAL_TOKEN).
# MUST be mounted last so the explicit API/static routes above win.
app.mount("/", mcp_app)


__all__ = ["app", "mcp", "mcp_app"]
