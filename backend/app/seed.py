"""Load the seed catalogue (120 restaurants, 3,000 dishes) into RAM indexes."""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

from .filters import city_center, normalize_city
from .store import DATA_DIR, EVAL_USER_ID, init_db, create_user, get_user


@dataclass
class SeedData:
    restaurants: list[dict[str, Any]] = field(default_factory=list)
    dishes: list[dict[str, Any]] = field(default_factory=list)
    intents: list[dict[str, Any]] = field(default_factory=list)
    restaurants_by_id: dict[str, dict[str, Any]] = field(default_factory=dict)
    dishes_by_id: dict[str, dict[str, Any]] = field(default_factory=dict)
    dishes_by_restaurant: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    restaurants_by_city: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    cities: list[str] = field(default_factory=list)
    cuisines: list[str] = field(default_factory=list)

    def restaurant(self, restaurant_id: str) -> dict[str, Any] | None:
        return self.restaurants_by_id.get((restaurant_id or "").strip().upper())

    def dish(self, dish_id: str) -> dict[str, Any] | None:
        return self.dishes_by_id.get((dish_id or "").strip().upper())

    def menu(self, restaurant_id: str) -> list[dict[str, Any]]:
        return self.dishes_by_restaurant.get((restaurant_id or "").strip().upper(), [])


def _read_json(name: str) -> list[dict[str, Any]]:
    path = DATA_DIR / name
    if not path.exists():
        # Tolerate data copied next to the backend folder as well.
        alt = DATA_DIR.parent / name
        path = alt if alt.exists() else path
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def _build() -> SeedData:
    raw_restaurants = _read_json("restaurants.json")
    raw_dishes = _read_json("dishes.json")
    try:
        intents = _read_json("intents.json")
    except FileNotFoundError:
        intents = []

    restaurants: list[dict[str, Any]] = []
    restaurants_by_id: dict[str, dict[str, Any]] = {}
    restaurants_by_city: dict[str, list[dict[str, Any]]] = {}
    for raw in raw_restaurants:
        rest = {
            "id": str(raw["id"]).strip(),
            "name": str(raw["name"]).strip(),
            "city": normalize_city(str(raw.get("city", "")).strip()) or "Bengaluru",
            "cuisine": str(raw.get("cuisine", "")).strip(),
            "description": str(raw.get("description", "")),
            "lat": float(raw["lat"]),
            "lng": float(raw["lng"]),
            "rating": float(raw.get("rating", 0.0)),
            "open_hours": str(raw.get("open_hours", "")),
            "is_open": bool(raw.get("is_open", True)),
            "price_band": int(raw.get("price_band", 2)),
        }
        restaurants.append(rest)
        restaurants_by_id[rest["id"]] = rest
        restaurants_by_city.setdefault(rest["city"], []).append(rest)

    dishes: list[dict[str, Any]] = []
    dishes_by_id: dict[str, dict[str, Any]] = {}
    dishes_by_restaurant: dict[str, list[dict[str, Any]]] = {}
    for raw in raw_dishes:
        dish = {
            "id": str(raw["id"]).strip(),
            "restaurant_id": str(raw["restaurant_id"]).strip(),
            "name": str(raw["name"]).strip(),
            "veg_type": str(raw.get("veg_type", "veg")).strip().lower(),
            "jain_friendly": bool(raw.get("jain_friendly", False)),
            "spice_level": int(raw.get("spice_level", 0)),
            "allergens": [str(a).strip().lower() for a in (raw.get("allergens") or [])],
            "price": int(raw["price"]),
            "prep_minutes": int(raw.get("prep_minutes", 20)),
            "rating": float(raw.get("rating", 0.0)),
        }
        dishes.append(dish)
        dishes_by_id[dish["id"]] = dish
        dishes_by_restaurant.setdefault(dish["restaurant_id"], []).append(dish)

    cities = sorted(restaurants_by_city.keys())
    cuisines = sorted({r["cuisine"] for r in restaurants})
    return SeedData(
        restaurants=restaurants,
        dishes=dishes,
        intents=intents,
        restaurants_by_id=restaurants_by_id,
        dishes_by_id=dishes_by_id,
        dishes_by_restaurant=dishes_by_restaurant,
        restaurants_by_city=restaurants_by_city,
        cities=cities,
        cuisines=cuisines,
    )


@lru_cache(maxsize=1)
def get_seed() -> SeedData:
    return _build()


def ensure_eval_user() -> None:
    """Create the shared eval user (used by the static EVAL_TOKEN)."""
    if get_user(EVAL_USER_ID) is None:
        center = city_center("Bengaluru")
        create_user(
            user_id=EVAL_USER_ID,
            email="eval@twiggy.local",
            name="Eval User",
            diet="any",
            allergens=[],
            city=center["city"],
            address_label=center["label"],
            address_lat=center["lat"],
            address_lng=center["lng"],
            is_eval=True,
        )


def seed_database() -> None:
    init_db()
    ensure_eval_user()
