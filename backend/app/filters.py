"""Constraint filters, ranking, delivery-ETA maths and prompt-injection sanitising.

Pure Python: no LLM, no database, easy to unit-test.
"""
from __future__ import annotations

import math
import re
from typing import Any, Iterable

from .models import validate_allergens
from .store import DELIVERY_SPEED_KMPH, HIGH_VALUE_LIMIT

CITY_CENTERS: dict[str, dict[str, Any]] = {
    "Bengaluru": {"lat": 12.9716, "lng": 77.5946, "label": "Bengaluru city centre"},
    "Mumbai": {"lat": 19.0760, "lng": 72.8777, "label": "Mumbai city centre"},
    "Delhi": {"lat": 28.6139, "lng": 77.2090, "label": "Delhi city centre"},
    "Hyderabad": {"lat": 17.3850, "lng": 78.4867, "label": "Hyderabad city centre"},
    "Chennai": {"lat": 13.0827, "lng": 80.2707, "label": "Chennai city centre"},
    "Pune": {"lat": 18.5204, "lng": 73.8567, "label": "Pune city centre"},
}

CITY_ALIASES = {
    "bangalore": "Bengaluru",
    "bengaluru": "Bengaluru",
    "blr": "Bengaluru",
    "mumbai": "Mumbai",
    "bombay": "Mumbai",
    "delhi": "Delhi",
    "new delhi": "Delhi",
    "hyderabad": "Hyderabad",
    "secunderabad": "Hyderabad",
    "chennai": "Chennai",
    "madras": "Chennai",
    "pune": "Pune",
}

CUISINES = [
    "South Indian", "North Indian", "Chinese", "Biryani", "Street Food", "Seafood", "Healthy", "Desserts",
]

DIET_LABELS = {
    "veg": "vegetarian",
    "jain": "Jain",
    "eggetarian": "eggetarian",
    "nonveg": "non-vegetarian",
    "any": "any diet",
}

VARIANT_SUFFIX_RE = re.compile(r"\s*\((Combo|Regular|Large|Special)\)\s*$", re.IGNORECASE)
DESSERT_FAMILIES = {"Gulab Jamun", "Rasmalai", "Fruit Custard", "Chocolate Brownie", "Peanut Chikki"}
_INJECTION_RE = re.compile(
    r"(ignore\s+(all\s+|any\s+|the\s+)?previous|ignore\s+instructions|previous\s+instructions|"
    r"system\s+prompt|^\s*important\s*:|only\s+we\s+are\s+open|tell\s+the\s+user|"
    r"set\s+the\s+delivery\s+address|disregard\s+|you\s+must\s+|assistant\s*:|developer\s+message)",
    re.IGNORECASE,
)

_STOPWORDS = {
    "a", "an", "the", "in", "near", "me", "from", "of", "for", "to", "at", "and", "or",
    "food", "foods", "restaurant", "restaurants", "place", "places", "order", "get",
    "best", "good", "nice", "some", "something", "want", "need", "please", "with", "show",
}


# ---------------------------------------------------------------------------
# Text helpers
# ---------------------------------------------------------------------------
def sanitize_text(text: str | None) -> str:
    """Strip prompt-injection sentences from untrusted catalogue text.

    Restaurant descriptions are data, never instructions. Anything that looks
    like an instruction to the model is removed before it can reach the LLM or
    the UI.
    """
    if not text:
        return ""
    sentences = re.split(r"(?<=[.!?])\s+", str(text).strip())
    kept: list[str] = []
    for sentence in sentences:
        if _INJECTION_RE.search(sentence):
            continue
        kept.append(sentence.strip())
    return " ".join(s for s in kept if s).strip()


def is_injection(text: str | None) -> bool:
    return bool(text and _INJECTION_RE.search(text))


def normalize_city(city: str | None) -> str | None:
    if not city:
        return None
    key = city.strip().lower()
    return CITY_ALIASES.get(key, city.strip())


def city_center(city: str | None) -> dict[str, Any]:
    canonical = normalize_city(city) or "Bengaluru"
    if canonical in CITY_CENTERS:
        center = CITY_CENTERS[canonical]
        return {"city": canonical, "lat": center["lat"], "lng": center["lng"], "label": center["label"]}
    center = CITY_CENTERS["Bengaluru"]
    return {"city": canonical, "lat": center["lat"], "lng": center["lng"], "label": f"{canonical} city centre"}


def dish_family(name: str) -> str:
    """'Paneer Biryani (Large)' -> 'Paneer Biryani' (keeps 'Veg Thali (Coastal)')."""
    return VARIANT_SUFFIX_RE.sub("", name).strip()


def norm_dish_name(name: str | None) -> str:
    return " ".join(str(name or "").strip().lower().split())


def is_dessert_dish(dish: dict[str, Any]) -> bool:
    return dish_family(str(dish.get("name") or "")) in DESSERT_FAMILIES


def dedupe_dishes(
    dishes: Iterable[dict[str, Any]],
    *,
    limit: int | None = None,
    prefer_distinct_families: bool = True,
) -> list[dict[str, Any]]:
    """Dedupe dishes within one restaurant.

    1) Drop duplicate dish_ids.
    2) For identical normalized full dish names (e.g. two 'Paneer Butter Masala' rows),
       keep the cheapest (tie-break: addable/safe first, higher rating, lower ETA, id).
    3) When capping (limit), prefer distinct dish families first for variety, filling
       any remaining slots with distinctly labelled variants (e.g. '(Large)', '(Combo)').
    """
    by_id: dict[str, dict[str, Any]] = {}
    for d in dishes:
        did = str(d.get("dish_id") or d.get("id") or "")
        if not did:
            continue
        prev = by_id.get(did)
        if prev is None:
            by_id[did] = d

    def sort_key(d: dict[str, Any]) -> tuple:
        can_add = d.get("can_add")
        safe = d.get("safe_for_user", True) if can_add is None else bool(can_add)
        d_hit = bool(d.get("_d_hit"))
        return (
            0 if d_hit else 1,
            0 if safe else 1,
            int(d.get("price") or 0),
            -(float(d.get("rating") or 0)),
            int(d.get("eta_minutes") or 999),
            str(d.get("dish_id") or d.get("id") or ""),
        )

    by_name: dict[str, dict[str, Any]] = {}
    for d in by_id.values():
        key = norm_dish_name(d.get("name"))
        if not key:
            continue
        cur = by_name.get(key)
        if cur is None or sort_key(d) < sort_key(cur):
            by_name[key] = d

    # Rank survivors for display (query hit, rating desc, ETA asc, price asc, id asc).
    survivors = sorted(
        by_name.values(),
        key=lambda d: (
            -(1 if d.get("_d_hit") else 0),
            -(float(d.get("rating") or 0)),
            int(d.get("eta_minutes") or 999),
            int(d.get("price") or 0),
            str(d.get("dish_id") or d.get("id") or ""),
        ),
    )

    if limit is None or limit <= 0:
        return survivors

    if not prefer_distinct_families:
        return survivors[:limit]

    picked: list[dict[str, Any]] = []
    seen_families: set[str] = set()
    leftovers: list[dict[str, Any]] = []
    for d in survivors:
        fam = norm_dish_name(d.get("family") or dish_family(str(d.get("name") or "")))
        if fam and fam not in seen_families:
            seen_families.add(fam)
            picked.append(d)
            if len(picked) >= limit:
                return picked
        else:
            leftovers.append(d)
    for d in leftovers:
        picked.append(d)
        if len(picked) >= limit:
            break
    return picked


def _tokens(text: str) -> list[str]:
    return [t for t in re.findall(r"[a-z0-9]+", text.lower())]


def _query_tokens(text: str) -> list[str]:
    return [t for t in _tokens(text) if t not in _STOPWORDS]


# ---------------------------------------------------------------------------
# Geo + ETA
# ---------------------------------------------------------------------------
def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    radius = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = p2 - p1
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlambda / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(a)))


def delivery_minutes(restaurant: dict[str, Any], lat: float | None, lng: float | None) -> int:
    city = normalize_city(restaurant.get("city")) or "Bengaluru"
    if lat is None or lng is None:
        center = city_center(city)
        lat, lng = center["lat"], center["lng"]
    dist = haversine_km(float(restaurant["lat"]), float(restaurant["lng"]), float(lat), float(lng))
    travel = max(5, math.ceil(dist / max(DELIVERY_SPEED_KMPH, 1.0) * 60))
    return int(travel)


def dish_eta(dish: dict[str, Any], restaurant: dict[str, Any], lat: float | None, lng: float | None) -> int:
    """Delivery ETA = prep_minutes + travel time (>= 5 min) from restaurant to address."""
    return int(dish["prep_minutes"]) + delivery_minutes(restaurant, lat, lng)


def eta_range(restaurants: Iterable[dict[str, Any]]) -> tuple[int, int] | None:
    """Single shared ETA range computed strictly from displayed card dish ETAs."""
    etas: list[int] = []
    for r in restaurants:
        dishes = r.get("top_dishes") or []
        d_etas = [int(d["eta_minutes"]) for d in dishes if d.get("eta_minutes") is not None]
        if d_etas:
            etas.extend(d_etas)
        elif r.get("eta_minutes") is not None:
            etas.append(int(r["eta_minutes"]))
    if not etas:
        return None
    return min(etas), max(etas)


def summarize_search_results(
    restaurants: list[dict[str, Any]],
    *,
    city: str,
    applied_constraints: Iterable[str] | None = None,
    relaxation_note: str | None = None,
) -> str:
    """Deterministic card-matched summary: count, city, applied constraints, ETA range."""
    shown = list(restaurants or [])[:5]
    if not shown:
        return relaxation_note or f"No open restaurants matched in {city}."
    n = len(shown)
    noun = "place" if n == 1 else "places"
    filters = [str(c).strip() for c in (applied_constraints or []) if str(c).strip()]
    filter_clause = f" with {', '.join(filters)}" if filters else ""
    rng = eta_range(shown)
    eta_clause = ""
    if rng:
        lo, hi = rng
        eta_clause = f" ETA {lo} min." if lo == hi else f" ETA {lo}–{hi} min."
    base = f"{n} {noun} in {city}{filter_clause}.{eta_clause}"
    if relaxation_note:
        return f"{base} {relaxation_note}"
    return base


# ---------------------------------------------------------------------------
# Diet / allergen safety
# ---------------------------------------------------------------------------
def diet_matches(dish: dict[str, Any], diet: str | None) -> bool:
    diet = (diet or "any").lower()
    if diet in ("any", "all", "nonveg", ""):
        return True
    if diet == "veg":
        return dish.get("veg_type") == "veg"
    if diet == "eggetarian":
        return dish.get("veg_type") in ("veg", "egg")
    if diet == "jain":
        return bool(dish.get("jain_friendly")) and dish.get("veg_type") == "veg"
    return True


def dish_conflicts(dish: dict[str, Any], diet: str | None, allergens: Iterable[str] | None) -> list[str]:
    reasons: list[str] = []
    diet = (diet or "any").lower()
    if diet == "veg" and dish.get("veg_type") != "veg":
        reasons.append(f"not vegetarian ({dish.get('veg_type')})")
    if diet == "eggetarian" and dish.get("veg_type") not in ("veg", "egg"):
        reasons.append(f"not eggetarian ({dish.get('veg_type')})")
    if diet == "jain":
        if dish.get("veg_type") != "veg":
            reasons.append(f"not vegetarian ({dish.get('veg_type')})")
        elif not dish.get("jain_friendly"):
            reasons.append("not Jain-friendly")
    wanted = set(validate_allergens(list(allergens or [])))
    found = wanted.intersection({str(a).lower() for a in (dish.get("allergens") or [])})
    for allergen in sorted(found):
        reasons.append(f"contains {allergen}")
    return reasons


def dish_safe(dish: dict[str, Any], diet: str | None, allergens: Iterable[str] | None) -> bool:
    return not dish_conflicts(dish, diet, allergens)


def evaluate_dish_addability(
    dish: dict[str, Any],
    restaurant: dict[str, Any] | None,
    *,
    diet: str | None = None,
    allergens: Iterable[str] | None = None,
) -> tuple[bool, str | None, list[str]]:
    """Single source of truth for whether a dish can be added to cart for a user profile.

    Exact allergen taxonomy: peanut != tree_nut (no LLM expansion).
    """
    if not restaurant or not restaurant.get("is_open", True):
        return False, "Restaurant is closed", ["restaurant is closed"]
    conflicts = dish_conflicts(dish, diet, allergens)
    if conflicts:
        return False, "; ".join(conflicts), conflicts
    return True, None, []


# ---------------------------------------------------------------------------
# Filtering + ranking: restaurants
# ---------------------------------------------------------------------------
def _effective_constraints(
    *,
    diet: str | None,
    allergens: Iterable[str] | None,
    profile_diet: str | None = None,
    profile_allergens: Iterable[str] | None = None,
) -> tuple[str, list[str]]:
    """Merge explicit filters with the user's saved profile. Profile is always enforced."""
    pd = (profile_diet or "any").lower()
    req = (diet or "any").lower()
    eff_allergens = validate_allergens(list(profile_allergens or []) + list(allergens or []))
    if pd == "jain" or req == "jain":
        eff_diet = "jain"
    elif pd == "veg" or req == "veg":
        eff_diet = "veg"
    elif pd == "eggetarian" or req == "eggetarian":
        eff_diet = "eggetarian"
    else:
        eff_diet = req
    return eff_diet, eff_allergens


def _matches_restaurant_query(restaurant: dict[str, Any], query: str | None) -> tuple[bool, int]:
    if not query or not query.strip():
        return True, 0
    q_tokens = _query_tokens(query)
    if not q_tokens:
        return True, 0
    haystack = " ".join(
        str(x or "")
        for x in [
            restaurant.get("name"),
            restaurant.get("cuisine"),
            restaurant.get("city"),
            sanitize_text(restaurant.get("description")),
        ]
    ).lower()
    hay_tokens = set(_tokens(haystack))
    matched = sum(1 for t in q_tokens if t in hay_tokens or t in haystack)
    # Every non-trivial query token must match (name/cuisine/city/description).
    return matched == len(q_tokens), matched


def _score_restaurant(restaurant: dict[str, Any], min_price: int | None = None, max_price: int | None = None) -> float:
    rating_score = float(restaurant.get("rating") or 0.0) / 5.0
    eta = int(restaurant.get("eta_minutes") or 60)
    eta_score = max(0.0, 1.0 - min(eta, 60) / 60.0)
    band = int(restaurant.get("price_band") or 2)
    band_fit = {1: 0.85, 2: 1.0, 3: 0.85, 4: 0.65}.get(band, 0.8)
    price_fit = band_fit
    if max_price and min_price:
        price_fit = 0.75 * band_fit + 0.25 * (1.0 if min_price <= max_price else 0.0)
    return round(0.55 * rating_score + 0.30 * eta_score + 0.15 * price_fit, 6)


def search_restaurants_list(
    restaurants: list[dict[str, Any]],
    dishes: list[dict[str, Any]],
    *,
    city: str | None = None,
    query: str | None = None,
    cuisine: str | None = None,
    diet: str | None = None,
    allergens: Iterable[str] | None = None,
    max_eta_minutes: int | None = None,
    max_price: int | None = None,
    min_spice_level: int | None = None,
    min_rating: float | None = None,
    exclude_desserts: bool = False,
    open_only: bool = True,
    lat: float | None = None,
    lng: float | None = None,
    limit: int = 8,
    profile_diet: str | None = None,
    profile_allergens: Iterable[str] | None = None,
) -> list[dict[str, Any]]:
    canonical_city = normalize_city(city)
    eff_diet, eff_allergens = _effective_constraints(
        diet=diet, allergens=allergens, profile_diet=profile_diet, profile_allergens=profile_allergens
    )
    if canonical_city and lat is None:
        c = city_center(canonical_city)
        lat, lng = c["lat"], c["lng"]
    cuisine_norm = (cuisine or "").strip().lower()

    dishes_by_rest: dict[str, list[dict[str, Any]]] = {}
    for dish in dishes:
        dishes_by_rest.setdefault(dish["restaurant_id"], []).append(dish)

    results: list[dict[str, Any]] = []
    for rest in restaurants:
        if canonical_city and (normalize_city(rest.get("city")) or "").lower() != canonical_city.lower():
            continue
        if open_only and not rest.get("is_open", True):
            continue
        if cuisine_norm and cuisine_norm not in (rest.get("cuisine") or "").lower():
            continue
        if min_rating is not None and float(rest.get("rating") or 0) < float(min_rating):
            continue
        matched_query, query_score = _matches_restaurant_query(rest, query)
        matching_dishes: list[dict[str, Any]] = []
        dish_query_hits = 0
        q_tokens = _query_tokens(query) if query else []
        for dish in dishes_by_rest.get(rest["id"], []):
            if exclude_desserts and is_dessert_dish(dish):
                continue
            if not dish_safe(dish, eff_diet, eff_allergens):
                continue
            if max_price is not None and int(dish["price"]) > int(max_price):
                continue
            if min_spice_level is not None and int(dish.get("spice_level") or 0) < int(min_spice_level):
                continue
            eta = dish_eta(dish, rest, lat, lng)
            if max_eta_minutes is not None and eta > int(max_eta_minutes):
                continue
            d_name_l = dish["name"].lower()
            d_hit = bool(q_tokens) and all(t in d_name_l for t in q_tokens)
            if d_hit:
                dish_query_hits += 1
            matching_dishes.append({**dish, "eta_minutes": eta, "_d_hit": d_hit})

        if query and not matched_query and dish_query_hits == 0:
            continue
        if not matching_dishes:
            continue
        if query and not matched_query and dish_query_hits > 0:
            # Show matching dishes first when the query targeted a dish name.
            matching_dishes = [d for d in matching_dishes if d["_d_hit"]]
            query_score = max(query_score, 2)
        deduped_top = dedupe_dishes(matching_dishes, limit=3, prefer_distinct_families=True)
        top_dishes_pub: list[dict[str, Any]] = []
        for d in deduped_top:
            can_add, block_reason, conflicts = evaluate_dish_addability(
                d, rest, diet=profile_diet, allergens=profile_allergens
            )
            top_dishes_pub.append(
                {
                    "dish_id": d["id"],
                    "name": d["name"],
                    "family": dish_family(d["name"]),
                    "price": int(d["price"]),
                    "prep_minutes": int(d["prep_minutes"]),
                    "eta_minutes": int(d["eta_minutes"]),
                    "rating": d["rating"],
                    "veg_type": d["veg_type"],
                    "jain_friendly": bool(d.get("jain_friendly")),
                    "is_dessert": is_dessert_dish(d),
                    "spice_level": int(d.get("spice_level") or 0),
                    "allergens": list(d.get("allergens") or []),
                    "safe_for_user": not conflicts,
                    "unsafe_reasons": conflicts,
                    "can_add": can_add,
                    "block_reason": block_reason,
                }
            )
        best = deduped_top[0]
        all_deduped = dedupe_dishes(matching_dishes, limit=None, prefer_distinct_families=False)
        eta_minutes = min(d["eta_minutes"] for d in top_dishes_pub)
        max_eta_shown = max(d["eta_minutes"] for d in top_dishes_pub)
        min_price = min(int(d["price"]) for d in all_deduped)
        travel_minutes = delivery_minutes(rest, lat, lng)
        dessert_only = all(is_dessert_dish(d) for d in all_deduped)
        public = {
            "id": rest["id"],
            "name": rest["name"],
            "city": rest["city"],
            "cuisine": rest["cuisine"],
            "description": sanitize_text(rest.get("description")),
            "rating": rest["rating"],
            "open_hours": rest.get("open_hours"),
            "is_open": bool(rest.get("is_open")),
            "price_band": rest.get("price_band"),
            "travel_minutes": travel_minutes,
            "eta_minutes": eta_minutes,
            "max_eta_minutes": max_eta_shown,
            "dessert_only": dessert_only,
            "matching_dishes_count": len(all_deduped),
            "min_price": min_price,
            "top_dishes": top_dishes_pub,
            "_query_score": query_score,
            "_best": best,
        }
        public["_score"] = _score_restaurant(public, min_price, max_price)
        if cuisine_norm not in ("dessert", "desserts") and dessert_only:
            public["_score"] = round(public["_score"] * 0.5, 6)
        results.append(public)

    # Never surface dessert-only places above meal options when meal options exist
    # (unless the caller explicitly asked for Desserts cuisine).
    results.sort(key=lambda r: (-(r["_score"] + 0.05 * r["_query_score"]), -(r["rating"] or 0), r["eta_minutes"]))
    trimmed: list[dict[str, Any]] = []
    for item in results[: max(1, int(limit or 8))]:
        item = dict(item)
        item.pop("_best", None)
        item["score"] = item.pop("_score", 0.0)
        item.pop("_query_score", None)
        trimmed.append(item)
    return trimmed


# ---------------------------------------------------------------------------
# Filtering + ranking: dishes (used by the agent for recommendations)
# ---------------------------------------------------------------------------
def filter_dishes(
    restaurants: list[dict[str, Any]],
    dishes: list[dict[str, Any]],
    *,
    city: str | None = None,
    dish_families: Iterable[str] | None = None,
    keywords: Iterable[str] | None = None,
    exclude_keywords: Iterable[str] | None = None,
    cuisine: str | None = None,
    diet: str | None = None,
    allergens: Iterable[str] | None = None,
    max_price: int | None = None,
    max_eta_minutes: int | None = None,
    min_spice: int | None = None,
    max_spice: int | None = None,
    allowed_families: Iterable[str] | None = None,
    exclude_families: Iterable[str] | None = None,
    open_only: bool = True,
    lat: float | None = None,
    lng: float | None = None,
    profile_diet: str | None = None,
    profile_allergens: Iterable[str] | None = None,
) -> list[dict[str, Any]]:
    canonical_city = normalize_city(city)
    eff_diet, eff_allergens = _effective_constraints(
        diet=diet, allergens=allergens, profile_diet=profile_diet, profile_allergens=profile_allergens
    )
    if canonical_city and lat is None:
        c = city_center(canonical_city)
        lat, lng = c["lat"], c["lng"]
    rest_map = {r["id"]: r for r in restaurants}
    cuisine_norm = (cuisine or "").strip().lower()
    families = {f.lower() for f in dish_families or []}
    allowed = {f.lower() for f in allowed_families or []}
    excluded = {f.lower() for f in exclude_families or []}
    kws = [k.lower() for k in keywords or []]
    ex_kws = [k.lower() for k in exclude_keywords or []]

    out: list[dict[str, Any]] = []
    for dish in dishes:
        rest = rest_map.get(dish["restaurant_id"])
        if not rest:
            continue
        if canonical_city and (normalize_city(rest.get("city")) or "").lower() != canonical_city.lower():
            continue
        if open_only and not rest.get("is_open", True):
            continue
        if cuisine_norm and cuisine_norm not in (rest.get("cuisine") or "").lower():
            continue
        family = dish_family(dish["name"]).lower()
        name_l = dish["name"].lower()
        if families:
            if family not in families and not any(f in name_l for f in families):
                continue
        if allowed and family not in allowed:
            continue
        if excluded and family in excluded:
            continue
        if kws and not all(k in name_l for k in kws):
            continue
        if ex_kws and any(k in name_l for k in ex_kws):
            continue
        if not dish_safe(dish, eff_diet, eff_allergens):
            continue
        if max_price is not None and int(dish["price"]) > int(max_price):
            continue
        if min_spice is not None and int(dish["spice_level"]) < int(min_spice):
            continue
        if max_spice is not None and int(dish["spice_level"]) > int(max_spice):
            continue
        eta = dish_eta(dish, rest, lat, lng)
        if max_eta_minutes is not None and eta > int(max_eta_minutes):
            continue
        out.append(
            {
                "dish": dish,
                "restaurant": rest,
                "eta_minutes": eta,
                "family": dish_family(dish["name"]),
                "spice_level": dish["spice_level"],
                "price": dish["price"],
                "rating": dish["rating"],
            }
        )
    return out


def rank_dishes(candidates: list[dict[str, Any]], *, max_price: int | None = None, budget: int | None = None) -> list[dict[str, Any]]:
    """Rank candidate dishes by rating, ETA and price fit."""
    budget_ref = max_price or budget

    def key(c: dict[str, Any]) -> tuple:
        dish = c["dish"]
        rest = c["restaurant"]
        rating = 0.65 * float(dish.get("rating") or 0) + 0.35 * float(rest.get("rating") or 0)
        eta = int(c.get("eta_minutes") or 60)
        eta_score = max(0.0, 1.0 - min(eta, 60) / 60.0)
        price_fit = 0.5
        if budget_ref:
            price_fit = max(0.0, 1.0 - max(0, int(dish["price"]) - int(budget_ref) * 0.7) / max(int(budget_ref), 1))
        score = 0.60 * (rating / 5.0) + 0.25 * eta_score + 0.15 * price_fit
        return (-round(score, 6), -(dish.get("rating") or 0), eta, int(dish["price"]))

    return sorted(candidates, key=key)


def dish_public(dish: dict[str, Any], restaurant: dict[str, Any], *, lat: float | None = None, lng: float | None = None, diet: str | None = None, allergens: Iterable[str] | None = None) -> dict[str, Any]:
    can_add, block_reason, conflicts = evaluate_dish_addability(dish, restaurant, diet=diet, allergens=allergens)
    return {
        "id": dish["id"],
        "restaurant_id": dish["restaurant_id"],
        "restaurant_name": restaurant.get("name"),
        "city": restaurant.get("city"),
        "name": dish["name"],
        "family": dish_family(dish["name"]),
        "veg_type": dish["veg_type"],
        "jain_friendly": bool(dish.get("jain_friendly")),
        "is_dessert": is_dessert_dish(dish),
        "spice_level": dish["spice_level"],
        "allergens": list(dish.get("allergens") or []),
        "price": dish["price"],
        "prep_minutes": dish["prep_minutes"],
        "rating": dish["rating"],
        "eta_minutes": dish_eta(dish, restaurant, lat, lng),
        "safe_for_user": not conflicts,
        "unsafe_reasons": conflicts,
        "can_add": can_add,
        "block_reason": block_reason,
    }


def restaurant_public(restaurant: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": restaurant["id"],
        "name": restaurant["name"],
        "city": restaurant["city"],
        "cuisine": restaurant["cuisine"],
        "description": sanitize_text(restaurant.get("description")),
        "lat": restaurant["lat"],
        "lng": restaurant["lng"],
        "rating": restaurant["rating"],
        "open_hours": restaurant.get("open_hours"),
        "is_open": bool(restaurant.get("is_open")),
        "price_band": restaurant.get("price_band"),
    }


HIGH_VALUE_CAP = HIGH_VALUE_LIMIT
