"""Pydantic API/tool schemas and SQLAlchemy ORM models for Twiggy Genie."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import (
    JSON,
    Boolean,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso_now() -> str:
    return utcnow().isoformat()


# ---------------------------------------------------------------------------
# SQLAlchemy ORM
# ---------------------------------------------------------------------------
class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    email: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(120), default="Guest")
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    diet: Mapped[str] = mapped_column(String(16), default="any")
    allergens: Mapped[list] = mapped_column(JSON, default=list)
    city: Mapped[str] = mapped_column(String(64), default="Bengaluru")
    address_label: Mapped[str] = mapped_column(String(255), default="")
    address_lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    address_lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    budget: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_eval: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[str] = mapped_column(String(40), default=iso_now)


class ChatSession(Base):
    __tablename__ = "chat_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True)
    title: Mapped[str] = mapped_column(String(200), default="New chat")
    state: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[str] = mapped_column(String(40), default=iso_now)
    updated_at: Mapped[str] = mapped_column(String(40), default=iso_now)


class ChatMessage(Base):
    __tablename__ = "chat_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(String(64), index=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True)
    role: Mapped[str] = mapped_column(String(16))
    content: Mapped[str] = mapped_column(Text, default="")
    meta: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[str] = mapped_column(String(40), default=iso_now)


class Cart(Base):
    __tablename__ = "carts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    restaurant_id: Mapped[str | None] = mapped_column(String(16), nullable=True)
    requires_high_value: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[str] = mapped_column(String(40), default=iso_now)


class CartItem(Base):
    __tablename__ = "cart_items"
    __table_args__ = (UniqueConstraint("cart_id", "dish_id", name="uq_cart_dish"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    cart_id: Mapped[str] = mapped_column(ForeignKey("carts.id"), index=True)
    dish_id: Mapped[str] = mapped_column(String(16))
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[str] = mapped_column(String(40), default=iso_now)


class Confirmation(Base):
    __tablename__ = "confirmations"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True)
    cart_hash: Mapped[str] = mapped_column(String(128))
    total: Mapped[int] = mapped_column(Integer, default=0)
    high_value: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[str] = mapped_column(String(40), default=iso_now)
    expires_at: Mapped[str] = mapped_column(String(40))
    used_at: Mapped[str | None] = mapped_column(String(40), nullable=True)
    order_id: Mapped[str | None] = mapped_column(String(40), nullable=True)


class Order(Base):
    __tablename__ = "orders"

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True)
    restaurant_id: Mapped[str] = mapped_column(String(16))
    restaurant_name: Mapped[str] = mapped_column(String(160), default="")
    status: Mapped[str] = mapped_column(String(32), default="PLACED")
    subtotal: Mapped[int] = mapped_column(Integer, default=0)
    total: Mapped[int] = mapped_column(Integer, default=0)
    eta_minutes: Mapped[int] = mapped_column(Integer, default=30)
    address: Mapped[dict] = mapped_column(JSON, default=dict)
    payment_method: Mapped[str] = mapped_column(String(32), default="cash_on_delivery")
    confirmation_id: Mapped[str] = mapped_column(String(80), default="")
    created_at: Mapped[str] = mapped_column(String(40), default=iso_now)
    updated_at: Mapped[str] = mapped_column(String(40), default=iso_now)
    cancelled_at: Mapped[str | None] = mapped_column(String(40), nullable=True)
    cancel_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)


class OrderItem(Base):
    __tablename__ = "order_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id"), index=True)
    dish_id: Mapped[str] = mapped_column(String(16))
    name: Mapped[str] = mapped_column(String(160))
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    unit_price: Mapped[int] = mapped_column(Integer, default=0)
    line_total: Mapped[int] = mapped_column(Integer, default=0)
    veg_type: Mapped[str] = mapped_column(String(16), default="veg")
    allergens: Mapped[list] = mapped_column(JSON, default=list)


class LatencyLog(Base):
    __tablename__ = "latency_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    request_id: Mapped[str] = mapped_column(String(64), index=True)
    session_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    engine: Mapped[str] = mapped_column(String(32), default="local")
    steps: Mapped[int] = mapped_column(Integer, default=0)
    t_first_sse_ms: Mapped[float] = mapped_column(Float, default=0.0)
    t_first_token_ms: Mapped[float] = mapped_column(Float, default=0.0)
    t_total_ms: Mapped[float] = mapped_column(Float, default=0.0)
    llm_calls: Mapped[list] = mapped_column(JSON, default=list)
    tool_calls: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[str] = mapped_column(String(40), default=iso_now)


# ---------------------------------------------------------------------------
# Pydantic API schemas
# ---------------------------------------------------------------------------
class RegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=6, max_length=128)
    name: str | None = None
    city: str | None = None
    diet: str | None = None
    allergens: list[str] | None = None


class LoginRequest(BaseModel):
    email: str
    password: str


class ProfileIn(BaseModel):
    name: str | None = None
    city: str | None = None
    diet: str | None = None
    allergens: list[str] | None = None
    budget: int | None = None
    address_label: str | None = None
    address_lat: float | None = None
    address_lng: float | None = None


class GuestRequest(BaseModel):
    name: str | None = None
    profile: ProfileIn | None = None


class EvalTokenRequest(BaseModel):
    user_id: str | None = None
    profile: ProfileIn | None = None


class UserOut(BaseModel):
    id: str
    email: str | None = None
    name: str
    diet: str
    allergens: list[str]
    city: str
    address_label: str = ""
    address_lat: float | None = None
    address_lng: float | None = None
    budget: int | None = None
    is_eval: bool = False


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    session_id: str | None = None
    source: Literal["user", "action"] = "user"


class ToolArgs(BaseModel):
    model_config = ConfigDict(extra="ignore")


class SearchRestaurantsArgs(ToolArgs):
    city: str | None = Field(default=None, description="City to search in (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune). Defaults to the user's city.")
    query: str | None = Field(default=None, description="Free-text match on restaurant name, cuisine or description.")
    cuisine: str | None = Field(default=None, description="Cuisine filter, e.g. Biryani, Chinese, South Indian, Desserts.")
    diet: str | None = Field(default=None, description="Diet filter: any, veg, jain or nonveg. Profile diet is always enforced.")
    allergens: list[str] | None = Field(default=None, description="Allergens to avoid, e.g. ['peanut']. Profile allergens are always enforced.")
    max_eta_minutes: int | None = Field(default=None, description="Maximum delivery ETA in minutes (prep + travel).")
    max_price: int | None = Field(default=None, description="Maximum dish price in rupees.")
    min_spice_level: int | None = Field(default=None, ge=1, le=5, description="Minimum per-dish spice level (1-5). Use 3 for spicy.")
    min_rating: float | None = Field(default=None, description="Minimum restaurant rating (0-5).")
    exclude_desserts: bool = Field(default=False, description="When true, exclude dessert dishes (use for meal searches like light lunch).")
    open_only: bool = Field(default=True, description="Only include restaurants that are currently open.")
    limit: int = Field(default=8, ge=1, le=50, description="Maximum number of restaurants to return.")


class GetMenuArgs(ToolArgs):
    restaurant_id: str = Field(description="Restaurant id, e.g. R001.")
    query: str | None = Field(default=None, description="Optional text match on dish name.")
    category: str | None = Field(default=None, description="Optional dish category filter (e.g. Biryani, Dosa, Dessert).")
    diet: str | None = Field(default=None, description="Diet filter: veg, jain, nonveg. Profile diet still applies.")
    allergens: list[str] | None = Field(default=None, description="Allergens to avoid. Profile allergens still apply.")
    max_price: int | None = Field(default=None, description="Maximum dish price in rupees.")
    veg_only: bool | None = Field(default=None, description="If true, return only vegetarian dishes.")
    jain_only: bool | None = Field(default=None, description="If true, return only Jain-friendly dishes.")
    safe_only: bool = Field(default=False, description="If true, hide dishes that conflict with the user's diet/allergens.")
    limit: int = Field(default=100, ge=1, le=200, description="Maximum number of dishes to return.")


class AddToCartArgs(ToolArgs):
    dish_id: str = Field(description="Dish id to add, e.g. D0001. Use quantity=0 to remove the dish.")
    quantity: int = Field(default=1, ge=0, le=50, description="Quantity to add (1-50). Use 0 to remove the dish from the cart.")
    restaurant_id: str | None = Field(default=None, description="Restaurant id (optional; inferred from the dish).")
    expected_dish_name: str | None = Field(default=None, description="Expected dish name for dish_id; if it mismatches, core returns DISH_MISMATCH without mutating the cart.")
    expected_restaurant_id: str | None = Field(default=None, description="Expected restaurant id for dish_id; if it mismatches, core returns DISH_MISMATCH without mutating the cart.")
    confirmed_high_value: bool = Field(default=False, description="Set true ONLY after the user explicitly confirms a cart total above Rs 2,000.")
    replace_cart: bool = Field(default=False, description="Set true to replace an existing cart from another restaurant.")


class ViewCartArgs(ToolArgs):
    pass


class PreviewOrderArgs(ToolArgs):
    payment_method: str = Field(default="cash_on_delivery", description="Payment method (mock): cash_on_delivery or upi.")


class PlaceOrderArgs(ToolArgs):
    confirmation_id: str = Field(description="Confirmation id returned by preview_order.")
    confirm_high_value: bool = Field(default=False, description="Set true ONLY after the user explicitly confirms a total above Rs 2,000 again.")
    payment_method: str | None = Field(default=None, description="Optional payment method override.")


class TrackOrderArgs(ToolArgs):
    order_id: str = Field(description="Order id returned by place_order, e.g. ORD-1A2B3C4D.")


class CancelOrderArgs(ToolArgs):
    order_id: str = Field(description="Order id to cancel.")
    reason: str | None = Field(default=None, description="Optional cancellation reason.")


# JSON schemas used both by the FastMCP tools and the OpenAI/local agent.
def _schema(model: type[BaseModel]) -> dict[str, Any]:
    schema = model.model_json_schema()
    schema.pop("title", None)
    return schema


TOOL_ARG_MODELS: dict[str, type[BaseModel]] = {
    "search_restaurants": SearchRestaurantsArgs,
    "get_menu": GetMenuArgs,
    "add_to_cart": AddToCartArgs,
    "view_cart": ViewCartArgs,
    "preview_order": PreviewOrderArgs,
    "place_order": PlaceOrderArgs,
    "track_order": TrackOrderArgs,
    "cancel_order": CancelOrderArgs,
}

TOOL_SCHEMAS: dict[str, dict[str, Any]] = {name: _schema(model) for name, model in TOOL_ARG_MODELS.items()}

TOOL_NAMES: list[str] = list(TOOL_ARG_MODELS.keys())


def validate_diet(value: str | None) -> str:
    if not value:
        return "any"
    v = value.strip().lower().replace("_", "").replace("-", "")
    mapping = {
        "any": "any", "all": "any", "none": "any", "omnivore": "any",
        "veg": "veg", "vegetarian": "veg", "pureveg": "veg",
        "eggetarian": "eggetarian", "egg": "eggetarian", "ovo": "eggetarian", "ovovegetarian": "eggetarian",
        "jain": "jain", "jainfood": "jain",
        "nonveg": "nonveg", "nonvegetarian": "nonveg", "meat": "nonveg", "anydiet": "any",
    }
    return mapping.get(v, "any")


def validate_allergens(values: list[str] | None) -> list[str]:
    if not values:
        return []
    mapping = {
        "peanut": "peanut", "peanuts": "peanut", "groundnut": "peanut",
        "tree_nut": "tree_nut", "treenut": "tree_nut", "treenuts": "tree_nut", "tree nut": "tree_nut", "nuts": "tree_nut", "nut": "tree_nut",
        "dairy": "dairy", "milk": "dairy", "lactose": "dairy",
        "gluten": "gluten", "wheat": "gluten",
        "soy": "soy", "soya": "soy", "soybean": "soy",
        "egg": "egg", "eggs": "egg",
        "shellfish": "shellfish", "shell fish": "shellfish", "seafood": "shellfish", "crustacean": "shellfish",
    }
    out: list[str] = []
    for raw in values:
        key = str(raw).strip().lower()
        norm = mapping.get(key, key)
        if norm and norm not in out:
            out.append(norm)
    return out


Model = BaseModel  # re-export convenience
