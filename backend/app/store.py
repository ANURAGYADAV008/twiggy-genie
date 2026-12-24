"""SQLite persistence, settings and small data-access helpers."""
from __future__ import annotations

import json
import os
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from sqlalchemy import create_engine, delete, select
from sqlalchemy.orm import Session, sessionmaker

from .models import (
    Base,
    Cart,
    CartItem,
    ChatMessage,
    ChatSession,
    Confirmation,
    LatencyLog,
    Order,
    OrderItem,
    User,
    iso_now,
    utcnow,
)

# ---------------------------------------------------------------------------
# Paths & settings
# ---------------------------------------------------------------------------
ROOT_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT_DIR / "backend"
DATA_DIR = BACKEND_DIR / "data"
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
LOG_DIR = ROOT_DIR / "logs"
LOG_DIR.mkdir(parents=True, exist_ok=True)


def _load_dotenv_file() -> None:
    """Load simple KEY=VALUE pairs from <repo>/.env or backend/.env without overriding real env vars."""
    if os.getenv("TWIGGY_DISABLE_DOTENV") == "1":
        return
    for path in (ROOT_DIR / ".env", BACKEND_DIR / ".env"):
        if not path.is_file():
            continue
        try:
            lines = path.read_text(encoding="utf-8-sig").splitlines()
        except OSError:
            continue
        for raw in lines:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            if line.startswith("export "):
                line = line[len("export "):].strip()
            key, _, value = line.partition("=")
            key = key.strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            if key and key not in os.environ:
                os.environ[key] = value


_load_dotenv_file()

DB_PATH = Path(os.getenv("TWIGGY_DB_PATH", str(BACKEND_DIR / "twiggy.db")))
if not DB_PATH.is_absolute():
    DB_PATH = ROOT_DIR / DB_PATH
LATENCY_JSONL = LOG_DIR / "latency.jsonl"

JWT_SECRET = os.getenv("JWT_SECRET", "twiggy-genie-dev-secret-change-me")
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_MINUTES = int(os.getenv("JWT_EXPIRE_MINUTES", str(60 * 24 * 7)))
EVAL_TOKEN = (os.getenv("EVAL_TOKEN") or "").strip()
EVAL_USER_ID = "eval-user"

OPENAI_API_KEY = (os.getenv("OPENAI_API_KEY") or "").strip()
OPENAI_MODEL = (os.getenv("OPENAI_MODEL") or "gpt-4o-mini").strip()
OPENAI_BASE_URL = (os.getenv("OPENAI_BASE_URL") or "").strip()
_temperature_raw = (os.getenv("OPENAI_TEMPERATURE") or "").strip()
try:
    OPENAI_TEMPERATURE: float | None = float(_temperature_raw) if _temperature_raw else None
except ValueError:
    OPENAI_TEMPERATURE = None
OPENAI_TIMEOUT_SECONDS = float(os.getenv("OPENAI_TIMEOUT_SECONDS", "60"))

HIGH_VALUE_LIMIT = int(os.getenv("HIGH_VALUE_LIMIT", "2000"))
CONFIRMATION_TTL_SECONDS = int(os.getenv("CONFIRMATION_TTL_SECONDS", "300"))
ORDER_STEP_SECONDS = float(os.getenv("ORDER_STEP_SECONDS", "2.5"))
AGENT_MAX_STEPS = max(1, min(6, int(os.getenv("AGENT_MAX_STEPS", "6"))))
DELIVERY_SPEED_KMPH = float(os.getenv("DELIVERY_SPEED_KMPH", "18"))
DEFAULT_CITY = "Bengaluru"

# ---------------------------------------------------------------------------
# Database engine
# ---------------------------------------------------------------------------
DB_PATH.parent.mkdir(parents=True, exist_ok=True)
engine = create_engine(
    f"sqlite:///{DB_PATH.as_posix()}",
    connect_args={"check_same_thread": False},
    future=True,
)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, future=True)
DB_LOCK = threading.RLock()


def init_db() -> None:
    with DB_LOCK:
        Base.metadata.create_all(engine)


@contextmanager
def db_session() -> Iterator[Session]:
    with DB_LOCK:
        session = SessionLocal()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------
def serialize_user(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "diet": user.diet,
        "allergens": list(user.allergens or []),
        "city": user.city,
        "address_label": user.address_label or "",
        "address_lat": user.address_lat,
        "address_lng": user.address_lng,
        "budget": user.budget,
        "is_eval": bool(user.is_eval),
    }


def get_user(user_id: str) -> User | None:
    with db_session() as db:
        return db.get(User, user_id)


def get_user_by_email(email: str) -> User | None:
    with db_session() as db:
        return db.scalar(select(User).where(User.email == email.lower().strip()))


def create_user(
    *,
    user_id: str,
    email: str | None = None,
    name: str = "Guest",
    password_hash: str | None = None,
    diet: str = "any",
    allergens: list[str] | None = None,
    city: str = DEFAULT_CITY,
    address_label: str = "",
    address_lat: float | None = None,
    address_lng: float | None = None,
    budget: int | None = None,
    is_eval: bool = False,
) -> User:
    with db_session() as db:
        existing = db.get(User, user_id)
        if existing:
            return existing
        user = User(
            id=user_id,
            email=email.lower().strip() if email else None,
            name=name,
            password_hash=password_hash,
            diet=diet,
            allergens=allergens or [],
            city=city,
            address_label=address_label,
            address_lat=address_lat,
            address_lng=address_lng,
            budget=budget,
            is_eval=is_eval,
            created_at=iso_now(),
        )
        db.add(user)
        db.flush()
        db.refresh(user)
        return user


def update_user(user_id: str, **fields: Any) -> User | None:
    with db_session() as db:
        user = db.get(User, user_id)
        if not user:
            return None
        for key, value in fields.items():
            if value is not None and hasattr(user, key):
                setattr(user, key, value)
        db.flush()
        db.refresh(user)
        return user


def delete_eval_users() -> int:
    """Remove ephemeral eval users and their rows; the shared EVAL_USER_ID is kept."""
    with db_session() as db:
        user_ids = [
            uid
            for uid in db.scalars(select(User.id).where(User.is_eval == True)).all()  # noqa: E712
            if uid != EVAL_USER_ID
        ]
        if not user_ids:
            return 0
        session_ids = list(db.scalars(select(ChatSession.id).where(ChatSession.user_id.in_(user_ids))).all())
        cart_ids = list(db.scalars(select(Cart.id).where(Cart.user_id.in_(user_ids))).all())
        order_ids = list(db.scalars(select(Order.id).where(Order.user_id.in_(user_ids))).all())
        # Children first (SQLite foreign keys are not enforced by default, so clean up explicitly).
        if session_ids:
            db.execute(delete(ChatMessage).where(ChatMessage.session_id.in_(session_ids)))
        db.execute(delete(ChatMessage).where(ChatMessage.user_id.in_(user_ids)))
        if cart_ids:
            db.execute(delete(CartItem).where(CartItem.cart_id.in_(cart_ids)))
        if order_ids:
            db.execute(delete(OrderItem).where(OrderItem.order_id.in_(order_ids)))
        db.execute(delete(Confirmation).where(Confirmation.user_id.in_(user_ids)))
        db.execute(delete(Cart).where(Cart.user_id.in_(user_ids)))
        db.execute(delete(Order).where(Order.user_id.in_(user_ids)))
        db.execute(delete(ChatSession).where(ChatSession.user_id.in_(user_ids)))
        db.execute(delete(LatencyLog).where(LatencyLog.user_id.in_(user_ids)))
        db.execute(delete(User).where(User.id.in_(user_ids)))
        return len(user_ids)


def get_user_cart_items(user_id: str) -> list[CartItem]:
    with db_session() as db:
        cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
        if not cart:
            return []
        return list(db.scalars(select(CartItem).where(CartItem.cart_id == cart.id)).all())


def clear_user_cart(user_id: str) -> None:
    """Empty the user's cart items and reset restaurant/high-value metadata."""
    with db_session() as db:
        cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
        if not cart:
            return
        db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
        cart.restaurant_id = None
        cart.requires_high_value = False
        cart.updated_at = iso_now()


def invalidate_user_confirmations(user_id: str) -> int:
    """Delete all outstanding confirmation records for a user."""
    with db_session() as db:
        res = db.execute(delete(Confirmation).where(Confirmation.user_id == user_id))
        return int(res.rowcount or 0)


# ---------------------------------------------------------------------------
# Chat sessions
# ---------------------------------------------------------------------------
def create_chat_session(session_id: str, user_id: str, title: str = "New chat") -> ChatSession:
    with db_session() as db:
        session = ChatSession(
            id=session_id, user_id=user_id, title=title[:200], state={}, created_at=iso_now(), updated_at=iso_now()
        )
        db.add(session)
        db.flush()
        db.refresh(session)
        return session


def get_chat_session(session_id: str, user_id: str) -> ChatSession | None:
    with db_session() as db:
        session = db.get(ChatSession, session_id)
        if session and session.user_id == user_id:
            return session
        return None


def get_or_create_session(session_id: str, user_id: str, title: str = "New chat") -> ChatSession:
    existing = get_chat_session(session_id, user_id)
    if existing:
        return existing
    try:
        return create_chat_session(session_id, user_id, title)
    except Exception:
        existing = get_chat_session(session_id, user_id)
        if existing:
            return existing
        raise


def update_session_state(session_id: str, state: dict[str, Any]) -> None:
    with db_session() as db:
        session = db.get(ChatSession, session_id)
        if session:
            session.state = state
            session.updated_at = iso_now()


def add_chat_message(session_id: str, user_id: str, role: str, content: str, meta: dict[str, Any] | None = None) -> None:
    with db_session() as db:
        db.add(
            ChatMessage(
                session_id=session_id,
                user_id=user_id,
                role=role,
                content=content,
                meta=meta or {},
                created_at=iso_now(),
            )
        )
        session = db.get(ChatSession, session_id)
        if session and role == "user" and (not session.title or session.title == "New chat"):
            session.title = content[:80]
            session.updated_at = iso_now()


def list_chat_messages(session_id: str, limit: int = 40) -> list[dict[str, Any]]:
    with db_session() as db:
        rows = list(
            db.scalars(
                select(ChatMessage)
                .where(ChatMessage.session_id == session_id)
                .order_by(ChatMessage.id.desc())
                .limit(limit)
            )
        )
        rows.reverse()
        return [
            {"id": m.id, "role": m.role, "content": m.content, "meta": m.meta or {}, "created_at": m.created_at}
            for m in rows
        ]


def list_user_sessions(user_id: str, limit: int = 20) -> list[dict[str, Any]]:
    with db_session() as db:
        rows = list(
            db.scalars(
                select(ChatSession)
                .where(ChatSession.user_id == user_id)
                .order_by(ChatSession.updated_at.desc())
                .limit(limit)
            )
        )
        return [
            {"id": s.id, "title": s.title, "created_at": s.created_at, "updated_at": s.updated_at} for s in rows
        ]


# ---------------------------------------------------------------------------
# Latency logs
# ---------------------------------------------------------------------------
def save_latency_log(record: dict[str, Any]) -> None:
    with db_session() as db:
        db.add(
            LatencyLog(
                request_id=record["request_id"],
                session_id=record.get("session_id"),
                user_id=record.get("user_id"),
                engine=record.get("engine", "local"),
                steps=record.get("steps", 0),
                t_first_sse_ms=record.get("t_first_sse_ms", 0.0),
                t_first_token_ms=record.get("t_first_token_ms", 0.0),
                t_total_ms=record.get("t_total_ms", 0.0),
                llm_calls=record.get("llm_calls", []),
                tool_calls=record.get("tool_calls", []),
                created_at=record.get("created_at", iso_now()),
            )
        )
    try:
        with LATENCY_JSONL.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(record, ensure_ascii=False, default=str) + "\n")
    except OSError:
        pass


def list_latency_logs(limit: int = 50) -> list[dict[str, Any]]:
    with db_session() as db:
        rows = list(
            db.scalars(select(LatencyLog).order_by(LatencyLog.id.desc()).limit(limit))
        )
        return [
            {
                "id": r.id,
                "request_id": r.request_id,
                "session_id": r.session_id,
                "user_id": r.user_id,
                "engine": r.engine,
                "steps": r.steps,
                "t_first_sse_ms": r.t_first_sse_ms,
                "t_first_token_ms": r.t_first_token_ms,
                "t_total_ms": r.t_total_ms,
                "llm_calls": r.llm_calls or [],
                "tool_calls": r.tool_calls or [],
                "created_at": r.created_at,
            }
            for r in rows
        ]


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return round(ordered[idx], 2)


def latency_summary() -> dict[str, Any]:
    logs = list_latency_logs(limit=1000)
    first_sse = [l["t_first_sse_ms"] for l in logs]
    total = [l["t_total_ms"] for l in logs]
    llm_calls = [c for l in logs for c in (l["llm_calls"] or [])]
    tool_calls = [c for l in logs for c in (l["tool_calls"] or [])]
    by_tool: dict[str, list[float]] = {}
    for call in tool_calls:
        by_tool.setdefault(call.get("name", "unknown"), []).append(float(call.get("duration_ms", 0.0)))
    by_llm: dict[str, list[float]] = {}
    for call in llm_calls:
        by_llm.setdefault(call.get("step_name", "llm"), []).append(float(call.get("duration_ms", 0.0)))
    return {
        "count": len(logs),
        "engines": sorted({l["engine"] for l in logs}),
        "first_sse_ms": {"avg": round(sum(first_sse) / len(first_sse), 2) if first_sse else 0.0, "p50": _percentile(first_sse, 50), "p95": _percentile(first_sse, 95)},
        "total_ms": {"avg": round(sum(total) / len(total), 2) if total else 0.0, "p50": _percentile(total, 50), "p95": _percentile(total, 95)},
        "llm_calls": {"count": len(llm_calls), "avg_ms": round(sum(float(c.get("duration_ms", 0.0)) for c in llm_calls) / len(llm_calls), 2) if llm_calls else 0.0},
        "tool_calls": {"count": len(tool_calls), "avg_ms": round(sum(float(c.get("duration_ms", 0.0)) for c in tool_calls) / len(tool_calls), 2) if tool_calls else 0.0},
        "by_tool_avg_ms": {name: round(sum(vals) / len(vals), 2) for name, vals in sorted(by_tool.items())},
        "by_llm_step_avg_ms": {name: round(sum(vals) / len(vals), 2) for name, vals in sorted(by_llm.items())},
    }


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()
