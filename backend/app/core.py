"""Commerce core: cart, guardrails, confirmation ids and the order simulator.

Pure Python + SQLite. No LLM calls live in this module; the agent and the MCP
tools both call these methods so the same guardrails apply everywhere.
"""
from __future__ import annotations

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable

from sqlalchemy import select

from . import filters as flt
from .models import (
    Cart,
    CartItem,
    Confirmation,
    Order,
    OrderItem,
    User,
    iso_now,
    utcnow,
    validate_allergens,
    validate_diet,
)
from .seed import SeedData, get_seed
from .store import (
    CONFIRMATION_TTL_SECONDS,
    HIGH_VALUE_LIMIT,
    ORDER_STEP_SECONDS,
    db_session,
    get_user,
)

ORDER_FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]
# Cumulative step thresholds for each status (in units of ORDER_STEP_SECONDS).
ORDER_STEP_THRESHOLDS = {"PLACED": 0, "ACCEPTED": 1, "PREPARING": 2, "OUT_FOR_DELIVERY": 4, "DELIVERED": 6}
DESSERT_FAMILIES = flt.DESSERT_FAMILIES


def _error(code: str, message: str, **extra: Any) -> dict[str, Any]:
    return {"ok": False, "error": code, "message": message, **extra}


def _parse_iso(value: str) -> datetime:
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _norm_dish_name(value: str | None) -> str:
    return " ".join(str(value or "").strip().lower().split())


def _dish_name_matches(expected: str, actual: str) -> bool:
    exp = _norm_dish_name(expected)
    act = _norm_dish_name(actual)
    if not exp:
        return True
    if exp == act:
        return True
    # Allow matching the base dish family only when the caller did not specify a variant suffix.
    if "(" not in exp and _norm_dish_name(flt.dish_family(actual)) == exp:
        return True
    return False


class CommerceCore:
    def __init__(self, seed: SeedData | None = None):
        self.seed = seed or get_seed()

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------
    def _empty_cart_dict(self) -> dict[str, Any]:
        return {
            "cart_id": None,
            "restaurant_id": None,
            "restaurant_name": None,
            "city": None,
            "items": [],
            "item_count": 0,
            "distinct_items": 0,
            "subtotal": 0,
            "total": 0,
            "currency": "INR",
            "requires_extra_confirmation": False,
            "high_value": False,
        }

    def _build_cart(self, db, user_id: str) -> tuple[Cart | None, dict[str, Any]]:
        cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
        if not cart:
            return None, self._empty_cart_dict()
        rows = list(db.scalars(select(CartItem).where(CartItem.cart_id == cart.id).order_by(CartItem.id)))
        items: list[dict[str, Any]] = []
        subtotal = 0
        for row in rows:
            dish = self.seed.dish(row.dish_id)
            if not dish:
                continue
            line_total = int(dish["price"]) * int(row.quantity)
            subtotal += line_total
            items.append(
                {
                    "dish_id": dish["id"],
                    "name": dish["name"],
                    "family": flt.dish_family(dish["name"]),
                    "quantity": int(row.quantity),
                    "qty": int(row.quantity),
                    "unit_price": int(dish["price"]),
                    "price": int(dish["price"]),
                    "line_total": line_total,
                    "veg_type": dish["veg_type"],
                    "jain_friendly": bool(dish["jain_friendly"]),
                    "allergens": list(dish["allergens"]),
                    "prep_minutes": int(dish["prep_minutes"]),
                    "restaurant_id": dish["restaurant_id"],
                }
            )
        rest = self.seed.restaurant(cart.restaurant_id) if cart.restaurant_id else None
        high_value = bool(cart.requires_high_value) or subtotal > HIGH_VALUE_LIMIT
        data = {
            "cart_id": cart.id,
            "restaurant_id": cart.restaurant_id,
            "restaurant_name": rest["name"] if rest else None,
            "is_open": bool(rest.get("is_open", False)) if rest else False,
            "city": rest["city"] if rest else None,
            "items": items,
            "item_count": sum(i["quantity"] for i in items),
            "distinct_items": len(items),
            "subtotal": subtotal,
            "total": subtotal,
            "currency": "INR",
            "requires_extra_confirmation": high_value,
            "high_value": high_value,
        }
        return cart, data

    @staticmethod
    def _cart_hash(user_id: str, cart: dict[str, Any]) -> str:
        payload = {
            "user_id": user_id,
            "restaurant_id": cart.get("restaurant_id"),
            "items": sorted(
                [(i["dish_id"], int(i["quantity"]), int(i["unit_price"])) for i in cart.get("items", [])]
            ),
            "total": int(cart.get("total", 0)),
        }
        raw = json.dumps(payload, separators=(",", ":"), sort_keys=True)
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    def _cart_response(self, base: dict[str, Any]) -> dict[str, Any]:
        """Return a response that exposes cart fields both at top-level and under 'cart'."""
        cart = base["cart"] if "cart" in base and isinstance(base.get("cart"), dict) else base
        out = {"ok": True, **base}
        if "cart" not in out:
            out["cart"] = cart
        # convenience top-level copies
        for key in ("restaurant_id", "restaurant_name", "items", "item_count", "total", "requires_extra_confirmation"):
            if key in cart and key not in out:
                out[key] = cart[key]
        return out

    def _combined_constraints(self, user: User | None, diet: str | None, allergens: Iterable[str] | None) -> tuple[str, list[str]]:
        pd = validate_diet(user.diet) if user else "any"
        req = validate_diet(diet) if diet else "any"
        if pd == "jain" or req == "jain":
            eff = "jain"
        elif pd == "veg" or req == "veg":
            eff = "veg"
        elif pd == "eggetarian" or req == "eggetarian":
            eff = "eggetarian"
        else:
            eff = "any"
        alls = validate_allergens(list(user.allergens or []) if user else [])
        for item in validate_allergens(list(allergens or [])):
            if item not in alls:
                alls.append(item)
        return eff, alls

    def _validate_cart_items(self, user: User, cart: dict[str, Any]) -> dict[str, Any] | None:
        if not cart.get("items"):
            return _error("CART_EMPTY", "Your cart is empty. Add a dish before checking out.")
        rest = self.seed.restaurant(cart.get("restaurant_id") or "")
        if not rest:
            return _error("RESTAURANT_NOT_FOUND", "The restaurant for this cart could not be found.")
        if not rest.get("is_open", True):
            return _error(
                "RESTAURANT_CLOSED",
                f"{rest['name']} ({rest['id']}) is currently closed and cannot take orders.",
                restaurant_id=rest["id"],
            )
        for item in cart["items"]:
            dish = self.seed.dish(item["dish_id"])
            if not dish:
                return _error("DISH_NOT_FOUND", f"Dish {item['dish_id']} is no longer on the menu.")
            conflicts = flt.dish_conflicts(dish, user.diet, user.allergens)
            if conflicts:
                return _error(
                    "UNSAFE_ITEM",
                    f"{dish['name']} ({dish['id']}) is not safe for your profile: {'; '.join(conflicts)}. Remove it from the cart.",
                    dish_id=dish["id"],
                    reasons=conflicts,
                )
        return None

    def _user_address(self, user: User) -> dict[str, Any]:
        center = flt.city_center(user.city)
        lat = user.address_lat if user.address_lat is not None else center["lat"]
        lng = user.address_lng if user.address_lng is not None else center["lng"]
        return {
            "label": user.address_label or center["label"],
            "city": flt.normalize_city(user.city) or center["city"],
            "lat": lat,
            "lng": lng,
        }

    # ------------------------------------------------------------------
    # Catalogue: search_restaurants & get_menu
    # ------------------------------------------------------------------
    def search_restaurants(
        self,
        user_id: str,
        *,
        city: str | None = None,
        query: str | None = None,
        cuisine: str | None = None,
        diet: str | None = None,
        allergens: list[str] | None = None,
        max_eta_minutes: int | None = None,
        max_price: int | None = None,
        min_spice_level: int | None = None,
        min_rating: float | None = None,
        exclude_desserts: bool = False,
        open_only: bool = True,
        limit: int = 8,
    ) -> dict[str, Any]:
        user = get_user(user_id)
        if not user:
            return _error("USER_NOT_FOUND", "User not found.")
        search_city = flt.normalize_city(city) or flt.normalize_city(user.city) or "Bengaluru"
        # Use the user's saved address when searching their own city, otherwise the city centre.
        same_city = (flt.normalize_city(user.city) or "").lower() == search_city.lower()
        if same_city and user.address_lat is not None and user.address_lng is not None:
            lat, lng = user.address_lat, user.address_lng
        else:
            center = flt.city_center(search_city)
            lat, lng = center["lat"], center["lng"]
        results = flt.search_restaurants_list(
            self.seed.restaurants,
            self.seed.dishes,
            city=search_city,
            query=query,
            cuisine=cuisine,
            diet=diet,
            allergens=allergens,
            max_eta_minutes=max_eta_minutes,
            max_price=max_price,
            min_spice_level=min_spice_level,
            min_rating=min_rating,
            exclude_desserts=exclude_desserts,
            open_only=open_only,
            lat=lat,
            lng=lng,
            limit=limit,
            profile_diet=user.diet,
            profile_allergens=user.allergens,
        )
        eff_diet, eff_allergens = flt._effective_constraints(
            diet=diet,
            allergens=allergens,
            profile_diet=user.diet,
            profile_allergens=user.allergens,
        )
        relaxed_constraint: str | None = None
        relaxation_note: str | None = None
        effective_exclude_desserts = bool(exclude_desserts)
        # If meal-only search yields 0 places, keep diet/allergens STRICT and allow Jain/safe desserts clearly labelled.
        if effective_exclude_desserts and not results:
            fallback_results = flt.search_restaurants_list(
                self.seed.restaurants,
                self.seed.dishes,
                city=search_city,
                query=query,
                cuisine=cuisine,
                diet=diet,
                allergens=allergens,
                max_eta_minutes=max_eta_minutes,
                max_price=max_price,
                min_spice_level=min_spice_level,
                min_rating=min_rating,
                exclude_desserts=False,
                open_only=open_only,
                lat=lat,
                lng=lng,
                limit=limit,
                profile_diet=user.diet,
                profile_allergens=user.allergens,
            )
            if fallback_results:
                results = fallback_results
                effective_exclude_desserts = False
                relaxed_constraint = "no desserts"
                relaxation_note = (
                    f"No meal-only options matched; relaxed no desserts while keeping "
                    f"{flt.DIET_LABELS.get(eff_diet, eff_diet)} and allergen filters strict."
                )

        applied_constraints: list[str] = []
        if eff_diet and eff_diet != "any":
            applied_constraints.append(flt.DIET_LABELS.get(eff_diet, eff_diet))
        for a in eff_allergens:
            applied_constraints.append(f"no {a.replace('_', ' ')}")
        if cuisine:
            applied_constraints.append(cuisine)
        if effective_exclude_desserts:
            applied_constraints.append("no desserts")
        if min_spice_level is not None:
            applied_constraints.append(f"spice ≥ {int(min_spice_level)}/5")
        if max_price is not None:
            applied_constraints.append(f"under ₹{int(max_price)}")
        if max_eta_minutes is not None:
            applied_constraints.append(f"ETA ≤ {int(max_eta_minutes)} min")
        if min_rating is not None:
            applied_constraints.append(f"rating ≥ {float(min_rating):.1f}")

        if results and len(results) < 3 and (eff_diet == "jain" or effective_exclude_desserts) and not relaxation_note:
            kept_label = ", ".join(applied_constraints) if applied_constraints else "your filters"
            relaxation_note = (
                f"Fewer than 3 places qualified under {kept_label} — showing {len(results)}."
            )

        nearest_alternative: dict[str, Any] | None = None
        if not results:
            relax_checks = [
                ("ETA", dict(max_eta_minutes=None, max_price=max_price, min_spice_level=min_spice_level)),
                ("spice level", dict(max_eta_minutes=max_eta_minutes, max_price=max_price, min_spice_level=None)),
                ("budget", dict(max_eta_minutes=max_eta_minutes, max_price=None, min_spice_level=min_spice_level)),
            ]
            for label, overrides in relax_checks:
                if (
                    (label == "ETA" and max_eta_minutes is None)
                    or (label == "spice level" and min_spice_level is None)
                    or (label == "budget" and max_price is None)
                ):
                    continue
                relaxed_hits = flt.search_restaurants_list(
                    self.seed.restaurants,
                    self.seed.dishes,
                    city=search_city,
                    query=query,
                    cuisine=cuisine,
                    diet=diet,
                    allergens=allergens,
                    min_rating=min_rating,
                    exclude_desserts=exclude_desserts,
                    open_only=open_only,
                    lat=lat,
                    lng=lng,
                    limit=1,
                    profile_diet=user.diet,
                    profile_allergens=user.allergens,
                    **overrides,
                )
                if relaxed_hits:
                    relaxed_constraint = label
                    relaxation_note = f"No exact matches — relaxing {label} finds safe options."
                    td = (relaxed_hits[0].get("top_dishes") or [None])[0]
                    if td:
                        nearest_alternative = {
                            "dish_id": td["dish_id"],
                            "dish_name": td["name"],
                            "price": td["price"],
                            "veg_type": td.get("veg_type"),
                            "spice_level": td.get("spice_level"),
                            "restaurant_id": relaxed_hits[0]["id"],
                            "restaurant_name": relaxed_hits[0]["name"],
                            "eta_minutes": td["eta_minutes"],
                        }
                    break

            if nearest_alternative is None:
                best_alt: tuple[int, int, float, dict[str, Any], dict[str, Any]] | None = None
                for rest in self.seed.restaurants:
                    if (rest.get("city") or "").lower() != search_city.lower():
                        continue
                    if open_only and not rest.get("is_open", True):
                        continue
                    for dish in self.seed.dishes_by_restaurant.get(rest["id"], []):
                        if not flt.dish_safe(dish, eff_diet, eff_allergens):
                            continue
                        eta = flt.dish_eta(dish, rest, lat, lng)
                        cand = (int(dish["price"]), eta, -float(dish.get("rating") or 0), dish, rest)
                        if best_alt is None or cand[:3] < best_alt[:3]:
                            best_alt = cand
                if best_alt is not None:
                    price, eta, _, dish, rest = best_alt
                    nearest_alternative = {
                        "dish_id": dish["id"],
                        "dish_name": dish["name"],
                        "price": price,
                        "veg_type": dish.get("veg_type"),
                        "spice_level": int(dish.get("spice_level") or 0),
                        "restaurant_id": rest["id"],
                        "restaurant_name": rest["name"],
                        "eta_minutes": eta,
                    }

        summary = flt.summarize_search_results(
            results,
            city=search_city,
            applied_constraints=applied_constraints,
            relaxation_note=relaxation_note,
        )
        out: dict[str, Any] = {
            "ok": True,
            "city": search_city,
            "count": len(results),
            "restaurants": results,
            "applied_constraints": applied_constraints,
            "summary": summary,
            "message": summary
            if results
            else (
                f"No open restaurants matched in {search_city}"
                + (f" — relaxing {relaxed_constraint} finds safe options." if relaxed_constraint else ".")
                + (
                    f" Cheapest safe dish available: ₹{nearest_alternative['price']} "
                    f"({nearest_alternative['dish_name']} at {nearest_alternative['restaurant_name']})."
                    if nearest_alternative
                    else ""
                )
            ),
        }
        if relaxed_constraint is not None:
            out["relaxed_constraint"] = relaxed_constraint
        if relaxation_note is not None:
            out["relaxation_note"] = relaxation_note
        if nearest_alternative is not None:
            out["nearest_alternative"] = nearest_alternative
        return out

    def get_menu(
        self,
        user_id: str | None,
        restaurant_id: str,
        *,
        query: str | None = None,
        category: str | None = None,
        diet: str | None = None,
        allergens: list[str] | None = None,
        max_price: int | None = None,
        veg_only: bool | None = None,
        jain_only: bool | None = None,
        safe_only: bool = False,
        limit: int = 100,
    ) -> dict[str, Any]:
        rid = (restaurant_id or "").strip().upper()
        rest = self.seed.restaurant(rid)
        if not rest:
            return _error("RESTAURANT_NOT_FOUND", f"Restaurant {restaurant_id!r} was not found.")
        user = get_user(user_id) if user_id else None
        addr = self._user_address(user) if user else None
        lat = addr["lat"] if addr else flt.city_center(rest["city"])["lat"]
        lng = addr["lng"] if addr else flt.city_center(rest["city"])["lng"]
        if user and (flt.normalize_city(user.city) or "").lower() != (flt.normalize_city(rest["city"]) or "").lower():
            center = flt.city_center(rest["city"])
            lat, lng = center["lat"], center["lng"]

        profile_diet = validate_diet(user.diet) if user else "any"
        profile_allergens = validate_allergens(list(user.allergens or [])) if user else []
        eff_diet, eff_allergens = self._combined_constraints(user, diet, allergens)

        has_filter = any(
            [
                query,
                category,
                diet,
                allergens,
                max_price is not None,
                veg_only,
                jain_only,
                safe_only,
            ]
        )
        q_tokens = [t for t in (query or "").lower().split() if t]
        category_l = (category or "").strip().lower()

        dishes: list[dict[str, Any]] = []
        for dish in self.seed.menu(rid):
            name_l = dish["name"].lower()
            family = flt.dish_family(dish["name"])
            if query and not all(tok in name_l for tok in q_tokens):
                continue
            if category_l:
                matches_cat = category_l in name_l or category_l in family.lower()
                if category_l in ("dessert", "desserts", "sweet", "sweets"):
                    matches_cat = matches_cat or family in DESSERT_FAMILIES
                if not matches_cat:
                    continue
            if has_filter:
                if not flt.dish_safe(dish, eff_diet, eff_allergens):
                    continue
                if veg_only and dish["veg_type"] != "veg":
                    continue
                if jain_only and not (dish["jain_friendly"] and dish["veg_type"] == "veg"):
                    continue
                if max_price is not None and int(dish["price"]) > int(max_price):
                    continue
            pub = flt.dish_public(
                dish,
                rest,
                lat=lat,
                lng=lng,
                diet=profile_diet,
                allergens=profile_allergens,
            )
            dishes.append(pub)
            if len(dishes) >= max(1, int(limit or 100)):
                break
        rest_pub = flt.restaurant_public(rest)
        travel_min = flt.delivery_minutes(rest, lat, lng)
        rest_pub["travel_minutes"] = travel_min
        rest_pub["eta_minutes"] = min(d["eta_minutes"] for d in dishes) if dishes else travel_min
        return {
            "ok": True,
            "restaurant": rest_pub,
            "count": len(dishes),
            "dishes": dishes,
            "menu": dishes,
            "message": f"{rest['name']} ({rest['id']}) has {len(dishes)} dish(es) matching your filters.",
        }

    def list_restaurants(self, city: str | None = None) -> list[dict[str, Any]]:
        rest = self.seed.restaurants
        if city:
            canonical = flt.normalize_city(city)
            rest = [r for r in rest if r["city"].lower() == (canonical or city).lower()]
        return [flt.restaurant_public(r) for r in rest]

    def get_restaurant(self, restaurant_id: str) -> dict[str, Any] | None:
        rest = self.seed.restaurant(restaurant_id)
        return flt.restaurant_public(rest) if rest else None

    # ------------------------------------------------------------------
    # Cart + add_to_cart guardrails
    # ------------------------------------------------------------------
    def view_cart(self, user_id: str) -> dict[str, Any]:
        user = get_user(user_id)
        if not user:
            return _error("USER_NOT_FOUND", "User not found.")
        with db_session() as db:
            _, cart = self._build_cart(db, user_id)
        return self._cart_response({"cart": cart})

    def clear_cart(self, user_id: str) -> dict[str, Any]:
        user = get_user(user_id)
        if not user:
            return _error("USER_NOT_FOUND", "User not found.")
        with db_session() as db:
            cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
            if cart:
                for item in list(db.scalars(select(CartItem).where(CartItem.cart_id == cart.id))):
                    db.delete(item)
                cart.restaurant_id = None
                cart.requires_high_value = False
                cart.updated_at = iso_now()
        return self.view_cart(user_id)

    def add_to_cart(
        self,
        user_id: str,
        dish_id: str,
        quantity: int = 1,
        *,
        restaurant_id: str | None = None,
        expected_dish_name: str | None = None,
        expected_restaurant_id: str | None = None,
        confirmed_high_value: bool = False,
        replace_cart: bool = False,
    ) -> dict[str, Any]:
        user = get_user(user_id)
        if not user:
            return _error("USER_NOT_FOUND", "User not found.")
        try:
            quantity = int(quantity)
        except (TypeError, ValueError):
            return _error("INVALID_QUANTITY", "Quantity must be an integer between 0 and 50.")
        if quantity < 0 or quantity > 50:
            return _error("INVALID_QUANTITY", "Quantity must be between 0 and 50.")

        dish = self.seed.dish(str(dish_id))
        if not dish:
            return _error("DISH_NOT_FOUND", f"Dish {dish_id!r} was not found.")
        rest = self.seed.restaurant(dish["restaurant_id"])
        if not rest:
            return _error("RESTAURANT_NOT_FOUND", f"Restaurant for dish {dish['id']} was not found.")
        if restaurant_id and restaurant_id.strip().upper() != rest["id"]:
            return _error(
                "DISH_RESTAURANT_MISMATCH",
                f"Dish {dish['id']} ({dish['name']}) belongs to {rest['name']} ({rest['id']}), not {restaurant_id}.",
                dish_id=dish["id"],
                actual_restaurant_id=rest["id"],
                actual_restaurant_name=rest["name"],
            )
        if expected_restaurant_id and expected_restaurant_id.strip().upper() != rest["id"]:
            return _error(
                "DISH_MISMATCH",
                f"Dish {dish['id']} ({dish['name']}) belongs to {rest['name']}, not restaurant {expected_restaurant_id}. Cart was not changed.",
                dish_id=dish["id"],
                expected_restaurant_id=expected_restaurant_id,
                actual_dish_name=dish["name"],
                actual_restaurant_id=rest["id"],
                actual_restaurant_name=rest["name"],
            )
        if expected_dish_name and not _dish_name_matches(expected_dish_name, dish["name"]):
            return _error(
                "DISH_MISMATCH",
                f"Dish {dish['id']} is {dish['name']} at {rest['name']}, not {expected_dish_name}. Cart was not changed.",
                dish_id=dish["id"],
                expected_dish_name=expected_dish_name,
                actual_dish_name=dish["name"],
                actual_restaurant_id=rest["id"],
                actual_restaurant_name=rest["name"],
            )

        # Removing an item (quantity 0) is always allowed.
        if quantity == 0:
            with db_session() as db:
                cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
                if cart:
                    row = db.scalar(
                        select(CartItem).where(CartItem.cart_id == cart.id, CartItem.dish_id == dish["id"])
                    )
                    if row:
                        db.delete(row)
                        db.flush()
                    remaining = list(db.scalars(select(CartItem).where(CartItem.cart_id == cart.id)))
                    if not remaining:
                        cart.restaurant_id = None
                        cart.requires_high_value = False
                    else:
                        total_now = sum(
                            int(self.seed.dish(r.dish_id)["price"]) * int(r.quantity)
                            for r in remaining
                            if self.seed.dish(r.dish_id)
                        )
                        cart.requires_high_value = total_now > HIGH_VALUE_LIMIT
                    cart.updated_at = iso_now()
                _, cart_data = self._build_cart(db, user_id)
            return self._cart_response({"cart": cart_data, "removed": {"dish_id": dish["id"], "name": dish["name"]}})

        can_add, _, conflicts = flt.evaluate_dish_addability(
            dish, rest, diet=user.diet, allergens=user.allergens
        )
        if not can_add:
            if not rest.get("is_open", True):
                return _error(
                    "RESTAURANT_CLOSED",
                    f"{rest['name']} ({rest['id']}) is currently closed and cannot take orders.",
                    restaurant_id=rest["id"],
                )
            return _error(
                "UNSAFE_ITEM",
                f"I can't add {dish['name']} ({dish['id']}) to your cart: it is not safe for your profile ({'; '.join(conflicts)}).",
                dish_id=dish["id"],
                reasons=conflicts,
                diet=user.diet,
                allergens=list(user.allergens or []),
            )

        with db_session() as db:
            cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
            existing_items: dict[str, int] = {}
            if cart:
                for row in db.scalars(select(CartItem).where(CartItem.cart_id == cart.id)):
                    existing_items[row.dish_id] = int(row.quantity)

            if cart and cart.restaurant_id and cart.restaurant_id != rest["id"] and existing_items:
                if not replace_cart:
                    old_rest = self.seed.restaurant(cart.restaurant_id)
                    old_name = old_rest["name"] if old_rest else cart.restaurant_id
                    return _error(
                        "CART_RESTAURANT_MISMATCH",
                        f"Your cart already has items from {old_name} ({cart.restaurant_id}). "
                        f"Clear the cart or retry with replace_cart=true to switch to {rest['name']} ({rest['id']}).",
                        current_restaurant_id=cart.restaurant_id,
                        current_restaurant_name=old_name,
                        requested_restaurant_id=rest["id"],
                        requested_restaurant_name=rest["name"],
                        requested_dish_id=dish["id"],
                        requested_dish_name=dish["name"],
                        requested_quantity=quantity,
                    )
                existing_items = {}
                for row in list(db.scalars(select(CartItem).where(CartItem.cart_id == cart.id))):
                    db.delete(row)
                db.flush()
                cart.restaurant_id = rest["id"]
                cart.requires_high_value = False

            new_qty = existing_items.get(dish["id"], 0) + quantity
            if new_qty > 50:
                return _error("INVALID_QUANTITY", "You can order at most 50 units of a dish.")

            tentative = dict(existing_items)
            tentative[dish["id"]] = new_qty
            tentative_total = 0
            for did, qty in tentative.items():
                d = self.seed.dish(did)
                if d:
                    tentative_total += int(d["price"]) * int(qty)

            if tentative_total > HIGH_VALUE_LIMIT and not confirmed_high_value:
                return _error(
                    "HIGH_VALUE_CONFIRMATION_REQUIRED",
                    f"Cart total would be ₹{tentative_total:,}, which is above the ₹{HIGH_VALUE_LIMIT:,} guardrail. "
                    "Ask the user to confirm this high-value order, then retry with confirmed_high_value=true.",
                    total=tentative_total,
                    limit=HIGH_VALUE_LIMIT,
                    requires_confirmation=True,
                    dish_id=dish["id"],
                    quantity=quantity,
                )

            if not cart:
                cart = Cart(
                    id=f"cart-{secrets.token_hex(8)}",
                    user_id=user_id,
                    restaurant_id=rest["id"],
                    requires_high_value=False,
                    updated_at=iso_now(),
                )
                db.add(cart)
                db.flush()
            cart.restaurant_id = rest["id"]
            cart.requires_high_value = tentative_total > HIGH_VALUE_LIMIT
            cart.updated_at = iso_now()

            row = db.scalar(select(CartItem).where(CartItem.cart_id == cart.id, CartItem.dish_id == dish["id"]))
            if row:
                row.quantity = new_qty
                row.updated_at = iso_now()
            else:
                db.add(
                    CartItem(
                        cart_id=cart.id,
                        dish_id=dish["id"],
                        quantity=new_qty,
                        updated_at=iso_now(),
                    )
                )
            db.flush()
            _, cart_data = self._build_cart(db, user_id)

            result = self._cart_response(
                {
                    "cart": cart_data,
                    "added": {
                        "dish_id": dish["id"],
                        "name": dish["name"],
                        "quantity": quantity,
                        "unit_price": int(dish["price"]),
                        "line_total": int(dish["price"]) * quantity,
                        "restaurant_id": rest["id"],
                        "restaurant_name": rest["name"],
                    },
                    "high_value_confirmed": tentative_total > HIGH_VALUE_LIMIT,
                    "message": f"Added {quantity} × {dish['name']} ({dish['id']}) from {rest['name']}. Cart total is ₹{cart_data['total']:,}.",
                }
            )
            return result

    # ------------------------------------------------------------------
    # preview_order + confirmations
    # ------------------------------------------------------------------
    def _mint_confirmation(self, user_id: str, cart: dict[str, Any]) -> tuple[str, str, str]:
        now = utcnow()
        expires = now + timedelta(seconds=CONFIRMATION_TTL_SECONDS)
        confirmation_id = f"cfm_{secrets.token_urlsafe(18)}"
        cart_hash = self._cart_hash(user_id, cart)
        high_value = int(cart["total"]) > HIGH_VALUE_LIMIT
        with db_session() as db:
            db.add(
                Confirmation(
                    id=confirmation_id,
                    user_id=user_id,
                    cart_hash=cart_hash,
                    total=int(cart["total"]),
                    high_value=high_value,
                    created_at=now.isoformat(),
                    expires_at=expires.isoformat(),
                    used_at=None,
                    order_id=None,
                )
            )
        return confirmation_id, expires.isoformat(), cart_hash

    def preview_order(self, user_id: str, *, payment_method: str = "cash_on_delivery") -> dict[str, Any]:
        user = get_user(user_id)
        if not user:
            return _error("USER_NOT_FOUND", "User not found.")
        with db_session() as db:
            _, cart = self._build_cart(db, user_id)
        if not cart["items"]:
            return _error("CART_EMPTY", "Your cart is empty. Add a dish before checking out.")
        invalid = self._validate_cart_items(user, cart)
        if invalid:
            return invalid
        rest = self.seed.restaurant(cart["restaurant_id"])
        address = self._user_address(user)
        travel = flt.delivery_minutes(rest, address["lat"], address["lng"])
        max_prep = max(int(i["prep_minutes"]) for i in cart["items"])
        eta_minutes = travel + max_prep
        total = int(cart["total"])
        high_value = total > HIGH_VALUE_LIMIT or bool(cart.get("requires_extra_confirmation"))
        confirmation_id, expires_at, cart_hash = self._mint_confirmation(user_id, cart)
        payment_method = (payment_method or "cash_on_delivery").strip().lower()
        if payment_method not in ("cash_on_delivery", "upi", "card", "mock"):
            payment_method = "cash_on_delivery"

        preview = {
            "restaurant_id": rest["id"],
            "restaurant_name": rest["name"],
            "restaurant_cuisine": rest["cuisine"],
            "items": cart["items"],
            "item_count": cart["item_count"],
            "subtotal": total,
            "delivery_fee": 0,
            "total": total,
            "currency": "INR",
            "eta_minutes": eta_minutes,
            "address": address,
            "payment_method": payment_method,
            "requires_extra_confirmation": high_value,
            "high_value": high_value,
            "price_breakdown": f"₹{total:,} total (free delivery, taxes included)",
        }
        if high_value:
            instruction = (
                f"Total ₹{total:,} is above ₹{HIGH_VALUE_LIMIT:,}. Ask the user to explicitly confirm the high-value "
                "order again; only then call place_order with confirm_high_value=true."
            )
        else:
            instruction = (
                "Show this summary and ask the user to confirm. Only call place_order with this confirmation_id after "
                "the user explicitly says yes."
            )
        return {
            "ok": True,
            "confirmation_id": confirmation_id,
            "expires_at": expires_at,
            "expires_in_seconds": CONFIRMATION_TTL_SECONDS,
            "requires_extra_confirmation": high_value,
            "requires_high_value_confirmation": high_value,
            "high_value": high_value,
            "total": total,
            "eta_minutes": eta_minutes,
            "item_count": cart["item_count"],
            "items": cart["items"],
            "restaurant_id": rest["id"],
            "restaurant_name": rest["name"],
            "payment_method": payment_method,
            "preview": preview,
            "cart_hash": cart_hash[:16],
            "message": instruction,
        }

    # ------------------------------------------------------------------
    # place_order
    # ------------------------------------------------------------------
    def place_order(
        self,
        user_id: str,
        confirmation_id: str,
        *,
        confirm_high_value: bool = False,
        payment_method: str | None = None,
    ) -> dict[str, Any]:
        user = get_user(user_id)
        if not user:
            return _error("USER_NOT_FOUND", "User not found.")
        cid = (confirmation_id or "").strip()
        if not cid:
            return _error("CONFIRMATION_REQUIRED", "A confirmation_id from preview_order is required to place an order.")
        with db_session() as db:
            conf = db.get(Confirmation, cid)
            if not conf or conf.user_id != user_id:
                return _error("CONFIRMATION_NOT_FOUND", "Confirmation id not found for this user. Call preview_order first.")
            if conf.used_at:
                return _error(
                    "CONFIRMATION_USED",
                    "This confirmation id has already been used. Each confirmation is valid for one order only; call preview_order again.",
                    order_id=conf.order_id,
                )
            now = utcnow()
            expires = _parse_iso(conf.expires_at)
            if now > expires:
                return _error(
                    "CONFIRMATION_EXPIRED",
                    f"This confirmation id expired at {conf.expires_at} (valid for {CONFIRMATION_TTL_SECONDS // 60} minutes). Call preview_order again.",
                    expires_at=conf.expires_at,
                )
            _, cart = self._build_cart(db, user_id)
            if not cart["items"]:
                return _error("CONFIRMATION_MISMATCH", "Your cart is empty; this confirmation no longer matches. Call preview_order again.")
            current_hash = self._cart_hash(user_id, cart)
            if current_hash != conf.cart_hash:
                return _error(
                    "CONFIRMATION_MISMATCH",
                    "Your cart changed after the preview was created. Call preview_order again for a fresh confirmation id.",
                )
            invalid = self._validate_cart_items(user, cart)
            if invalid:
                return invalid
            total = int(cart["total"])
            needs_high_value = total > HIGH_VALUE_LIMIT or bool(conf.high_value)
            if needs_high_value and not confirm_high_value:
                return _error(
                    "HIGH_VALUE_CONFIRMATION_REQUIRED",
                    f"Total ₹{total:,} exceeds the ₹{HIGH_VALUE_LIMIT:,} guardrail. Ask the user to explicitly confirm "
                    "again, then retry place_order with confirm_high_value=true and the same confirmation_id.",
                    total=total,
                    limit=HIGH_VALUE_LIMIT,
                    confirmation_id=cid,
                    requires_confirmation=True,
                )
            rest = self.seed.restaurant(cart["restaurant_id"])
            address = self._user_address(user)
            travel = flt.delivery_minutes(rest, address["lat"], address["lng"])
            max_prep = max(int(i["prep_minutes"]) for i in cart["items"])
            eta_minutes = travel + max_prep
            payment_method = (payment_method or "cash_on_delivery").strip().lower()
            if payment_method not in ("cash_on_delivery", "upi", "card", "mock"):
                payment_method = "cash_on_delivery"

            order_id = ""
            for _ in range(5):
                candidate = f"ORD-{secrets.token_hex(4).upper()}"
                if not db.get(Order, candidate):
                    order_id = candidate
                    break
            if not order_id:
                order_id = f"ORD-{secrets.token_hex(6).upper()}"

            order = Order(
                id=order_id,
                user_id=user_id,
                restaurant_id=rest["id"],
                restaurant_name=rest["name"],
                status="placed",
                subtotal=total,
                total=total,
                eta_minutes=eta_minutes,
                address=address,
                payment_method=payment_method,
                confirmation_id=cid,
                created_at=now.isoformat(),
                updated_at=now.isoformat(),
            )
            db.add(order)
            db.flush()
            for item in cart["items"]:
                dish = self.seed.dish(item["dish_id"])
                db.add(
                    OrderItem(
                        order_id=order_id,
                        dish_id=item["dish_id"],
                        name=item["name"],
                        quantity=int(item["quantity"]),
                        unit_price=int(item["unit_price"]),
                        line_total=int(item["line_total"]),
                        veg_type=dish["veg_type"] if dish else "veg",
                        allergens=list(dish["allergens"]) if dish else [],
                    )
                )
            conf.used_at = now.isoformat()
            conf.order_id = order_id

            cart_row = db.scalar(select(Cart).where(Cart.user_id == user_id))
            if cart_row:
                for row in list(db.scalars(select(CartItem).where(CartItem.cart_id == cart_row.id))):
                    db.delete(row)
                cart_row.restaurant_id = None
                cart_row.requires_high_value = False
                cart_row.updated_at = now.isoformat()
            db.flush()

        order_data = self._load_order_public(user_id, order_id)
        return {
            "ok": True,
            "order_id": order_id,
            "status": order_data["status"] if order_data else "PLACED",
            "order": order_data,
            "confirmation_status": "consumed",
            "message": f"Order {order_id} placed at {rest['name']}. Estimated delivery in {eta_minutes} minutes.",
        }

    # ------------------------------------------------------------------
    # Order simulator + track_order + cancel_order
    # ------------------------------------------------------------------
    def _derive_status(self, order: Order, now: datetime) -> tuple[str, str | None, float | None, float]:
        created = _parse_iso(order.created_at)
        elapsed = max(0.0, (now - created).total_seconds())
        if str(order.status or "").upper() == "CANCELLED" or order.cancelled_at:
            return "CANCELLED", None, None, elapsed
        step = max(ORDER_STEP_SECONDS, 0.01)
        derived = "PLACED"
        for status in ORDER_FLOW:
            if elapsed >= ORDER_STEP_THRESHOLDS[status] * step:
                derived = status
            else:
                break
        idx = ORDER_FLOW.index(derived)
        if idx < len(ORDER_FLOW) - 1:
            next_status = ORDER_FLOW[idx + 1]
            next_in = round(ORDER_STEP_THRESHOLDS[next_status] * step - elapsed, 2)
        else:
            next_status = None
            next_in = None
        return derived, next_status, next_in, elapsed

    def _serialize_order(self, order: Order, items: list[OrderItem], now: datetime) -> dict[str, Any]:
        derived, next_status, next_in, elapsed = self._derive_status(order, now)
        step = max(ORDER_STEP_SECONDS, 0.01)
        timeline = []
        for status in ORDER_FLOW:
            threshold = ORDER_STEP_THRESHOLDS[status] * step
            timeline.append(
                {
                    "status": status,
                    "at_seconds": round(threshold, 2),
                    "reached": derived != "CANCELLED" and elapsed >= threshold,
                    "at": (datetime.fromisoformat(order.created_at) + timedelta(seconds=threshold)).isoformat()
                    if order.created_at
                    else None,
                }
            )
        if order.cancelled_at:
            timeline.append({"status": "CANCELLED", "at_seconds": round(elapsed, 2), "reached": True, "at": order.cancelled_at})
        cancellable = derived in ("PLACED", "ACCEPTED", "PREPARING")
        return {
            "order_id": order.id,
            "id": order.id,
            "user_id": order.user_id,
            "restaurant_id": order.restaurant_id,
            "restaurant_name": order.restaurant_name,
            "status": derived,
            "items": [
                {
                    "dish_id": i.dish_id,
                    "name": i.name,
                    "quantity": i.quantity,
                    "qty": i.quantity,
                    "unit_price": i.unit_price,
                    "price": i.unit_price,
                    "line_total": i.line_total,
                    "veg_type": i.veg_type,
                    "allergens": list(i.allergens or []),
                }
                for i in items
            ],
            "item_count": sum(i.quantity for i in items),
            "subtotal": order.subtotal,
            "total": order.total,
            "currency": "INR",
            "eta_minutes": order.eta_minutes,
            "address": order.address or {},
            "payment_method": order.payment_method,
            "confirmation_id": order.confirmation_id,
            "created_at": order.created_at,
            "updated_at": order.updated_at,
            "cancelled_at": order.cancelled_at,
            "cancel_reason": order.cancel_reason,
            "elapsed_seconds": round(elapsed, 2),
            "simulated": True,
            "step_seconds": step,
            "status_flow": list(ORDER_FLOW),
            "next_status": next_status,
            "next_status_in_seconds": next_in,
            "cancellable": cancellable,
            "timeline": timeline,
        }

    def _load_order_public(self, user_id: str, order_id: str) -> dict[str, Any] | None:
        with db_session() as db:
            order = db.get(Order, (order_id or "").strip().upper())
            if not order or order.user_id != user_id:
                return None
            items = list(db.scalars(select(OrderItem).where(OrderItem.order_id == order.id).order_by(OrderItem.id)))
            now = utcnow()
            derived, _, _, _ = self._derive_status(order, now)
            if derived != order.status and str(order.status or "").upper() != "CANCELLED":
                order.status = derived
                order.updated_at = now.isoformat()
            return self._serialize_order(order, items, now)

    def track_order(self, user_id: str, order_id: str) -> dict[str, Any]:
        user = get_user(user_id)
        if not user:
            return _error("USER_NOT_FOUND", "User not found.")
        order = self._load_order_public(user_id, order_id)
        if not order:
            return _error("ORDER_NOT_FOUND", f"Order {order_id!r} was not found for this user.")
        eta_remaining = max(0, int(order["eta_minutes"])) if order["status"] == "DELIVERED" else None
        return {
            "ok": True,
            "order": order,
            "order_id": order["order_id"],
            "status": order["status"],
            "next_status": order["next_status"],
            "next_status_in_seconds": order["next_status_in_seconds"],
            "cancellable": order["cancellable"],
            "timeline": order["timeline"],
            "message": f"Order {order['order_id']} is currently {order['status'].replace('_', ' ')}"
            + (f"; next update in about {order['next_status_in_seconds']}s." if order["next_status"] else "."),
            **({"eta_remaining_minutes": eta_remaining} if eta_remaining is not None else {}),
        }

    def cancel_order(self, user_id: str, order_id: str, reason: str | None = None) -> dict[str, Any]:
        user = get_user(user_id)
        if not user:
            return _error("USER_NOT_FOUND", "User not found.")
        oid = (order_id or "").strip().upper()
        with db_session() as db:
            order = db.get(Order, oid)
            if not order or order.user_id != user_id:
                return _error("ORDER_NOT_FOUND", f"Order {order_id!r} was not found for this user.")
            now = utcnow()
            derived, _, _, _ = self._derive_status(order, now)
            if derived == "CANCELLED" or str(order.status or "").upper() == "CANCELLED":
                return _error("ALREADY_CANCELLED", f"Order {oid} is already cancelled.", order_id=oid)
            if derived in ("OUT_FOR_DELIVERY", "DELIVERED"):
                return _error(
                    "CANNOT_CANCEL",
                    f"Order {oid} is already {derived.replace('_', ' ')} and can no longer be cancelled.",
                    order_id=oid,
                    status=derived,
                )
            order.status = "CANCELLED"
            order.cancelled_at = now.isoformat()
            order.updated_at = now.isoformat()
            order.cancel_reason = (reason or "Cancelled by user")[:255]
            db.flush()
            items = list(db.scalars(select(OrderItem).where(OrderItem.order_id == oid).order_by(OrderItem.id)))
            data = self._serialize_order(order, items, now)
        return {
            "ok": True,
            "order": data,
            "order_id": data["order_id"],
            "status": "CANCELLED",
            "cancellable": False,
            "message": f"Order {oid} cancelled." + (f" Reason: {data['cancel_reason']}." if data.get("cancel_reason") else ""),
        }

    def list_orders(self, user_id: str, limit: int = 20) -> dict[str, Any]:
        user = get_user(user_id)
        if not user:
            return _error("USER_NOT_FOUND", "User not found.")
        with db_session() as db:
            orders = list(
                db.scalars(select(Order).where(Order.user_id == user_id).order_by(Order.created_at.desc()).limit(limit))
            )
            now = utcnow()
            out: list[dict[str, Any]] = []
            for order in orders:
                items = list(db.scalars(select(OrderItem).where(OrderItem.order_id == order.id).order_by(OrderItem.id)))
                derived, _, _, _ = self._derive_status(order, now)
                if derived != order.status and order.status != "cancelled":
                    order.status = derived
                out.append(self._serialize_order(order, items, now))
        return {"ok": True, "orders": out, "count": len(out)}

    def latest_order(self, user_id: str) -> dict[str, Any] | None:
        orders = self.list_orders(user_id, limit=1).get("orders", [])
        return orders[0] if orders else None
