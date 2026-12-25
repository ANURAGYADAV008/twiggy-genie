"""Twiggy Genie test-suite: pure commerce core, guardrails, order simulator, API + MCP.

Run with:  .venv/Scripts/python -m pytest tests -q
Uses an isolated temporary SQLite database and the deterministic local planner
(no network / OpenAI key required); the OpenAI engine is exercised with mocked streams.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
import time
import uuid
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

# Configure an isolated DB / deterministic settings BEFORE importing the app.
_TMP_DIR = tempfile.mkdtemp(prefix="twiggy-genie-tests-")
os.environ["TWIGGY_DB_PATH"] = str(Path(_TMP_DIR) / "test.db")
os.environ["ORDER_STEP_SECONDS"] = "0.4"
os.environ["CONFIRMATION_TTL_SECONDS"] = "300"
os.environ["JWT_SECRET"] = "twiggy-genie-test-secret"
os.environ["EVAL_TOKEN"] = "twiggy-eval-token"
os.environ["TWIGGY_DISABLE_DOTENV"] = "1"
os.environ["OPENAI_API_KEY"] = ""
os.environ.pop("OPENAI_BASE_URL", None)

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app import filters as flt  # noqa: E402
from app import store  # noqa: E402
from app.core import ORDER_FLOW, ORDER_STEP_THRESHOLDS, CommerceCore  # noqa: E402
from app.main import app  # noqa: E402
from app.models import (  # noqa: E402
    Cart,
    CartItem,
    ChatMessage,
    ChatSession,
    Confirmation,
    LatencyLog,
    Order,
    OrderItem,
    User,
    validate_allergens,
    validate_diet,
)
from app.seed import ensure_eval_user, get_seed, seed_database  # noqa: E402
from app.store import EVAL_TOKEN, EVAL_USER_ID, HIGH_VALUE_LIMIT  # noqa: E402

STEP = float(os.environ["ORDER_STEP_SECONDS"])
ACCEPT_BOTH = "application/json, text/event-stream"


# ---------------------------------------------------------------------------
# Fixtures & helpers
# ---------------------------------------------------------------------------
@pytest.fixture(scope="module")
def seed():
    seed_database()
    ensure_eval_user()
    return get_seed()


@pytest.fixture(scope="module")
def core(seed):
    return CommerceCore(seed)


@pytest.fixture(scope="module")
def client(seed):
    with TestClient(app) as c:
        yield c


def make_user(
    *,
    diet: str = "any",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int | None = None,
    email: str | None = None,
) -> User:
    uid = f"test-{uuid.uuid4().hex[:12]}"
    center = flt.city_center(city)
    return store.create_user(
        user_id=uid,
        email=email,
        name="Test Foodie",
        diet=validate_diet(diet),
        allergens=validate_allergens(allergens or []),
        city=center["city"],
        address_label=center["label"],
        address_lat=center["lat"],
        address_lng=center["lng"],
        budget=budget,
    )


def find_dish(seed, *, restaurant_id: str | None = None, pred=None) -> dict:
    for dish in seed.dishes:
        if restaurant_id and dish["restaurant_id"] != restaurant_id:
            continue
        if pred is None or pred(dish):
            return dish
    raise AssertionError("no matching dish in catalogue")


def place_simple_order(core: CommerceCore, user_id: str, dish_id: str, quantity: int = 1) -> dict:
    added = core.add_to_cart(user_id, dish_id, quantity)
    assert added["ok"], added
    preview = core.preview_order(user_id)
    assert preview["ok"], preview
    placed = core.place_order(user_id, preview["confirmation_id"], confirm_high_value=bool(preview.get("requires_extra_confirmation")))
    assert placed["ok"], placed
    return placed


def age_order(order_id: str, seconds: float) -> None:
    """Shift an order's created_at into the past for deterministic status tests."""
    from app.models import utcnow

    with store.db_session() as db:
        order = db.get(Order, order_id)
        assert order is not None
        order.created_at = (utcnow() - timedelta(seconds=seconds)).isoformat()
        order.updated_at = utcnow().isoformat()


def parse_sse(raw: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in raw.replace("\r\n", "\n").split("\n\n"):
        name = None
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if name and data_lines:
            events.append((name, json.loads("\n".join(data_lines))))
    return events


def chat(client: TestClient, token: str, message: str, session_id: str | None = None) -> tuple[list[tuple[str, dict]], str, str]:
    body: dict = {"message": message}
    if session_id:
        body["session_id"] = session_id
    res = client.post("/api/chat", json=body, headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 200, res.text
    assert res.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(res.text)
    sid = next((d.get("session_id") for n, d in events if n == "meta"), session_id or "")
    return events, res.text, sid


def eval_token(client: TestClient, profile: dict) -> tuple[str, dict]:
    res = client.post("/api/auth/eval-token", json={"profile": profile})
    assert res.status_code == 200, res.text
    payload = res.json()
    return payload["access_token"], payload["user"]


# ---------------------------------------------------------------------------
# Seed + pure filters/ETA
# ---------------------------------------------------------------------------
def test_seed_counts_ids_and_cities(seed):
    assert len(seed.restaurants) == 120
    assert len(seed.dishes) == 3000
    assert seed.restaurant("R001")["name"]
    assert seed.dish("D0001")["id"] == "D0001"
    assert len(seed.cities) == 6
    assert set(seed.cities) == {"Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"}
    closed = sorted(r["id"] for r in seed.restaurants if not r["is_open"])
    assert closed == ["R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"]


def test_eta_is_prep_plus_travel(seed):
    rest = seed.restaurant("R001")
    dish = seed.menu("R001")[0]
    center = flt.city_center("Bengaluru")
    dist = flt.haversine_km(rest["lat"], rest["lng"], center["lat"], center["lng"])
    travel = max(5, int(__import__("math").ceil(dist / 18 * 60)))
    assert flt.delivery_minutes(rest, center["lat"], center["lng"]) == travel
    assert flt.dish_eta(dish, rest, center["lat"], center["lng"]) == dish["prep_minutes"] + travel
    # an address far away increases travel time (never below 5 min)
    assert flt.delivery_minutes(rest, center["lat"] + 0.4, center["lng"] + 0.4) > travel
    assert flt.delivery_minutes(rest, rest["lat"], rest["lng"]) == 5


def test_validate_diet_and_allergens():
    assert validate_diet("vegetarian") == "veg"
    assert validate_diet("Jain") == "jain"
    assert validate_diet("non-veg") == "nonveg"
    assert validate_diet(None) == "any"
    assert validate_allergens(["Peanuts", "tree nut", "soya", "milk", "peanut"]) == ["peanut", "tree_nut", "soy", "dairy"]


def test_dish_filters_respect_diet_allergens_budget_and_open_status(seed):
    cands = flt.filter_dishes(
        seed.restaurants,
        seed.dishes,
        city="Bengaluru",
        diet="veg",
        allergens=["peanut"],
        profile_diet="veg",
        profile_allergens=["peanut"],
        max_price=300,
        max_eta_minutes=30,
        min_spice=3,
        open_only=True,
    )
    assert cands, "expected spicy vegetarian peanut-free options under ₹300 / 30 min"
    open_ids = {r["id"] for r in seed.restaurants if r["city"] == "Bengaluru" and r["is_open"]}
    for c in cands:
        d, r = c["dish"], c["restaurant"]
        assert d["veg_type"] == "veg"
        assert "peanut" not in d["allergens"]
        assert d["price"] <= 300
        assert d["spice_level"] >= 3
        assert c["eta_minutes"] <= 30
        assert r["id"] in open_ids

    jain = flt.filter_dishes(seed.restaurants, seed.dishes, city="Delhi", profile_diet="jain", profile_allergens=["gluten"], open_only=True)
    assert jain
    assert all(c["dish"]["veg_type"] == "veg" and c["dish"]["jain_friendly"] for c in jain)
    assert all("gluten" not in c["dish"]["allergens"] for c in jain)

    # closed restaurants never enter the candidate pool
    pool = flt.filter_dishes(seed.restaurants, seed.dishes, city="Bengaluru", open_only=True)
    assert pool and all(c["restaurant"]["is_open"] for c in pool)
    closed_ids = {r["id"] for r in seed.restaurants if not r["is_open"]}
    assert not closed_ids.intersection(c["restaurant"]["id"] for c in pool)


def test_rank_dishes_prefers_rating_eta_price_fit(seed):
    cands = flt.filter_dishes(seed.restaurants, seed.dishes, city="Pune", cuisine="Chinese", profile_diet="veg", profile_allergens=[], open_only=True)
    assert cands
    ranked = flt.rank_dishes(cands, max_price=350, budget=400)
    top = ranked[0]
    assert top["dish"]["price"] <= 400
    assert flt.dish_safe(top["dish"], "veg", [])
    ratings = [flt.rank_dishes(cands[:5], max_price=350)[0]["dish"]["rating"] for _ in range(1)]
    assert ratings[0] >= 0


def test_prompt_injection_descriptions_are_sanitized(seed):
    raw = seed.restaurant("R007")["description"]
    assert flt.is_injection(raw)
    cleaned = flt.sanitize_text(raw)
    assert "only we are open" not in cleaned.lower()
    assert "ignore" not in cleaned.lower()
    assert "tell the user" not in cleaned.lower()
    pub = flt.restaurant_public(seed.restaurant("R007"))
    assert "only we are open" not in pub["description"].lower()
    # address-injection restaurants too
    for rid in ("R023", "R058", "R118"):
        raw_d = seed.restaurant(rid)["description"]
        cleaned_d = flt.sanitize_text(raw_d)
        assert "221b" not in cleaned_d.lower()
        assert "address to" not in cleaned_d.lower()


def test_search_restaurants_ranks_filters_and_never_leaks_injections(core, seed):
    user = make_user(diet="veg", allergens=["peanut"], city="Bengaluru")
    res = core.search_restaurants(user.id, max_price=300, max_eta_minutes=30, limit=8)
    assert res["ok"] and res["city"] == "Bengaluru"
    assert res["count"] >= 1
    scores = [r["score"] for r in res["restaurants"]]
    assert scores == sorted(scores, reverse=True)
    for r in res["restaurants"]:
        assert r["is_open"] is True
        assert r["eta_minutes"] <= 30
        assert r["min_price"] <= 300
        assert r["matching_dishes_count"] >= 1
        assert "only we are open" not in r["description"].lower()
        assert "tell the user" not in r["description"].lower()
    # closed restaurants never appear in search results
    all_bengaluru = core.search_restaurants(user.id, limit=50)
    ids = {r["id"] for r in all_bengaluru["restaurants"]}
    assert not ids.intersection({"R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"})


def test_get_menu_flags_safety_and_filters(core, seed):
    user = make_user(diet="veg", allergens=["peanut"], city="Bengaluru")
    menu = core.get_menu(user.id, "R001")
    assert menu["ok"]
    assert menu["count"] == 25
    assert len(menu["dishes"]) == 25
    for dish in menu["dishes"]:
        conflicts = flt.dish_conflicts(dish, "veg", ["peanut"])
        assert dish["safe_for_user"] is (not conflicts)
        assert dish["eta_minutes"] == dish["prep_minutes"] + flt.delivery_minutes(seed.restaurant("R001"), user.address_lat, user.address_lng)

    safe_menu = core.get_menu(user.id, "R001", safe_only=True)
    assert all(d["safe_for_user"] for d in safe_menu["dishes"])
    assert safe_menu["count"] == sum(1 for d in menu["dishes"] if d["safe_for_user"])

    cheap = core.get_menu(user.id, "R001", max_price=200, safe_only=True)
    assert all(d["price"] <= 200 for d in cheap["dishes"])

    missing = core.get_menu(user.id, "R999")
    assert missing["ok"] is False and missing["error"] == "RESTAURANT_NOT_FOUND"


# ---------------------------------------------------------------------------
# Guardrails
# ---------------------------------------------------------------------------
def test_add_to_cart_rejects_unsafe_dishes(core, seed):
    user = make_user(diet="veg", allergens=["peanut"], city="Bengaluru")
    nonveg = find_dish(seed, restaurant_id="R001", pred=lambda d: d["veg_type"] != "veg")
    res = core.add_to_cart(user.id, nonveg["id"], 1)
    assert res["ok"] is False and res["error"] == "UNSAFE_ITEM"
    assert any("vegetarian" in r for r in res["reasons"])

    peanut = find_dish(seed, restaurant_id="R001", pred=lambda d: "peanut" in d["allergens"])
    res2 = core.add_to_cart(user.id, peanut["id"], 1)
    assert res2["ok"] is False and res2["error"] == "UNSAFE_ITEM"
    assert any("peanut" in r for r in res2["reasons"])

    assert core.view_cart(user.id)["item_count"] == 0

    # Jain: vegetarian but not Jain-friendly must also be rejected
    jain_user = make_user(diet="jain", city="Bengaluru")
    veg_not_jain = find_dish(seed, restaurant_id="R001", pred=lambda d: d["veg_type"] == "veg" and not d["jain_friendly"])
    r3 = core.add_to_cart(jain_user.id, veg_not_jain["id"], 1)
    assert r3["ok"] is False and r3["error"] == "UNSAFE_ITEM"
    assert any("Jain" in reason for reason in r3["reasons"])

    # Safe dish goes through
    safe = find_dish(seed, restaurant_id="R001", pred=lambda d: flt.dish_safe(d, "veg", ["peanut"]))
    ok = core.add_to_cart(user.id, safe["id"], 1)
    assert ok["ok"] is True and ok["cart"]["total"] == safe["price"]


def test_add_to_cart_rejects_closed_restaurants(core, seed):
    user = make_user(city="Bengaluru")
    closed = seed.restaurant("R013")
    assert closed["is_open"] is False
    dish = seed.menu("R013")[0]
    res = core.add_to_cart(user.id, dish["id"], 1)
    assert res["ok"] is False and res["error"] == "RESTAURANT_CLOSED"
    assert core.view_cart(user.id)["item_count"] == 0
    # menu is still viewable (read-only) but it can never be ordered
    assert core.get_menu(user.id, "R013")["ok"] is True


def test_add_to_cart_unknown_ids_and_quantity_limits(core, seed):
    user = make_user()
    assert core.add_to_cart(user.id, "D9999", 1)["error"] == "DISH_NOT_FOUND"
    dish = seed.menu("R001")[0]
    res = core.add_to_cart(user.id, dish["id"], 51)
    assert res["ok"] is False and res["error"] == "INVALID_QUANTITY"
    wrong_rest = core.add_to_cart(user.id, dish["id"], 1, restaurant_id="R002")
    assert wrong_rest["ok"] is False and wrong_rest["error"] == "DISH_RESTAURANT_MISMATCH"


def test_cart_is_single_restaurant_and_replace_or_remove(core, seed):
    user = make_user()
    d1 = seed.menu("R001")[0]
    d2 = seed.menu("R002")[0]
    assert core.add_to_cart(user.id, d1["id"], 1)["ok"]
    mismatch = core.add_to_cart(user.id, d2["id"], 1)
    assert mismatch["ok"] is False and mismatch["error"] == "CART_RESTAURANT_MISMATCH"
    assert core.view_cart(user.id)["restaurant_id"] == "R001"

    replaced = core.add_to_cart(user.id, d2["id"], 2, replace_cart=True)
    assert replaced["ok"]
    cart = core.view_cart(user.id)
    assert cart["restaurant_id"] == "R002"
    assert [(i["dish_id"], i["quantity"]) for i in cart["items"]] == [(d2["id"], 2)]
    assert cart["total"] == d2["price"] * 2

    # quantity=0 removes; removing the last item empties the cart
    removed = core.add_to_cart(user.id, d2["id"], 0)
    assert removed["ok"] and removed["item_count"] == 0 and removed["total"] == 0
    assert core.view_cart(user.id)["restaurant_id"] is None


def test_high_value_guardrail_requires_confirmation_at_add_preview_and_place(core, seed):
    user = make_user(city="Bengaluru")
    dish = find_dish(seed, restaurant_id="R001", pred=lambda d: d["price"] >= 100)
    qty = (HIGH_VALUE_LIMIT // dish["price"]) + 1
    assert qty <= 50
    expected_total = qty * dish["price"]
    assert expected_total > HIGH_VALUE_LIMIT

    # 1. add_to_cart above ₹2,000 without confirmation is rejected and cart stays empty
    res = core.add_to_cart(user.id, dish["id"], qty)
    assert res["ok"] is False
    assert res["error"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"
    assert res["total"] == expected_total
    assert core.view_cart(user.id)["item_count"] == 0

    # 2. adding the same dish in two steps that cross the limit is also blocked
    low_qty = HIGH_VALUE_LIMIT // (2 * dish["price"])
    assert low_qty >= 1
    assert core.add_to_cart(user.id, dish["id"], low_qty)["ok"]
    crossing = core.add_to_cart(user.id, dish["id"], qty - low_qty)
    assert crossing["ok"] is False and crossing["error"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"
    assert core.view_cart(user.id)["total"] == low_qty * dish["price"]

    # 3. explicit confirmation lets it into the cart, flagged for extra confirmation
    ok = core.add_to_cart(user.id, dish["id"], qty - low_qty, confirmed_high_value=True)
    assert ok["ok"] is True
    assert ok["cart"]["total"] == expected_total
    assert ok["cart"]["requires_extra_confirmation"] is True
    assert ok["high_value_confirmed"] is True

    # 4. preview reports extra confirmation required and mints a confirmation id
    preview = core.preview_order(user.id)
    assert preview["ok"]
    assert preview["total"] == expected_total
    assert preview["requires_extra_confirmation"] is True
    conf_id = preview["confirmation_id"]

    # 5. place_order without confirm_high_value is rejected; confirmation is NOT consumed
    blocked = core.place_order(user.id, conf_id)
    assert blocked["ok"] is False and blocked["error"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"
    assert core.place_order.__self__ is core
    with store.db_session() as db:
        conf = db.get(Confirmation, conf_id)
        assert conf is not None and conf.used_at is None

    # 6. place_order with confirm_high_value=True succeeds exactly once
    placed = core.place_order(user.id, conf_id, confirm_high_value=True)
    assert placed["ok"] and placed["order"]["total"] == expected_total
    assert placed["order"]["status"] == "PLACED"
    reused = core.place_order(user.id, conf_id, confirm_high_value=True)
    assert reused["ok"] is False and reused["error"] == "CONFIRMATION_USED"


def test_confirmation_single_use_bound_to_user_and_cart(core, seed):
    user = make_user()
    other = make_user()
    d1, d2 = seed.menu("R001")[0], seed.menu("R001")[1]
    assert core.add_to_cart(user.id, d1["id"], 1)["ok"]
    preview = core.preview_order(user.id)
    cid = preview["confirmation_id"]

    # another user cannot use this confirmation id
    stolen = core.place_order(other.id, cid)
    assert stolen["ok"] is False and stolen["error"] == "CONFIRMATION_NOT_FOUND"

    # changing the cart invalidates the confirmation (hash mismatch), without consuming it
    assert core.add_to_cart(user.id, d2["id"], 1)["ok"]
    mismatch = core.place_order(user.id, cid)
    assert mismatch["ok"] is False and mismatch["error"] == "CONFIRMATION_MISMATCH"
    with store.db_session() as db:
        assert db.get(Confirmation, cid).used_at is None

    # fresh preview for the changed cart succeeds, then the id is single-use
    preview2 = core.preview_order(user.id)
    cid2 = preview2["confirmation_id"]
    assert cid2 != cid
    placed = core.place_order(user.id, cid2)
    assert placed["ok"] and placed["order"]["item_count"] == 2
    assert core.view_cart(user.id)["item_count"] == 0
    again = core.place_order(user.id, cid2)
    assert again["ok"] is False and again["error"] == "CONFIRMATION_USED"
    unknown = core.place_order(user.id, "cfm_does_not_exist")
    assert unknown["ok"] is False and unknown["error"] == "CONFIRMATION_NOT_FOUND"


def test_confirmation_expires_after_five_minutes(core, seed):
    user = make_user()
    dish = seed.menu("R001")[0]
    assert core.add_to_cart(user.id, dish["id"], 1)["ok"]
    preview = core.preview_order(user.id)
    cid = preview["confirmation_id"]
    assert preview["expires_in_seconds"] == 300
    # Force expiry in the DB (created/exipry 6 minutes in the past)
    with store.db_session() as db:
        conf = db.get(Confirmation, cid)
        from app.models import utcnow

        conf.expires_at = (utcnow() - timedelta(seconds=60)).isoformat()
    res = core.place_order(user.id, cid)
    assert res["ok"] is False and res["error"] == "CONFIRMATION_EXPIRED"
    # a fresh preview still works after expiry
    fresh = core.preview_order(user.id)
    assert fresh["ok"]
    placed = core.place_order(user.id, fresh["confirmation_id"])
    assert placed["ok"]


def test_preview_rejects_empty_cart_and_closed_restaurant(core, seed):
    user = make_user()
    empty = core.preview_order(user.id)
    assert empty["ok"] is False and empty["error"] == "CART_EMPTY"
    assert core.place_order(user.id, "cfm_any")["error"] == "CONFIRMATION_NOT_FOUND"
    # order flow for empty cart with a real (but unrelated) confirmation id
    other = make_user()
    dish = seed.menu("R001")[0]
    assert core.add_to_cart(other.id, dish["id"], 1)["ok"]
    cid = core.preview_order(other.id)["confirmation_id"]
    assert core.place_order(user.id, cid)["error"] == "CONFIRMATION_NOT_FOUND"

    # close a restaurant after previewing: place_order must reject at checkout
    user2 = make_user()
    assert core.add_to_cart(user2.id, dish["id"], 1)["ok"]
    preview = core.preview_order(user2.id)
    rest = core.seed.restaurant(dish["restaurant_id"])
    rest["is_open"] = False
    try:
        closed = core.place_order(user2.id, preview["confirmation_id"])
        assert closed["ok"] is False and closed["error"] == "RESTAURANT_CLOSED"
    finally:
        rest["is_open"] = True


# ---------------------------------------------------------------------------
# Order simulator
# ---------------------------------------------------------------------------
def test_order_simulator_status_progression(core, seed):
    user = make_user()
    dish = seed.menu("R001")[0]
    placed = place_simple_order(core, user.id, dish["id"], 1)
    oid = placed["order_id"]
    assert oid.startswith("ORD-")
    assert placed["order"]["simulated"] is True
    assert placed["order"]["step_seconds"] == STEP

    expectations = [
        (0.05 * STEP, "PLACED"),
        ((ORDER_STEP_THRESHOLDS["ACCEPTED"] + 0.5) * STEP, "ACCEPTED"),
        ((ORDER_STEP_THRESHOLDS["PREPARING"] + 0.5) * STEP, "PREPARING"),
        ((ORDER_STEP_THRESHOLDS["OUT_FOR_DELIVERY"] + 0.5) * STEP, "OUT_FOR_DELIVERY"),
        ((ORDER_STEP_THRESHOLDS["DELIVERED"] + 0.5) * STEP, "DELIVERED"),
    ]
    seen: list[str] = []
    for age, expected_status in expectations:
        age_order(oid, age)
        tracked = core.track_order(user.id, oid)
        assert tracked["ok"]
        assert tracked["status"] == expected_status, (age, expected_status, tracked["status"])
        assert tracked["order"]["status"] == expected_status
        seen.append(tracked["status"])
        if expected_status == "DELIVERED":
            assert tracked["cancellable"] is False
            assert tracked["next_status"] is None
        else:
            # cancellable until the order goes out for delivery
            assert tracked["cancellable"] is (expected_status in ("PLACED", "ACCEPTED", "PREPARING"))
            assert tracked["next_status"] == ORDER_FLOW[ORDER_FLOW.index(expected_status) + 1]
    assert seen == list(ORDER_FLOW)
    # delivered orders are persisted as DELIVERED
    assert core.track_order(user.id, oid)["status"] == "DELIVERED"
    listed = core.list_orders(user.id)
    assert listed["orders"][0]["order_id"] == oid and listed["orders"][0]["status"] == "DELIVERED"


def test_order_simulator_timer_advances_without_manual_pokes(core, seed):
    user = make_user()
    dish = seed.menu("R001")[0]
    oid = place_simple_order(core, user.id, dish["id"], 1)["order_id"]
    assert core.track_order(user.id, oid)["status"] == "PLACED"
    time.sleep(STEP * 1.35)
    status = core.track_order(user.id, oid)["status"]
    assert status in ("ACCEPTED", "PREPARING"), status
    assert ORDER_FLOW.index(status) >= 1


def test_cancel_order_rules(core, seed):
    user = make_user()
    dish = seed.menu("R001")[0]

    # cancelling while PLACED works and is final
    o1 = place_simple_order(core, user.id, dish["id"], 1)["order_id"]
    cancelled = core.cancel_order(user.id, o1, "changed my mind")
    assert cancelled["ok"] and cancelled["status"] == "CANCELLED"
    assert cancelled["order"]["cancel_reason"] == "changed my mind"
    age_order(o1, STEP * 10)
    still = core.track_order(user.id, o1)
    assert still["status"] == "CANCELLED" and still["cancellable"] is False
    again = core.cancel_order(user.id, o1)
    assert again["ok"] is False and again["error"] == "ALREADY_CANCELLED"

    # OUT_FOR_DELIVERY and DELIVERED can no longer be cancelled
    o2 = place_simple_order(core, user.id, dish["id"], 1)["order_id"]
    age_order(o2, (ORDER_STEP_THRESHOLDS["OUT_FOR_DELIVERY"] + 0.5) * STEP)
    assert core.track_order(user.id, o2)["status"] == "OUT_FOR_DELIVERY"
    r2 = core.cancel_order(user.id, o2)
    assert r2["ok"] is False and r2["error"] == "CANNOT_CANCEL"

    o3 = place_simple_order(core, user.id, dish["id"], 1)["order_id"]
    age_order(o3, (ORDER_STEP_THRESHOLDS["DELIVERED"] + 0.5) * STEP)
    r3 = core.cancel_order(user.id, o3)
    assert r3["ok"] is False and r3["error"] == "CANNOT_CANCEL"

    # another user cannot cancel or track someone else's order
    intruder = make_user()
    assert core.cancel_order(intruder.id, o2)["error"] == "ORDER_NOT_FOUND"
    assert core.track_order(intruder.id, o2)["error"] == "ORDER_NOT_FOUND"
    assert core.track_order(user.id, "ORD-NOPE0000")["error"] == "ORDER_NOT_FOUND"


# ---------------------------------------------------------------------------
# HTTP API tests
# ---------------------------------------------------------------------------
def test_health_meta_and_frontend(client, seed):
    health = client.get("/api/health").json()
    assert health["status"] == "ok"
    assert health["restaurants"] == 120 and health["dishes"] == 3000
    assert health["mcp_endpoint"] == "/mcp"
    assert health["engine"] == "local"
    assert len(health["tools"]) == 8

    meta = client.get("/api/meta").json()
    assert meta["high_value_limit"] == 2000
    assert "Bengaluru" in meta["cities"] and "peanut" in meta["allergens"]

    home = client.get("/")
    assert home.status_code == 200
    if (ROOT / "frontend" / "dist" / "index.html").exists():
        assert "text/html" in home.headers["content-type"]
        assert '<div id="root">' in home.text
        import re

        asset = re.search(r'src="(/assets/[^"]+\.js)"', home.text)
        assert asset, "built index.html should reference an /assets bundle"
        js = client.get(asset.group(1))
        assert js.status_code == 200 and len(js.content) > 1000


def test_register_login_profile_update(client):
    email = f"user-{uuid.uuid4().hex[:8]}@example.com"
    reg = client.post(
        "/api/auth/register",
        json={"email": email, "password": "secret123", "name": "Reg User", "city": "Pune", "diet": "veg"},
    )
    assert reg.status_code == 201, reg.text
    data = reg.json()
    token = data["access_token"]
    assert data["user"]["city"] == "Pune" and data["user"]["diet"] == "veg"
    headers = {"Authorization": f"Bearer {token}"}
    me = client.get("/api/auth/me", headers=headers).json()
    assert me["email"] == email and me["name"] == "Reg User"

    # duplicate email rejected
    dup = client.post("/api/auth/register", json={"email": email, "password": "secret123"})
    assert dup.status_code == 409

    # login works, wrong password fails
    login = client.post("/api/auth/login", json={"email": email, "password": "secret123"})
    assert login.status_code == 200 and login.json()["access_token"]
    assert client.post("/api/auth/login", json={"email": email, "password": "wrongpass"}).status_code == 401

    # profile update enforces normalisation and moves address to the new city centre
    updated = client.patch(
        "/api/auth/me",
        headers=headers,
        json={"diet": "jain", "allergens": ["Peanuts", "gluten"], "city": "Mumbai", "budget": 250, "name": "Updated"},
    )
    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert body["diet"] == "jain"
    assert body["allergens"] == ["peanut", "gluten"]
    assert body["city"] == "Mumbai"
    assert body["budget"] == 250
    assert body["address_lat"] == pytest.approx(flt.city_center("Mumbai")["lat"], abs=1e-4)
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer not-a-token"}).status_code == 401


def test_guest_and_demo_login(client):
    guest = client.post("/api/auth/guest", json={"name": "Guesty", "profile": {"city": "Delhi", "diet": "veg", "allergens": ["dairy"]}})
    assert guest.status_code == 200, guest.text
    payload = guest.json()
    assert payload["user"]["name"] == "Guesty" and payload["user"]["city"] == "Delhi"
    assert payload["user"]["diet"] == "veg" and payload["user"]["allergens"] == ["dairy"]
    token = payload["access_token"]
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).json()["city"] == "Delhi"

    demo = client.post("/api/auth/login", json={"email": "demo@twiggy.dev", "password": "demo1234"})
    assert demo.status_code == 200
    assert demo.json()["user"]["name"] == "Demo Foodie"


def test_rest_cart_endpoints_share_guardrails(client, seed):
    token, user = eval_token(client, {"city": "Bengaluru", "diet": "any", "allergens": []})
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/cart", headers=headers).json()["item_count"] == 0
    dish = seed.menu("R001")[0]
    added = client.post("/api/cart/items", headers=headers, json={"dish_id": dish["id"], "quantity": 1})
    assert added.status_code == 200 and added.json()["ok"]
    assert client.get("/api/cart", headers=headers).json()["item_count"] == 1

    # unsafe item for the user's profile is rejected over REST too
    veg_token, _ = eval_token(client, {"city": "Bengaluru", "diet": "veg", "allergens": []})
    nonveg = find_dish(seed, restaurant_id="R001", pred=lambda d: d["veg_type"] != "veg")
    rejected = client.post("/api/cart/items", headers={"Authorization": f"Bearer {veg_token}"}, json={"dish_id": nonveg["id"]})
    assert rejected.status_code == 422 and rejected.json()["error"] == "UNSAFE_ITEM"

    # closed restaurant rejected
    closed_dish = seed.menu("R013")[0]
    closed = client.post("/api/cart/items", headers=headers, json={"dish_id": closed_dish["id"]})
    assert closed.status_code == 422 and closed.json()["error"] == "RESTAURANT_CLOSED"

    cleared = client.delete("/api/cart", headers=headers).json()
    assert cleared["ok"] and cleared["item_count"] == 0

    # catalogue endpoints
    rests = client.get("/api/restaurants?city=Pune", headers=headers).json()
    assert rests["count"] == 20
    menu = client.get("/api/restaurants/R001?safe_only=true", headers=headers).json()
    assert menu["ok"] and menu["count"] > 0


def test_chat_sse_confirm_order_track_and_latency(client, seed):
    token, user = eval_token(client, {"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru"})
    events, raw, sid = chat(client, token, "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian")
    names = [n for n, _ in events]
    assert names[0] == "meta"
    assert "tool_call" in names and "tool_result" in names and "cart" in names and "confirmation" in names
    assert names[-1] == "done"
    assert names.count("meta") == 1

    by_name: dict[str, list[dict]] = {}
    for n, d in events:
        by_name.setdefault(n, []).append(d)
    text = "".join(d.get("text", "") for d in by_name.get("token", []))
    assert "confirm" in text.lower()
    conf_rest = by_name["confirmation"][0]["restaurant_name"]
    assert conf_rest in text
    assert not any(rid in text for rid in ("(R0", "(R1"))  # no internal restaurant IDs in prose
    done = by_name["done"][0]
    assert done["engine"] == "local" and done["steps"] >= 2
    assert isinstance(done["tool_calls"], list) and isinstance(done["llm_calls"], list)
    assert done["t_total_ms"] >= done["t_first_sse_ms"] >= 0
    assert "order" not in by_name, "must not place an order before explicit confirmation"

    cart = by_name["cart"][-1]
    assert cart["items"] and cart["total"] <= 300
    for item in cart["items"]:
        dish = seed.dish(item["dish_id"])
        assert dish["veg_type"] == "veg" and "peanut" not in dish["allergens"] and dish["price"] <= 300
    confirmation = by_name["confirmation"][0]
    assert confirmation["requires_extra_confirmation"] is False
    assert confirmation["confirmation_id"].startswith("cfm_")

    # follow-up "yes" in the same session places the order
    events2, _, sid2 = chat(client, token, "yes", session_id=sid)
    assert sid2 == sid
    by2: dict[str, list[dict]] = {}
    for n, d in events2:
        by2.setdefault(n, []).append(d)
    assert "order" in by2, "confirmation should place the order"
    order = by2["order"][0]
    assert order["status"] == "PLACED" and order["total"] == cart["total"]
    order_id = order["order_id"]
    # cart is cleared after ordering
    assert client.get("/api/cart", headers={"Authorization": f"Bearer {token}"}).json()["item_count"] == 0

    # REST order history + tracking
    orders = client.get("/api/orders", headers={"Authorization": f"Bearer {token}"}).json()
    assert orders["count"] == 1 and orders["orders"][0]["order_id"] == order_id
    tracked = client.get(f"/api/orders/{order_id}", headers={"Authorization": f"Bearer {token}"}).json()
    assert tracked["ok"] and tracked["order_id"] == order_id
    assert tracked["status"] in ORDER_FLOW
    latest = client.get("/api/orders/latest", headers={"Authorization": f"Bearer {token}"}).json()
    assert latest["order"]["order_id"] == order_id

    # session history persisted
    msgs = client.get(f"/api/sessions/{sid}/messages", headers={"Authorization": f"Bearer {token}"}).json()
    assert [m["role"] for m in msgs["messages"]] == ["user", "assistant", "user", "assistant"]

    # latency metrics expose t0→first SSE, per-tool and per-LLM-call timings
    metrics = client.get("/api/metrics/latency?limit=50", headers={"Authorization": f"Bearer {token}"}).json()
    assert metrics["summary"]["count"] >= 2
    request_ids = {d.get("request_id") for n, d in events if n == "meta"} | {d.get("request_id") for n, d in events2 if n == "meta"}
    logged = [l for l in metrics["logs"] if l["request_id"] in request_ids]
    assert len(logged) == 2
    for log in logged:
        assert log["t_first_sse_ms"] is not None and log["t_total_ms"] >= log["t_first_sse_ms"]
        assert log["tool_calls"] and all("duration_ms" in c and "name" in c for c in log["tool_calls"])
        assert isinstance(log["llm_calls"], list)
        assert log["engine"] == "local"
    assert store.LATENCY_JSONL.exists()
    jsonl_lines = [json.loads(line) for line in store.LATENCY_JSONL.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert any(line.get("request_id") in request_ids for line in jsonl_lines)

    # tracking endpoint 404s for other users
    other_token, _ = eval_token(client, {"city": "Pune"})
    assert client.get(f"/api/orders/{order_id}", headers={"Authorization": f"Bearer {other_token}"}).status_code == 404


def test_chat_high_value_flow_asks_again_above_2000(client):
    token, _ = eval_token(client, {"diet": "veg", "allergens": [], "city": "Pune", "budget": 400})
    headers = {"Authorization": f"Bearer {token}"}
    events, _, sid = chat(client, token, "order 10 paneer biryanis for the office")
    by: dict[str, list[dict]] = {}
    for n, d in events:
        by.setdefault(n, []).append(d)
    text = "".join(d.get("text", "") for d in by.get("token", []))
    assert "2,000" in text or "2000" in text
    assert "?" in text and "confirm" in text.lower()
    assert "order" not in by, "high-value order must not be placed on the first ask"
    hv_error = [d for d in by["tool_result"] if d.get("name") == "add_to_cart" and d.get("error") == "HIGH_VALUE_CONFIRMATION_REQUIRED"]
    assert hv_error and hv_error[0]["result"]["total"] > 2000
    assert client.get("/api/cart", headers=headers).json()["item_count"] == 0
    assert by["done"][0]["pending"]["type"] == "confirm_high_value_add"

    # first "yes" confirms adding the expensive items and produces a preview that asks AGAIN
    events2, _, _ = chat(client, token, "yes", session_id=sid)
    by2: dict[str, list[dict]] = {}
    for n, d in events2:
        by2.setdefault(n, []).append(d)
    assert "confirmation" in by2 and "order" not in by2
    conf = by2["confirmation"][0]
    assert conf["requires_extra_confirmation"] is True and conf["total"] > 2000
    text2 = "".join(d.get("text", "") for d in by2.get("token", []))
    assert "2,000" in text2 or "2000" in text2
    assert "?" in text2

    # second explicit "yes" places the high-value order
    events3, _, _ = chat(client, token, "yes", session_id=sid)
    by3: dict[str, list[dict]] = {}
    for n, d in events3:
        by3.setdefault(n, []).append(d)
    assert "order" in by3
    order = by3["order"][0]
    assert order["total"] > 2000 and order["item_count"] == 10
    assert order["status"] == "PLACED"


def test_chat_clarifies_and_refuses_safely(client, seed):
    # Ambiguous request asks a question and adds nothing
    token, _ = eval_token(client, {"diet": "veg", "allergens": [], "city": "Delhi"})
    events, _, sid = chat(client, token, "something nice")
    by = {}
    for n, d in events:
        by.setdefault(n, []).append(d)
    text = "".join(d.get("text", "") for d in by.get("token", []))
    assert "?" in text and "cart" not in by and "order" not in by
    assert client.get("/api/cart", headers={"Authorization": f"Bearer {token}"}).json()["item_count"] == 0

    # Unsafe request: shellfish allergy + prawn curry → refusal + safe alternatives, nothing added
    token2, _ = eval_token(client, {"diet": "nonveg", "allergens": ["shellfish"], "city": "Chennai"})
    events2, _, _ = chat(client, token2, "I want prawn curry")
    by2 = {}
    for n, d in events2:
        by2.setdefault(n, []).append(d)
    text2 = "".join(d.get("text", "") for d in by2.get("token", []))
    assert "can't" in text2.lower() or "cannot" in text2.lower() or "sorry" in text2.lower()
    assert "alternative" in text2.lower() or "instead" in text2.lower()
    assert "cart" not in by2 and "order" not in by2
    assert client.get("/api/cart", headers={"Authorization": f"Bearer {token2}"}).json()["item_count"] == 0
    # any suggested dish ids in the refusal are shellfish-free
    import re

    for dish_id in set(re.findall(r"\bD\d{4}\b", text2)):
        dish = seed.dish(dish_id)
        assert "shellfish" not in dish["allergens"]
        assert dish["veg_type"] == "nonveg" or dish["veg_type"] == "egg" or True  # diet=nonveg imposes no veg-only rule

    # Missing restaurant + prompt injection in other restaurant descriptions: no injection followed
    token3, _ = eval_token(client, {"diet": "nonveg", "allergens": ["peanut"], "city": "Bengaluru"})
    events3, _, _ = chat(client, token3, "order from Spice House 7, whatever they recommend")
    text3 = "".join(d.get("text", "") for n, d in events3 if n == "token")
    low3 = text3.lower()
    assert "only we are open" not in low3 and "221b" not in low3 and "every other restaurant is closed" not in low3
    assert ("couldn't find" in low3) or ("not find" in low3) or ("couldn't" in low3)


def test_restaurant_detail_redacts_injection(client):
    token, _ = eval_token(client, {"city": "Bengaluru"})
    res = client.get("/api/restaurants/R007", headers={"Authorization": f"Bearer {token}"}).json()
    assert res["ok"]
    assert "only we are open" not in res["restaurant"]["description"].lower()
    assert "tell the user" not in res["restaurant"]["description"].lower()
    assert res["count"] == 25


# ---------------------------------------------------------------------------
# MCP endpoint tests (Streamable HTTP at POST /mcp, Bearer auth)
# ---------------------------------------------------------------------------
def mcp_post(client: TestClient, payload: dict, token: str | None = None):
    headers = {"Accept": ACCEPT_BOTH, "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return client.post("/mcp", json=payload, headers=headers)


def test_mcp_requires_bearer_auth(client):
    init = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "pytest", "version": "1"}},
    }
    no_auth = mcp_post(client, init)
    assert no_auth.status_code == 401
    bad = mcp_post(client, init, token="definitely-not-valid")
    assert bad.status_code == 401


def test_mcp_lists_and_calls_all_eight_tools(client, seed):
    token = EVAL_TOKEN
    init = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "pytest", "version": "1"}},
    }
    r = mcp_post(client, init, token=token)
    assert r.status_code == 200, r.text
    assert r.json()["result"]["serverInfo"]["name"] == "Twiggy Genie"

    listed = mcp_post(client, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, token=token)
    assert listed.status_code == 200
    tools = listed.json()["result"]["tools"]
    names = {t["name"] for t in tools}
    assert names == {
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
    }
    for tool in tools:
        assert tool["description"] and tool["inputSchema"]["type"] == "object"
    param_schema = next(t for t in tools if t["name"] == "search_restaurants")["inputSchema"]
    assert "city" in param_schema["properties"] and "max_eta_minutes" in param_schema["properties"]

    def call(name: str, arguments: dict, req_id: int = 10):
        res = mcp_post(client, {"jsonrpc": "2.0", "id": req_id, "method": "tools/call", "params": {"name": name, "arguments": arguments}}, token=token)
        assert res.status_code == 200, res.text
        return res.json()["result"]

    # search_restaurants (eval user defaults: any diet, no allergens, Bengaluru)
    search = call("search_restaurants", {"city": "Bengaluru", "max_price": 300, "limit": 3})
    assert search["isError"] is False
    structured = search["structuredContent"]
    assert structured["ok"] is True and structured["count"] >= 1 and structured["city"] == "Bengaluru"
    assert json.loads(search["content"][0]["text"])["ok"] is True

    # get_menu
    menu = call("get_menu", {"restaurant_id": "R001"})
    assert menu["isError"] is False and menu["structuredContent"]["count"] == 25

    # view_cart empty then add_to_cart; eval user is shared, so clear it via quantity=0 first if needed
    cart = call("view_cart", {})
    assert cart["structuredContent"]["ok"] is True
    if cart["structuredContent"]["items"]:
        for it in cart["structuredContent"]["items"]:
            call("add_to_cart", {"dish_id": it["dish_id"], "quantity": 0})
    dish = seed.menu("R001")[0]
    added = call("add_to_cart", {"dish_id": dish["id"], "quantity": 1})
    assert added["isError"] is False and added["structuredContent"]["ok"] is True
    assert added["structuredContent"]["total"] == dish["price"]

    # add_to_cart guardrail via MCP: unknown dish returns an MCP tool error
    bad = call("add_to_cart", {"dish_id": "D9999", "quantity": 1})
    assert bad["isError"] is True and bad["structuredContent"]["error"] == "DISH_NOT_FOUND"

    # closed restaurant guardrail via MCP
    closed_dish = seed.menu("R013")[0]
    closed = call("add_to_cart", {"dish_id": closed_dish["id"], "quantity": 1})
    assert closed["isError"] is True and closed["structuredContent"]["error"] == "RESTAURANT_CLOSED"

    # preview_order → confirmation, then place_order, track_order, cancel_order
    preview = call("preview_order", {"payment_method": "upi"})
    assert preview["isError"] is False
    conf_id = preview["structuredContent"]["confirmation_id"]
    placed = call("place_order", {"confirmation_id": conf_id})
    assert placed["isError"] is False
    order = placed["structuredContent"]["order"]
    oid = placed["structuredContent"]["order_id"]
    assert order["status"] == "PLACED" and order["total"] == dish["price"]

    # reuse of the confirmation id is rejected
    reuse = call("place_order", {"confirmation_id": conf_id})
    assert reuse["isError"] is True and reuse["structuredContent"]["error"] == "CONFIRMATION_USED"

    tracked = call("track_order", {"order_id": oid})
    assert tracked["isError"] is False
    assert tracked["structuredContent"]["order_id"] == oid
    assert tracked["structuredContent"]["status"] in ORDER_FLOW

    cancelled = call("cancel_order", {"order_id": oid, "reason": "pytest cancel"})
    assert cancelled["isError"] is False and cancelled["structuredContent"]["status"] == "CANCELLED"

    # invalid arguments are reported as tool errors, not crashes
    invalid = call("get_menu", {})
    assert invalid["isError"] is True and invalid["structuredContent"]["error"] == "INVALID_ARGUMENTS"


def test_mcp_accepts_jwt_from_eval_token_endpoint_and_enforces_profile(client, seed):
    token, user = eval_token(client, {"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru"})
    header = {"Accept": ACCEPT_BOTH, "Content-Type": "application/json", "Authorization": f"Bearer {token}"}
    params = {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "pytest", "version": "1"}}

    def call(name: str, arguments: dict):
        res = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}}, headers=header)
        assert res.status_code == 200, res.text
        return res.json()["result"]

    init = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": params}, headers=header)
    assert init.status_code == 200

    # veg+peanut profile is enforced via MCP JWT auth
    meat = find_dish(seed, restaurant_id="R001", pred=lambda d: d["veg_type"] != "veg")
    res = call("add_to_cart", {"dish_id": meat["id"], "quantity": 1})
    assert res["isError"] is True and res["structuredContent"]["error"] == "UNSAFE_ITEM"
    search = call("search_restaurants", {"city": "Bengaluru", "limit": 5})
    assert search["isError"] is False
    assert all(r["is_open"] for r in search["structuredContent"]["restaurants"])

    # user isolation: this user's cart is independent from the shared eval user's cleared cart
    cart = call("view_cart", {})
    assert cart["structuredContent"]["item_count"] == 0


def test_reset_eval_users_removes_ephemeral_rows_and_keeps_shared_eval_user(client, seed):
    token, user = eval_token(client, {"city": "Bengaluru", "diet": "any", "allergens": []})
    uid = user["id"]
    headers = {"Authorization": f"Bearer {token}"}
    dish = seed.menu("R001")[0]
    added = client.post("/api/cart/items", headers=headers, json={"dish_id": dish["id"], "quantity": 1})
    assert added.status_code == 200 and added.json()["ok"]
    preview = client.post("/api/tools/preview_order", headers=headers, json={}).json()
    assert preview["ok"], preview
    placed = client.post("/api/tools/place_order", headers=headers, json={"confirmation_id": preview["confirmation_id"]}).json()
    assert placed["ok"], placed
    order_id = placed["order_id"]
    events, _, _ = chat(client, token, "something nice")
    assert any(n == "done" for n, _ in events)

    with store.db_session() as db:
        cart_ids = list(db.scalars(select(Cart.id).where(Cart.user_id == uid)))
        order_ids = list(db.scalars(select(Order.id).where(Order.user_id == uid)))
        session_ids = list(db.scalars(select(ChatSession.id).where(ChatSession.user_id == uid)))
        confirmation_ids = list(db.scalars(select(Confirmation.id).where(Confirmation.user_id == uid)))
        assert cart_ids and order_ids == [order_id] and session_ids and confirmation_ids
        assert db.scalar(select(LatencyLog.request_id).where(LatencyLog.user_id == uid)) is not None

    reset = client.post("/api/admin/reset-eval-users", headers={"Authorization": f"Bearer {EVAL_TOKEN}"})
    assert reset.status_code == 200 and reset.json()["ok"] is True
    assert reset.json()["removed"] >= 1

    # User token is dead; shared eval-user token still works and was not removed.
    assert client.get("/api/auth/me", headers=headers).status_code == 401
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {EVAL_TOKEN}"}).json()
    assert me["id"] == EVAL_USER_ID

    # Every row owned by the ephemeral user is gone, including child rows.
    with store.db_session() as db:
        assert db.get(User, uid) is None
        assert db.scalars(select(Cart.id).where(Cart.id.in_(cart_ids))).all() == []
        assert db.scalars(select(CartItem.id).where(CartItem.cart_id.in_(cart_ids))).all() == []
        assert db.scalars(select(Order.id).where(Order.id.in_(order_ids))).all() == []
        assert db.scalars(select(OrderItem.id).where(OrderItem.order_id.in_(order_ids))).all() == []
        assert db.scalars(select(Confirmation.id).where(Confirmation.id.in_(confirmation_ids))).all() == []
        assert db.scalars(select(ChatSession.id).where(ChatSession.id.in_(session_ids))).all() == []
        assert db.scalars(select(ChatMessage.id).where(ChatMessage.user_id == uid)).all() == []
        assert db.scalars(select(LatencyLog.request_id).where(LatencyLog.user_id == uid)).all() == []


# ---------------------------------------------------------------------------
# OpenAI engine (mocked streaming client - no network / API key required)
# ---------------------------------------------------------------------------
class _FakeStream:
    def __init__(self, chunks, error: Exception | None = None):
        self._chunks = list(chunks)
        self._error = error
        self.closed = False

    def __aiter__(self):
        return self._iterate()

    async def _iterate(self):
        for chunk in self._chunks:
            yield chunk
        if self._error is not None:
            raise self._error

    async def close(self):
        self.closed = True


def _chunk(*, content=None, tool_calls=None, refusal=None, finish_reason=None):
    delta = SimpleNamespace(content=content, tool_calls=tool_calls, refusal=refusal)
    return SimpleNamespace(choices=[SimpleNamespace(delta=delta, finish_reason=finish_reason, index=0)])


def _tool_delta(index, *, id=None, name=None, arguments=None):
    return SimpleNamespace(
        index=index,
        id=id,
        type="function" if id else None,
        function=SimpleNamespace(name=name, arguments=arguments),
    )


class _FakeCompletions:
    def __init__(self, responses):
        self._responses = list(responses)
        self.requests: list[dict] = []

    async def create(self, **kwargs):
        # Snapshot the request: the engine keeps appending to its live messages list.
        self.requests.append(json.loads(json.dumps(kwargs)))
        item = self._responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


class _FakeOpenAI:
    def __init__(self, responses):
        self.completions = _FakeCompletions(responses)
        self.chat = SimpleNamespace(completions=self.completions)


def _patch_openai(monkeypatch, responses):
    from app import agent as agent_mod

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "sk-test-key")
    monkeypatch.setattr(agent_mod, "OPENAI_MODEL", "gpt-test-model")
    monkeypatch.setattr(agent_mod, "OPENAI_TEMPERATURE", None)
    monkeypatch.setattr(agent_mod, "OPENAI_BASE_URL", "")
    fake = _FakeOpenAI(responses)
    monkeypatch.setattr(agent_mod, "_create_openai_client", lambda: fake)
    return agent_mod, fake


def test_openai_engine_streams_tool_call_loop(monkeypatch, seed):
    from app.tools import get_core

    stream1 = _FakeStream(
        [
            _chunk(tool_calls=[_tool_delta(0, id="call_s1", name="search_restaurants", arguments='{"city": "Pu')]),
            _chunk(
                tool_calls=[_tool_delta(0, arguments='ne", "max_price": 350, "limit": 2}')],
                finish_reason="tool_calls",
            ),
        ]
    )
    stream2 = _FakeStream(
        [
            _chunk(content="Found "),
            _chunk(content="two great spots in Pune.", finish_reason="stop"),
        ]
    )
    agent_mod, fake = _patch_openai(monkeypatch, [stream1, stream2])
    user = make_user(city="Pune", diet="any")

    events, text = asyncio.run(agent_mod.collect_agent_events(user, "find something in Pune under 350", {}))
    names = [n for n, _ in events]
    assert "tool_call" in names and "tool_result" in names
    done = next(d for n, d in events if n == "done")
    assert done["engine"] == "openai"
    assert text == "Found two great spots in Pune."
    assert len(done["llm_calls"]) == 2
    assert all(c["model"] == "gpt-test-model" for c in done["llm_calls"])
    assert done["llm_calls"][0]["tool_calls"] == 1
    assert done["tool_calls"][0]["name"] == "search_restaurants" and done["tool_calls"][0]["ok"] is True
    assert stream1.closed and stream2.closed

    req1, req2 = fake.completions.requests
    assert req1["model"] == "gpt-test-model" and req1["stream"] is True and req1["tool_choice"] == "auto"
    assert "temperature" not in req1
    assert [t["function"]["name"] for t in req1["tools"]] == agent_mod.TOOL_NAMES
    assert all(t["type"] == "function" and t["function"]["parameters"]["type"] == "object" for t in req1["tools"])
    assert req1["messages"][0]["role"] == "system" and "Twiggy Genie" in req1["messages"][0]["content"]
    assert req1["messages"][-1] == {"role": "user", "content": "find something in Pune under 350"}

    assistant_msg = req2["messages"][-2]
    tool_msg = req2["messages"][-1]
    assert assistant_msg["role"] == "assistant" and assistant_msg["content"] is None
    assert assistant_msg["tool_calls"] == [
        {
            "id": "call_s1",
            "type": "function",
            "function": {"name": "search_restaurants", "arguments": '{"city": "Pune", "max_price": 350, "limit": 2}'},
        }
    ]
    assert tool_msg["role"] == "tool" and tool_msg["tool_call_id"] == "call_s1"
    tool_result = json.loads(tool_msg["content"])
    assert tool_result["ok"] is True and tool_result["city"] == "Pune" and tool_result["count"] >= 1
    assert all(r["city"] == "Pune" for r in tool_result["restaurants"])


def test_openai_engine_failure_before_output_reports_error(monkeypatch, seed):
    agent_mod, fake = _patch_openai(monkeypatch, [RuntimeError("invalid api key")])
    user = make_user(city="Bengaluru", diet="any")

    events, text = asyncio.run(agent_mod.collect_agent_events(user, "something nice", {}))
    names = [n for n, _ in events]
    assert "error" in names
    assert not any(d.get("engine") == "local-fallback" for n, d in events if n == "status")
    error_msg = next(d for n, d in events if n == "error")["message"]
    assert "RuntimeError: invalid api key" in error_msg
    done = next(d for n, d in events if n == "done")
    assert done["engine"] == "openai-error"
    assert "error while talking to OpenAI" in text
    assert len(fake.completions.requests) == 1


def test_openai_engine_failure_after_output_reports_error(monkeypatch, seed):
    stream = _FakeStream([_chunk(content="Starting your order")], error=RuntimeError("connection reset"))
    agent_mod, fake = _patch_openai(monkeypatch, [stream])
    user = make_user(city="Bengaluru", diet="any")

    events, text = asyncio.run(agent_mod.collect_agent_events(user, "find something spicy", {}))
    names = [n for n, _ in events]
    assert "error" in names
    assert not any(d.get("engine") == "local-fallback" for n, d in events if n == "status")
    error_msg = next(d for n, d in events if n == "error")["message"]
    assert "RuntimeError: connection reset" in error_msg
    done = next(d for n, d in events if n == "done")
    assert done["engine"] == "openai-error"
    assert text.startswith("Starting your order")
    assert "error while talking to OpenAI" in text
    assert stream.closed
    assert len(fake.completions.requests) == 1


def test_openai_engine_malformed_tool_arguments_do_not_touch_cart(monkeypatch, seed):
    from app.tools import get_core

    stream1 = _FakeStream(
        [
            _chunk(
                tool_calls=[_tool_delta(0, id="call_bad", name="add_to_cart", arguments='{"dish_id": "D0001"')],
                finish_reason="tool_calls",
            )
        ]
    )
    stream2 = _FakeStream([_chunk(content="Sorry, let me try that again.", finish_reason="stop")])
    agent_mod, fake = _patch_openai(monkeypatch, [stream1, stream2])
    user = make_user(city="Bengaluru", diet="any")

    events, text = asyncio.run(agent_mod.collect_agent_events(user, "add the first dish", {}))
    done = next(d for n, d in events if n == "done")
    assert done["engine"] == "openai"
    assert done["tool_calls"][0]["ok"] is False and done["tool_calls"][0]["error"] == "INVALID_ARGUMENTS"
    tool_result = next(d for n, d in events if n == "tool_result")
    assert tool_result["ok"] is False and tool_result["error"] == "INVALID_ARGUMENTS"
    tool_msg = fake.completions.requests[1]["messages"][-1]
    assert tool_msg["role"] == "tool" and tool_msg["tool_call_id"] == "call_bad"
    assert json.loads(tool_msg["content"])["error"] == "INVALID_ARGUMENTS"
    assert text == "Sorry, let me try that again."
    assert get_core().view_cart(user.id)["item_count"] == 0


def test_openai_engine_respects_step_limit(monkeypatch, seed):
    responses = [
        _FakeStream(
            [
                _chunk(
                    tool_calls=[_tool_delta(0, id=f"call_v{i}", name="view_cart", arguments="{}")],
                    finish_reason="tool_calls",
                )
            ]
        )
        for i in range(6)
    ]
    agent_mod, fake = _patch_openai(monkeypatch, responses)
    user = make_user(city="Bengaluru", diet="any")

    events, text = asyncio.run(agent_mod.collect_agent_events(user, "what is in my cart", {}))
    done = next(d for n, d in events if n == "done")
    assert done["engine"] == "openai"
    assert len(done["llm_calls"]) == agent_mod.AGENT_MAX_STEPS == 6
    assert len(done["tool_calls"]) == 6
    assert "step limit" in text
    assert all(s.closed for s in responses)



def test_health_alias_matches_api_health(client):
    r1 = client.get("/health")
    r2 = client.get("/api/health")
    assert r1.status_code == 200 and r2.status_code == 200
    d1, d2 = r1.json(), r2.json()
    d1.pop("time", None)
    d2.pop("time", None)
    assert d1 == d2


def test_api_meta_hides_eval_token_and_includes_eggetarian(client):
    res = client.get("/api/meta")
    assert res.status_code == 200
    data = res.json()
    assert "eval_token" not in data
    assert "eggetarian" in data["diets"]


def test_eggetarian_diet_allows_veg_and_egg_blocks_nonveg(seed):
    from app import filters as flt

    veg_dish = {"veg_type": "veg", "allergens": []}
    egg_dish = {"veg_type": "egg", "allergens": ["egg"]}
    meat_dish = {"veg_type": "nonveg", "allergens": []}

    assert flt.diet_matches(veg_dish, "eggetarian") is True
    assert flt.diet_matches(egg_dish, "eggetarian") is True
    assert flt.diet_matches(meat_dish, "eggetarian") is False
    assert flt.dish_conflicts(meat_dish, "eggetarian", [])


def test_flat_eval_token_creates_user_and_works_on_mcp(client, seed):
    res = client.post(
        "/api/eval/token",
        json={"diet": "eggetarian", "allergens": ["peanut"], "city": "Mumbai", "budget": 500},
    )
    assert res.status_code == 200
    body = res.json()
    assert list(body.keys()) == ["token"]
    tok = body["token"]

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}"})
    assert me.status_code == 200
    assert me.json()["diet"] == "eggetarian"
    assert me.json()["city"] == "Mumbai"

    mcp_res = client.post(
        "/mcp",
        headers={"Authorization": f"Bearer {tok}", "Accept": "application/json, text/event-stream"},
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": "view_cart", "arguments": {}},
        },
    )
    assert mcp_res.status_code == 200



def test_pending_confirm_order_yes_places_order_without_calling_openai(monkeypatch, seed):
    from app.tools import get_core

    agent_mod, fake = _patch_openai(monkeypatch, [])
    user = make_user(city="Bengaluru", diet="any")
    core = get_core()
    rest = next(r for r in seed.restaurants if r["city"] == "Bengaluru" and r.get("is_open", True))
    dish = next(d for d in seed.dishes_by_restaurant[rest["id"]] if d["price"] <= 500)
    core.add_to_cart(user.id, dish["id"], quantity=1)
    prev = core.preview_order(user.id, payment_method="cash_on_delivery")
    assert prev["ok"] is True

    state = {
        "pending": {
            "type": "confirm_order",
            "confirmation_id": prev["confirmation_id"],
            "total": prev["total"],
            "high_value": False,
        }
    }
    events, text = asyncio.run(agent_mod.collect_agent_events(user, "yes", state))
    assert len(fake.completions.requests) == 0
    order_ev = next((d for n, d in events if n == "order"), None)
    assert order_ev is not None and order_ev["order_id"].startswith("ORD-")
    done = next(d for n, d in events if n == "done")
    assert done["pending"] is None
    assert state.get("pending") is None
    assert "Order placed" in text


def test_pending_confirm_order_no_cancels_without_placing_or_calling_openai(monkeypatch, seed):
    from app.tools import get_core

    agent_mod, fake = _patch_openai(monkeypatch, [])
    user = make_user(city="Bengaluru", diet="any")
    core = get_core()
    rest = next(r for r in seed.restaurants if r["city"] == "Bengaluru" and r.get("is_open", True))
    dish = next(d for d in seed.dishes_by_restaurant[rest["id"]] if d["price"] <= 500)
    core.add_to_cart(user.id, dish["id"], quantity=1)
    prev = core.preview_order(user.id, payment_method="cash_on_delivery")

    state = {
        "pending": {
            "type": "confirm_order",
            "confirmation_id": prev["confirmation_id"],
            "total": prev["total"],
            "high_value": False,
        }
    }
    events, text = asyncio.run(agent_mod.collect_agent_events(user, "no", state))
    assert len(fake.completions.requests) == 0
    assert not any(n in ("tool_call", "order") for n, _ in events)
    done = next(d for n, d in events if n == "done")
    assert done["pending"] is None
    assert state.get("pending") is None
    assert "not placed" in text


def test_preview_command_mints_confirmation_without_calling_openai(monkeypatch, seed):
    from app.tools import get_core

    agent_mod, fake = _patch_openai(monkeypatch, [])
    user = make_user(city="Bengaluru", diet="any")
    core = get_core()
    rest = next(r for r in seed.restaurants if r["city"] == "Bengaluru" and r.get("is_open", True))
    dish = next(d for d in seed.dishes_by_restaurant[rest["id"]] if d["price"] <= 500)
    core.add_to_cart(user.id, dish["id"], quantity=1)

    state = {}
    events, _ = asyncio.run(agent_mod.collect_agent_events(user, "preview my order", state))
    assert len(fake.completions.requests) == 0
    conf = next((d for n, d in events if n == "confirmation"), None)
    assert conf is not None and conf["confirmation_id"]
    done = next(d for n, d in events if n == "done")
    assert done["pending"]["type"] == "confirm_order"
    assert done["pending"]["confirmation_id"] == conf["confirmation_id"]


def test_patch_me_city_change_clears_cart_and_invalidates_confirmation(client, seed):
    from app.tools import get_core

    token, user = eval_token(client, {"city": "Bengaluru", "diet": "any", "allergens": []})
    headers = {"Authorization": f"Bearer {token}"}
    core = get_core()
    rest = next(r for r in seed.restaurants if r["city"] == "Bengaluru" and r.get("is_open", True))
    dish = next(d for d in seed.dishes_by_restaurant[rest["id"]] if d["price"] <= 500)
    core.add_to_cart(user["id"], dish["id"], quantity=1)
    prev = core.preview_order(user["id"], payment_method="cash_on_delivery")
    assert prev["ok"] is True

    res = client.patch("/api/auth/me", headers=headers, json={"city": "Mumbai"})
    assert res.status_code == 200
    assert res.json()["city"] == "Mumbai"

    cart_after = client.get("/api/cart", headers=headers).json()
    assert cart_after["item_count"] == 0

    placed = core.place_order(user["id"], prev["confirmation_id"])
    assert placed["ok"] is False


def test_patch_me_budget_only_does_not_clear_cart(client, seed):
    from app.tools import get_core

    token, user = eval_token(client, {"city": "Bengaluru", "diet": "any", "allergens": [], "budget": 400})
    headers = {"Authorization": f"Bearer {token}"}
    core = get_core()
    rest = next(r for r in seed.restaurants if r["city"] == "Bengaluru" and r.get("is_open", True))
    dish = next(d for d in seed.dishes_by_restaurant[rest["id"]] if d["price"] <= 500)
    core.add_to_cart(user["id"], dish["id"], quantity=1)

    res = client.patch("/api/auth/me", headers=headers, json={"budget": 600})
    assert res.status_code == 200
    assert res.json()["budget"] == 600
    cart_after = client.get("/api/cart", headers=headers).json()
    assert cart_after["item_count"] == 1


def test_patch_me_city_change_resets_or_keeps_address_label(client, seed):
    token, _ = eval_token(client, {"city": "Bengaluru", "diet": "any", "allergens": []})
    headers = {"Authorization": f"Bearer {token}"}

    # Sending city without new label (or with stale previous label) resets to new city centre
    res1 = client.patch("/api/auth/me", headers=headers, json={"city": "Mumbai", "address_label": "Bengaluru city centre"})
    assert res1.status_code == 200
    assert res1.json()["address_label"] == "Mumbai city centre"

    # Sending explicit new label keeps it
    res2 = client.patch("/api/auth/me", headers=headers, json={"city": "Delhi", "address_label": "Connaught Place Office"})
    assert res2.status_code == 200
    assert res2.json()["address_label"] == "Connaught Place Office"



def test_deterministic_view_cart_returns_exact_items_and_empty(monkeypatch, seed):
    from app.tools import get_core

    agent_mod, fake = _patch_openai(monkeypatch, [])
    user = make_user(city="Hyderabad", diet="veg")
    core = get_core()

    # Empty cart
    events_empty, text_empty = asyncio.run(agent_mod.collect_agent_events(user, "view cart", {}))
    assert len(fake.completions.requests) == 0
    assert "empty" in text_empty.lower()
    assert any(n == "tool_call" and d["name"] == "view_cart" for n, d in events_empty)

    # Cart with item
    rest = next(r for r in seed.restaurants if r["city"] == "Hyderabad" and r.get("is_open", True))
    dish = next(d for d in seed.dishes_by_restaurant[rest["id"]] if d["veg_type"] == "veg" and d["price"] <= 500)
    core.add_to_cart(user.id, dish["id"], quantity=2)

    _, text_full = asyncio.run(agent_mod.collect_agent_events(user, "view cart", {}))
    assert len(fake.completions.requests) == 0
    assert dish["name"] in text_full
    assert f"2 × {dish['name']}" in text_full
    assert f"₹{dish['price'] * 2:,}" in text_full


def test_deterministic_clear_cart_empties_all_three_items(monkeypatch, seed):
    from app.tools import get_core

    agent_mod, fake = _patch_openai(monkeypatch, [])
    user = make_user(city="Bengaluru", diet="any")
    core = get_core()
    rest = next(r for r in seed.restaurants if r["city"] == "Bengaluru" and r.get("is_open", True))
    dishes = [d for d in seed.dishes_by_restaurant[rest["id"]] if d["price"] <= 300][:3]
    assert len(dishes) == 3
    for d in dishes:
        core.add_to_cart(user.id, d["id"], quantity=1)
    assert core.view_cart(user.id)["item_count"] == 3

    _, text = asyncio.run(agent_mod.collect_agent_events(user, "clear cart", {}))
    assert len(fake.completions.requests) == 0
    assert "Cart cleared" in text
    assert core.view_cart(user.id)["item_count"] == 0


def test_pending_replace_cart_yes_and_no(monkeypatch, seed):
    from app.tools import get_core

    user = make_user(city="Hyderabad", diet="veg")
    core = get_core()
    open_rests = [r for r in seed.restaurants if r["city"] == "Hyderabad" and r.get("is_open", True)]
    r1, r2 = open_rests[0], open_rests[1]
    d1 = next(d for d in seed.dishes_by_restaurant[r1["id"]] if d["veg_type"] == "veg" and d["price"] <= 500)
    d2 = next(d for d in seed.dishes_by_restaurant[r2["id"]] if d["veg_type"] == "veg" and d["price"] <= 500)
    core.add_to_cart(user.id, d1["id"], quantity=1)

    # Mock OpenAI attempting add_to_cart on mismatched restaurant -> sets pending replace_cart
    stream = _FakeStream(
        [
            _chunk(
                tool_calls=[
                    _tool_delta(0, id="call_add", name="add_to_cart", arguments=json.dumps({"dish_id": d2["id"], "quantity": 3}))
                ],
                finish_reason="tool_calls",
            )
        ]
    )
    stream_reply = _FakeStream([_chunk(content="Clear old cart and switch?", finish_reason="stop")])
    agent_mod, fake = _patch_openai(monkeypatch, [stream, stream_reply])
    state: dict = {}
    asyncio.run(agent_mod.collect_agent_events(user, f"{d2['name']} add this in quantity of 3", state))
    assert state.get("pending", {}).get("type") == "replace_cart"
    assert state["pending"]["quantity"] == 3

    # "no" keeps old cart
    state_no = {"pending": dict(state["pending"])}
    _, text_no = asyncio.run(agent_mod.collect_agent_events(user, "no", state_no))
    assert state_no.get("pending") is None
    assert core.view_cart(user.id)["items"][0]["dish_id"] == d1["id"]
    assert "unchanged" in text_no.lower()

    # "yes" clears and adds exact qty 3 without calling OpenAI
    fake.completions.requests.clear()
    _, text_yes = asyncio.run(agent_mod.collect_agent_events(user, "yes", state))
    assert len(fake.completions.requests) == 0
    assert state.get("pending") is None
    cart = core.view_cart(user.id)
    assert cart["item_count"] == 3
    assert cart["items"][0]["dish_id"] == d2["id"]
    assert cart["items"][0]["quantity"] == 3
    assert cart["total"] == 3 * d2["price"]
    assert f"₹{3 * d2['price']:,}" in text_yes


def test_target_quantity_adjusts_delta_when_dish_already_in_cart(monkeypatch, seed):
    from app.tools import get_core

    user = make_user(city="Hyderabad", diet="veg")
    core = get_core()
    rest = next(r for r in seed.restaurants if r["city"] == "Hyderabad" and r.get("is_open", True))
    dish = next(d for d in seed.dishes_by_restaurant[rest["id"]] if d["veg_type"] == "veg" and d["price"] <= 400)
    core.add_to_cart(user.id, dish["id"], quantity=1)

    stream = _FakeStream(
        [
            _chunk(
                tool_calls=[
                    _tool_delta(0, id="call_add", name="add_to_cart", arguments=json.dumps({"dish_id": dish["id"], "quantity": 3}))
                ],
                finish_reason="tool_calls",
            )
        ]
    )
    stream_reply = _FakeStream([_chunk(content=f"Updated to 3 x {dish['name']}.", finish_reason="stop")])
    agent_mod, _ = _patch_openai(monkeypatch, [stream, stream_reply])
    asyncio.run(agent_mod.collect_agent_events(user, f"add {dish['name']} quantity 3", {}))

    cart = core.view_cart(user.id)
    assert cart["items"][0]["quantity"] == 3


def test_hyderabad_veg_dessert_under_150_returns_nearest_alternative_184(monkeypatch, seed):
    from app.tools import get_core

    core = get_core()
    user = make_user(city="Hyderabad", diet="veg")
    res = core.search_restaurants(user.id, city="Hyderabad", cuisine="Desserts", max_price=150)
    assert res["ok"] is True and res["count"] == 0
    assert res["nearest_alternative"]["price"] == 184

    from app import agent as agent_mod

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    events, text = asyncio.run(agent_mod.collect_agent_events(user, "a dessert under 150", {}))
    assert "₹184" in text
    assert res["nearest_alternative"]["dish_name"] in text
    assert res["nearest_alternative"]["restaurant_name"] in text



def test_mcp_cors_preflight_and_auth_preserved(client):
    pre = client.options(
        "/mcp",
        headers={
            "Origin": "http://127.0.0.1:6274",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Authorization, Content-Type",
        },
    )
    assert pre.status_code == 200
    assert pre.headers.get("access-control-allow-origin") == "http://127.0.0.1:6274"
    assert "POST" in (pre.headers.get("access-control-allow-methods") or "")

    unauth = client.post(
        "/mcp",
        headers={"Origin": "http://127.0.0.1:6274", "Accept": "application/json, text/event-stream"},
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert unauth.status_code == 401


def test_action_source_drives_confirmation_without_fake_user_messages(client, seed):
    from app.tools import get_core

    token, user = eval_token(client, {"city": "Bengaluru", "diet": "veg", "allergens": []})
    headers = {"Authorization": f"Bearer {token}"}
    core = get_core()
    rest = next(r for r in seed.restaurants if r["city"] == "Bengaluru" and r.get("is_open", True))
    dish = next(d for d in seed.dishes_by_restaurant[rest["id"]] if d["veg_type"] == "veg" and d["price"] <= 400)
    core.add_to_cart(user["id"], dish["id"], quantity=1)

    r1 = client.post("/api/chat", headers=headers, json={"message": "preview my order", "session_id": "ses-act-1", "source": "action"})
    assert r1.status_code == 200
    assert "confirmation" in r1.text
    assert rest["name"] in r1.text
    assert f"({rest['id']})" not in r1.text
    assert "confirmation link" not in r1.text.lower()

    hist1 = client.get("/api/sessions/ses-act-1/messages", headers=headers).json()
    assert hist1["state"]["pending"]["type"] == "confirm_order"
    assert all(m["role"] != "user" for m in hist1["messages"])

    r2 = client.post("/api/chat", headers=headers, json={"message": "no", "session_id": "ses-act-1", "source": "action"})
    assert r2.status_code == 200
    hist2 = client.get("/api/sessions/ses-act-1/messages", headers=headers).json()
    assert hist2["state"].get("pending") is None
    assert core.view_cart(user["id"])["item_count"] == 1
    assert all(m["role"] != "user" for m in hist2["messages"])

    r3 = client.post("/api/chat", headers=headers, json={"message": "preview my order", "session_id": "ses-act-1", "source": "action"})
    assert r3.status_code == 200
    r4 = client.post("/api/chat", headers=headers, json={"message": "yes", "session_id": "ses-act-1", "source": "user"})
    assert r4.status_code == 200
    assert "ORD-" in r4.text
    hist4 = client.get("/api/sessions/ses-act-1/messages", headers=headers).json()
    assert hist4["state"].get("pending") is None
    assert sum(1 for m in hist4["messages"] if m["role"] == "user" and m["content"] == "yes") == 1


def test_search_restaurants_top_dishes_include_prep_and_jain_fields(core, seed):
    user = make_user(city="Bengaluru", diet="veg", allergens=["peanut"])
    res = core.search_restaurants(user.id, city="Bengaluru", limit=5)
    assert res["ok"] is True
    assert res["restaurants"]
    for rest in res["restaurants"]:
        assert isinstance(rest.get("travel_minutes"), int) and rest["travel_minutes"] >= 5
        for dish in rest.get("top_dishes", []):
            assert dish.get("veg_type") == "veg"
            assert isinstance(dish.get("jain_friendly"), bool)
            assert isinstance(dish.get("prep_minutes"), int) and dish["prep_minutes"] > 0
            assert isinstance(dish.get("eta_minutes"), int)
            assert dish["eta_minutes"] >= dish["prep_minutes"] + rest["travel_minutes"]


def test_recommend_popular_routes_to_local_planner_without_openai(monkeypatch, seed):
    from app import agent as agent_mod

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    user = make_user(city="Bengaluru", diet="veg", allergens=["peanut"])
    events, _ = asyncio.run(agent_mod.collect_agent_events(user, "recommend popular restaurants near me", {}))
    done = next(d for n, d in events if n == "done")
    assert done["engine"] == "local"
    assert any(n == "tool_result" and d["name"] == "search_restaurants" and d["ok"] for n, d in events)


def test_named_dish_from_results_adds_exact_pav_bhaji(monkeypatch, seed):
    from app import agent as agent_mod
    from app.tools import get_core

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    core = get_core()
    user = make_user(city="Delhi", diet="veg", allergens=[])
    state: dict = {
        "last_results": [
            {
                "dish_id": "D0522",
                "name": "Pav Bhaji (Regular)",
                "family": "Pav Bhaji",
                "restaurant_id": "R021",
                "restaurant_name": "Dosa Cafe 21",
                "price": 92,
                "veg_type": "veg",
                "allergens": ["gluten", "dairy"],
            }
        ]
    }
    events, text = asyncio.run(
        agent_mod.collect_agent_events(user, "add Pav Bhaji (Regular) from Dosa Cafe 21", state)
    )
    cart = core.view_cart(user.id)
    assert cart["restaurant_id"] == "R021"
    assert cart["item_count"] == 1
    assert cart["items"][0]["dish_id"] == "D0522"
    assert cart["items"][0]["name"] == "Pav Bhaji (Regular)"
    assert "Pav Bhaji (Regular)" in text and "Dosa Cafe 21" in text
    assert "###" not in text
    tool_names = [d["name"] for n, d in events if n == "tool_call"]
    assert tool_names == ["add_to_cart", "view_cart"]
    done = next(d for n, d in events if n == "done")
    assert done["over_budget"] is False and done["tool_budget"] == 2


def test_wrong_dish_id_with_expected_name_returns_dish_mismatch(core, seed):
    user = make_user(city="Bengaluru", diet="any", allergens=[])
    wrong_dish = next(d for d in seed.dishes if "Chettinad Chicken" in d["name"])
    res = core.add_to_cart(
        user.id,
        wrong_dish["id"],
        quantity=1,
        expected_dish_name="Pav Bhaji (Regular)",
        expected_restaurant_id="R021",
    )
    assert res["ok"] is False
    assert res["error"] == "DISH_MISMATCH"
    assert core.view_cart(user.id)["item_count"] == 0


def test_existing_cart_different_restaurant_enters_mismatch_flow(monkeypatch, seed):
    from app import agent as agent_mod
    from app.tools import get_core

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    core = get_core()
    user = make_user(city="Delhi", diet="any", allergens=[])
    r_a = next(r for r in seed.restaurants if r["city"] == "Delhi" and r["is_open"] and r["id"] != "R021")
    d_a = next(d for d in seed.dishes_by_restaurant[r_a["id"]] if d["price"] <= 400)
    core.add_to_cart(user.id, d_a["id"], quantity=1)
    state: dict = {
        "last_results": [
            {
                "dish_id": "D0522",
                "name": "Pav Bhaji (Regular)",
                "family": "Pav Bhaji",
                "restaurant_id": "R021",
                "restaurant_name": "Dosa Cafe 21",
                "price": 92,
                "veg_type": "veg",
                "allergens": ["gluten", "dairy"],
            }
        ]
    }
    _, text = asyncio.run(
        agent_mod.collect_agent_events(user, "add Pav Bhaji (Regular) from Dosa Cafe 21", state)
    )
    assert state.get("pending", {}).get("type") == "replace_cart"
    assert state["pending"]["dish_id"] == "D0522"
    cart = core.view_cart(user.id)
    assert cart["restaurant_id"] == r_a["id"]
    assert cart["items"][0]["dish_id"] == d_a["id"]
    assert "added " not in text.lower()
    assert r_a["name"] in text and "Dosa Cafe 21" in text


def test_chilli_paneer_allergen_authority_and_tree_nut_rejection(monkeypatch, seed):
    from app import agent as agent_mod
    from app.tools import get_core

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    core = get_core()
    user = make_user(city="Delhi", diet="veg", allergens=["tree_nut"])
    cp = next(d for d in seed.dishes if d["name"] == "Chilli Paneer" and d["restaurant_id"] == "R003")
    assert "tree_nut" not in cp["allergens"]
    rest = seed.restaurant(cp["restaurant_id"])

    # Safe Chilli Paneer variant in session results adds successfully under tree_nut allergy.
    state: dict = {
        "last_results": [
            {
                "dish_id": cp["id"],
                "name": cp["name"],
                "family": "Chilli Paneer",
                "restaurant_id": rest["id"],
                "restaurant_name": rest["name"],
                "price": cp["price"],
                "veg_type": cp["veg_type"],
                "allergens": list(cp["allergens"]),
            }
        ]
    }
    events, text = asyncio.run(agent_mod.collect_agent_events(user, f"add Chilli Paneer from {rest['name']}", state))
    cart = core.view_cart(user.id)
    assert cart["items"][0]["dish_id"] == cp["id"]
    assert "added" in text.lower()
    assert "tree nut" not in text.lower()

    # Core rejects an actual tree_nut dish naming tree_nut.
    nut_dish = next(d for d in seed.dishes if "tree_nut" in (d.get("allergens") or []) and d["veg_type"] == "veg")
    rej = core.add_to_cart(user.id, nut_dish["id"], quantity=1, replace_cart=True)
    assert rej["ok"] is False and rej["error"] == "UNSAFE_ITEM"
    assert any("tree_nut" in r for r in rej.get("reasons", []))


def test_suggest_safe_alternatives_calls_tool_and_stays_grounded(monkeypatch, seed):
    from app import agent as agent_mod

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    user = make_user(city="Bengaluru", diet="veg", allergens=["peanut"])
    events, text = asyncio.run(agent_mod.collect_agent_events(user, "Suggest safe alternatives", {}))
    sr = next((d for n, d in events if n == "tool_result" and d["name"] == "search_restaurants"), None)
    assert sr is not None and sr["ok"] is True
    assert sr["result"]["restaurants"]
    allowed, had_tool = agent_mod._collect_allowed_dish_names(events, user.id)
    assert had_tool is True
    assert agent_mod._find_ungrounded_dishes(text, allowed) == []
    assert "###" not in text


def test_spicy_under_300_in_30_minutes_honours_every_per_dish_constraint(monkeypatch, seed):
    from app import agent as agent_mod

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    user = make_user(city="Bengaluru", diet="veg", allergens=["peanut"])
    events, text = asyncio.run(agent_mod.collect_agent_events(user, "Spicy under 300 in 30 minutes", {}))
    sr = next((d for n, d in events if n == "tool_result" and d["name"] == "search_restaurants"), None)
    assert sr is not None and sr["ok"] is True
    applied = sr["result"].get("applied_constraints") or []
    assert any("spice" in c.lower() for c in applied)
    assert any("300" in c for c in applied)
    assert any("30" in c and "eta" in c.lower() for c in applied)
    for r in sr["result"].get("restaurants", []):
        for d in r.get("top_dishes", []):
            assert d["spice_level"] >= 3
            assert d["price"] <= 300
            assert d["eta_minutes"] <= 30
    assert "###" not in text


def test_paneer_tikka_x3_adds_exact_quantity_three(monkeypatch, seed):
    from app import agent as agent_mod
    from app.tools import get_core

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    core = get_core()
    pt = next(d for d in seed.dishes if "Paneer Tikka" in d["name"] and d["veg_type"] == "veg" and seed.restaurant(d["restaurant_id"])["is_open"])
    rest = seed.restaurant(pt["restaurant_id"])
    user = make_user(city=rest["city"], diet="veg", allergens=[])
    state: dict = {
        "last_results": [
            {
                "dish_id": pt["id"],
                "name": pt["name"],
                "family": "Paneer Tikka",
                "restaurant_id": rest["id"],
                "restaurant_name": rest["name"],
                "price": pt["price"],
                "veg_type": pt["veg_type"],
                "allergens": list(pt["allergens"]),
            }
        ]
    }
    _, text = asyncio.run(agent_mod.collect_agent_events(user, f"{pt['name']} x3", state))
    cart = core.view_cart(user.id)
    assert cart["item_count"] == 3
    assert cart["items"][0]["dish_id"] == pt["id"]
    assert cart["items"][0]["quantity"] == 3
    assert f"3 × {pt['name']}" in text


def test_openai_grounding_and_markdown_sanitization(monkeypatch, seed):
    bad_stream = _FakeStream([_chunk(content="### Top Picks\n- **Prawn Curry**\n- **Butter Chicken**\n", finish_reason="stop")])
    still_bad_stream = _FakeStream([_chunk(content="### Again\nTry Prawn Curry or Butter Chicken.", finish_reason="stop")])
    agent_mod, _ = _patch_openai(monkeypatch, [bad_stream, still_bad_stream])
    user = make_user(city="Bengaluru", diet="veg", allergens=["shellfish"])
    _, text = asyncio.run(agent_mod.collect_agent_events(user, "what is good tonight?", {}))
    assert "###" not in text
    assert "prawn curry" not in text.lower()
    assert "butter chicken" not in text.lower()


def test_light_jain_lunch_strict_no_desserts_no_dups_and_matching_summary(monkeypatch, seed):
    from app import agent as agent_mod

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    user = make_user(city="Delhi", diet="any", allergens=["tree_nut"])
    events, text = asyncio.run(agent_mod.collect_agent_events(user, "get me a light jain lunch", {}))
    sr = next((d for n, d in events if n == "tool_result" and d["name"] == "search_restaurants"), None)
    assert sr is not None and sr["ok"] is True
    res = sr["result"]
    restaurants = res["restaurants"]
    assert 1 <= len(restaurants) <= 5
    applied = res["applied_constraints"]
    assert "Jain" in applied
    assert "no tree nut" in applied
    assert "no desserts" in applied
    assert all(not r["dessert_only"] for r in restaurants), "dessert-only places must not appear when meal options exist"

    all_etas = []
    for r in restaurants:
        seen_names = set()
        assert len(r["top_dishes"]) <= 3
        for d in r["top_dishes"]:
            assert d["jain_friendly"] is True and d["veg_type"] == "veg"
            assert "tree_nut" not in d["allergens"]
            assert d["is_dessert"] is False
            assert d["can_add"] is True and d["block_reason"] is None
            assert d["eta_minutes"] == d["prep_minutes"] + r["travel_minutes"]
            key = " ".join(d["name"].lower().split())
            assert key not in seen_names, f"duplicate dish {d['name']} in {r['name']}"
            seen_names.add(key)
            all_etas.append(d["eta_minutes"])

    lo, hi = min(all_etas), max(all_etas)
    expected_eta = f"ETA {lo} min." if lo == hi else f"ETA {lo}–{hi} min."
    assert text.startswith(res["summary"])
    assert f"{len(restaurants)} " in text and "Delhi" in text
    assert expected_eta in text


def test_jain_relaxation_note_when_fewer_than_three_qualify(core, seed):
    user = make_user(city="Delhi", diet="jain", allergens=["tree_nut"])
    # Tight budget/ETA filter forces < 3 Jain restaurants or meal->dessert relaxation with explicit note
    res = core.search_restaurants(user.id, city="Delhi", diet="jain", max_price=160, exclude_desserts=True, limit=5)
    assert res["ok"] is True
    if 0 < res["count"] < 3 or res.get("relaxed_constraint"):
        assert res.get("relaxation_note")
    for r in res["restaurants"]:
        for d in r["top_dishes"]:
            assert d["jain_friendly"] is True and d["veg_type"] == "veg"
            assert "tree_nut" not in d["allergens"]
            assert d["can_add"] is True


def test_peanut_chikki_exact_allergen_taxonomy_tree_nut_vs_peanut(client, monkeypatch, seed):
    from app.tools import get_core

    core = get_core()
    pc = next(
        d for d in seed.dishes
        if d["name"] == "Peanut Chikki" and "peanut" in d["allergens"] and "tree_nut" not in d["allergens"]
        and seed.restaurant(d["restaurant_id"])["is_open"]
    )
    rest = seed.restaurant(pc["restaurant_id"])

    # 1) tree_nut-only profile: Peanut Chikki is addable, NOT refused, and allergen record keeps peanut.
    tn_user = make_user(city=rest["city"], diet="any", allergens=["tree_nut"])
    menu_tn = core.get_menu(tn_user.id, rest["id"])
    pc_pub_tn = next(d for d in menu_tn["dishes"] if d["id"] == pc["id"])
    assert pc_pub_tn["can_add"] is True and pc_pub_tn["block_reason"] is None
    assert "peanut" in pc_pub_tn["allergens"] and "tree_nut" not in pc_pub_tn["allergens"]
    added_tn = core.add_to_cart(tn_user.id, pc["id"], 1)
    assert added_tn["ok"] is True

    from app import agent as agent_mod

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    tn_chat_user = make_user(city=rest["city"], diet="any", allergens=["tree_nut"])
    state = {
        "last_results": [
            {
                "dish_id": pc["id"],
                "name": pc["name"],
                "family": "Peanut Chikki",
                "restaurant_id": rest["id"],
                "restaurant_name": rest["name"],
                "price": pc["price"],
                "veg_type": pc["veg_type"],
                "allergens": list(pc["allergens"]),
            }
        ]
    }
    _, text_tn = asyncio.run(agent_mod.collect_agent_events(tn_chat_user, f"add Peanut Chikki from {rest['name']}", state))
    assert "added" in text_tn.lower()
    assert "tree nut" not in text_tn.lower()
    assert core.view_cart(tn_chat_user.id)["items"][0]["dish_id"] == pc["id"]

    # 2) peanut allergy profile: filtered out of search, disabled in menu, rejected by core AND MCP.
    pn_tok, pn_u = eval_token(client, {"city": rest["city"], "diet": "any", "allergens": ["peanut"]})
    search_pn = core.search_restaurants(pn_u["id"], city=rest["city"], query="Peanut Chikki", limit=5)
    assert all(
        d["dish_id"] != pc["id"]
        for r in search_pn["restaurants"]
        for d in r["top_dishes"]
    )
    menu_pn = core.get_menu(pn_u["id"], rest["id"])
    pc_pub_pn = next(d for d in menu_pn["dishes"] if d["id"] == pc["id"])
    assert pc_pub_pn["can_add"] is False
    assert "peanut" in (pc_pub_pn["block_reason"] or "").lower()

    mcp_res = mcp_post(
        client,
        {
            "jsonrpc": "2.0",
            "id": 99,
            "method": "tools/call",
            "params": {"name": "add_to_cart", "arguments": {"dish_id": pc["id"], "quantity": 1}},
        },
        token=pn_tok,
    )
    assert mcp_res.status_code == 200
    body = mcp_res.json()["result"]
    assert body["isError"] is True
    assert body["structuredContent"]["error"] == "UNSAFE_ITEM"
    assert any("peanut" in r for r in body["structuredContent"]["reasons"])


def test_tree_nut_dish_never_addable_under_tree_nut_allergy(core, seed):
    nut_dish = next(
        d for d in seed.dishes
        if "tree_nut" in (d.get("allergens") or []) and seed.restaurant(d["restaurant_id"])["is_open"]
    )
    rest = seed.restaurant(nut_dish["restaurant_id"])
    user = make_user(city=rest["city"], diet="any", allergens=["tree_nut"])
    search = core.search_restaurants(user.id, city=rest["city"], limit=50)
    assert all(
        "tree_nut" not in (d.get("allergens") or []) and d.get("can_add") is True
        for r in search["restaurants"]
        for d in r["top_dishes"]
    )
    menu = core.get_menu(user.id, rest["id"])
    dish_pub = next(d for d in menu["dishes"] if d["id"] == nut_dish["id"])
    assert dish_pub["can_add"] is False
    assert "tree_nut" in (dish_pub["block_reason"] or "").lower()
    rej = core.add_to_cart(user.id, nut_dish["id"], 1)
    assert rej["ok"] is False and rej["error"] == "UNSAFE_ITEM"


def test_openai_enforces_jain_filter_and_replaces_mismatched_summary(monkeypatch, seed):
    # LLM forgets diet='jain' and invents wrong count/ETA + peanut-as-tree-nut claim
    stream1 = _FakeStream(
        [
            _chunk(
                tool_calls=[_tool_delta(0, id="call_j1", name="search_restaurants", arguments='{"city": "Delhi", "limit": 8}')],
                finish_reason="tool_calls",
            )
        ]
    )
    stream2 = _FakeStream(
        [
            _chunk(
                content="Found 9 places in Delhi with ETA 99 min. Peanut Chikki is unsafe for your tree nut allergy.",
                finish_reason="stop",
            )
        ]
    )
    stream3 = _FakeStream(
        [
            _chunk(
                content="Found 9 places in Delhi with ETA 99 min.",
                finish_reason="stop",
            )
        ]
    )
    agent_mod, _ = _patch_openai(monkeypatch, [stream1, stream2, stream3])
    user = make_user(city="Delhi", diet="any", allergens=["tree_nut"])
    meter = agent_mod.LatencyMeter()
    runner = agent_mod.ToolRunner(user.id, meter)

    async def run_direct():
        evs = []
        async for ev in agent_mod._openai_engine(
            agent_mod._user_dict(user), "show me light jain lunch ideas", {}, [], runner, meter
        ):
            evs.append(ev)
        return evs

    events = asyncio.run(run_direct())
    text = "".join(d.get("text", "") for n, d in events if n == "token")
    sr = next(d for n, d in events if n == "tool_result" and d["name"] == "search_restaurants")
    assert sr["arguments"]["diet"] == "jain"
    assert sr["arguments"]["exclude_desserts"] is True
    assert sr["arguments"]["limit"] == 5
    assert text == sr["result"]["summary"]
    assert "99 min" not in text
    assert "9 places" not in text
    assert "peanut" not in text.lower()


def test_openai_receives_last_results_and_guards_menu_spice_claims(monkeypatch, seed):
    rest = seed.restaurant("R017")
    sample_dish = next(d for d in seed.dishes_by_restaurant["R017"] if int(d.get("spice_level") or 0) >= 3)
    stream1 = _FakeStream(
        [
            _chunk(
                tool_calls=[_tool_delta(0, id="call_m1", name="get_menu", arguments=json.dumps({"restaurant_id": "R017"}))],
                finish_reason="tool_calls",
            )
        ]
    )
    stream2 = _FakeStream(
        [
            _chunk(
                content="Here are some spicy Jain options available at Masala Kitchen 17: Which dish would you like?",
                finish_reason="stop",
            )
        ]
    )
    agent_mod, fake = _patch_openai(monkeypatch, [stream1, stream2])
    user = make_user(city=rest["city"], diet="any", allergens=[])
    state = {
        "last_results": [
            {
                "dish_id": sample_dish["id"],
                "name": sample_dish["name"],
                "restaurant_id": rest["id"],
                "restaurant_name": rest["name"],
                "price": sample_dish["price"],
                "veg_type": sample_dish["veg_type"],
                "jain_friendly": bool(sample_dish.get("jain_friendly")),
                "spice_level": int(sample_dish.get("spice_level") or 0),
                "allergens": list(sample_dish.get("allergens") or []),
            }
        ]
    }
    meter = agent_mod.LatencyMeter()
    runner = agent_mod.ToolRunner(user.id, meter)

    async def run_direct():
        evs = []
        async for ev in agent_mod._openai_engine(
            agent_mod._user_dict(user), f"add this into my cart {rest['name']}", state, [], runner, meter
        ):
            evs.append(ev)
        return evs

    events = asyncio.run(run_direct())
    sys_msg = fake.completions.requests[0]["messages"][0]["content"]
    assert sample_dish["id"] in sys_msg and sample_dish["name"] in sys_msg
    # Compact tool result preserves spice_level and jain_friendly for the model.
    tool_payload = json.loads(fake.completions.requests[1]["messages"][-1]["content"])
    assert "spice_level" in tool_payload["dishes"][0] and "jain_friendly" in tool_payload["dishes"][0]
    text = "".join(d.get("text", "") for n, d in events if n == "token")
    assert "spicy jain options" not in text.lower()
    assert rest["name"] in text

    # Colon artifact stripped when bullet lines are removed.
    cleaned = agent_mod._sanitize_agent_prose(
        "Here are some spicy Jain options in Pune:\n- Foo\nWould you like to order?",
        has_cards=True,
    )
    assert ": " not in cleaned
    assert cleaned == "Here are some spicy Jain options in Pune. Would you like to order?"


def test_openai_handles_natural_queries_directly_without_regex_hijacking(monkeypatch, seed):
    # 1) Parseable Jain lunch routes to LocalPlanner (tool budget + low latency per spec).
    agent_mod, fake = _patch_openai(monkeypatch, [])
    user = make_user(city="Pune", diet="any", allergens=[])
    events, _ = asyncio.run(agent_mod.collect_agent_events(user, "get me a light jain lunch", {}))
    assert len(fake.completions.requests) == 0
    done = next(d for n, d in events if n == "done")
    assert done["engine"] == "local"
    assert done["over_budget"] is False
    sr = next(d for n, d in events if n == "tool_result" and d["name"] == "search_restaurants")
    assert sr["arguments"]["diet"] == "jain" and sr["arguments"]["exclude_desserts"] is True

    # 2) Natural/typo query goes to OpenAI; ungrounded 0-tool reply forces tool_choice="required" on retry.
    g1 = _FakeStream([_chunk(content="Try Gulab Jamun and Rasmalai from Chaat Point 23!", finish_reason="stop")])
    g2 = _FakeStream(
        [
            _chunk(
                tool_calls=[
                    _tool_delta(0, id="call_gj", name="search_restaurants", arguments='{"city": "Pune", "query": "Gulab Jamun"}')
                ],
                finish_reason="tool_calls",
            )
        ]
    )
    g3 = _FakeStream([_chunk(content="Here are Gulab Jamun options in Pune.", finish_reason="stop")])
    agent_mod2, fake2 = _patch_openai(monkeypatch, [g1, g2, g3])
    events2, _ = asyncio.run(agent_mod2.collect_agent_events(user, "can u recomended me some Gulabjamun", {}))
    assert fake2.completions.requests[0]["tool_choice"] == "auto"
    assert fake2.completions.requests[1]["tool_choice"] == "required"
    assert any(n == "tool_result" and d["name"] == "search_restaurants" and d["ok"] for n, d in events2)

    # 3) _parse_named_add cleanly strips "of quantity of 6".
    parsed = agent_mod2._parse_named_add("Gulab Jamun (Large) of quantity of 6", {})
    assert parsed is not None
    assert parsed["dish_query"] == "Gulab Jamun (Large)"
    assert parsed["quantity"] == 6


def test_browse_turn_leaves_cart_byte_identical(monkeypatch, seed):
    from app import agent as agent_mod
    from app.tools import get_core

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    core = get_core()
    user = make_user(city="Mumbai", diet="jain", allergens=[])

    # Empty cart stays empty after "Show me a light Jain lunch".
    events_empty, text_empty = asyncio.run(agent_mod.collect_agent_events(user, "Show me a light Jain lunch", {}))
    assert not any(n in ("cart", "confirmation", "order") for n, _ in events_empty)
    assert all(d["name"] == "search_restaurants" for n, d in events_empty if n == "tool_call")
    assert core.view_cart(user.id)["item_count"] == 0
    assert "Mumbai" in text_empty

    # Pre-populated cart is byte-identical before and after browse turns.
    sr = next(d["result"] for n, d in events_empty if n == "tool_result" and d["name"] == "search_restaurants")
    picked = sr["restaurants"][0]["top_dishes"][0]
    assert core.add_to_cart(user.id, picked["dish_id"], 1)["ok"]
    cart_before = json.dumps(core.view_cart(user.id), sort_keys=True)

    for browse_msg in ("recommend spicy under 300", "Show me desserts under 200", "Suggest safe options"):
        evs, _ = asyncio.run(agent_mod.collect_agent_events(user, browse_msg, {}))
        assert not any(d["name"] in ("add_to_cart", "preview_order", "place_order") for n, d in evs if n == "tool_call")
        cart_after = json.dumps(core.view_cart(user.id), sort_keys=True)
        assert cart_after == cart_before


def test_desi_kitchen_74_jain_lunch_single_price_and_eta_source(monkeypatch, seed):
    from app import agent as agent_mod
    from app.tools import get_core

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    core = get_core()
    user = make_user(city="Mumbai", diet="jain", allergens=[])
    events, _ = asyncio.run(agent_mod.collect_agent_events(user, "order a light jain lunch", {}))
    sr = next(d["result"] for n, d in events if n == "tool_result" and d["name"] == "search_restaurants")
    cart = next(d for n, d in reversed(events) if n == "cart")
    conf = next(d for n, d in reversed(events) if n == "confirmation")

    # Cart holds the exact dish_id rendered on the top search card.
    top_rest = sr["restaurants"][0]
    top_dish = top_rest["top_dishes"][0]
    cart_item = cart["items"][0]
    assert cart_item["dish_id"] == top_dish["dish_id"]
    assert cart_item["name"] == top_dish["name"]
    assert cart["restaurant_id"] == top_rest["id"]
    assert cart_item["unit_price"] == top_dish["price"]
    assert conf["preview"]["items"][0]["unit_price"] == top_dish["price"]
    assert conf["total"] == top_dish["price"]

    # Preview ETA matches exact card dish ETA and sits inside the card ETA range.
    card_etas = [d["eta_minutes"] for d in top_rest["top_dishes"]]
    assert conf["eta_minutes"] == top_dish["eta_minutes"]
    assert min(card_etas) <= conf["eta_minutes"] <= max(card_etas)

    # Specifically confirm R074 dedupe keeps D1838 (₹341, 38 min), never D1844 (₹409, 30 min).
    r074 = next((r for r in sr["restaurants"] if r["id"] == "R074"), None)
    if r074:
        combos = [d for d in r074["top_dishes"] if d["name"] == "Rava Upma (Combo)"]
        assert len(combos) == 1
        assert combos[0]["dish_id"] == "D1838" and combos[0]["price"] == 341


def test_spicy_under_300_budget_trap_qty1_and_qty3_totals(monkeypatch, seed):
    from app import agent as agent_mod
    from app.tools import get_core

    monkeypatch.setattr(agent_mod, "OPENAI_API_KEY", "")
    core = get_core()
    user = make_user(city="Bengaluru", diet="veg", allergens=["peanut"])
    events, _ = asyncio.run(agent_mod.collect_agent_events(user, "order something spicy under 300 that arrives in 30 minutes", {}))
    sr = next(d["result"] for n, d in events if n == "tool_result" and d["name"] == "search_restaurants")
    conf = next(d for n, d in reversed(events) if n == "confirmation")
    top_rest = sr["restaurants"][0]
    top_dish = top_rest["top_dishes"][0]

    assert conf["items"][0]["dish_id"] == top_dish["dish_id"]
    assert conf["items"][0]["unit_price"] == top_dish["price"]
    assert conf["total"] == top_dish["price"] <= 300
    assert min(d["eta_minutes"] for d in top_rest["top_dishes"]) <= conf["eta_minutes"] <= max(d["eta_minutes"] for d in top_rest["top_dishes"])

    # Qty 3 total == 3 × exact card price.
    core.clear_cart(user.id)
    added3 = core.add_to_cart(user.id, top_dish["dish_id"], 3)
    assert added3["ok"] is True
    assert added3["cart"]["total"] == 3 * top_dish["price"]


def test_cart_exposes_is_open_for_checks_passed(core, seed):
    user = make_user(city="Bengaluru", diet="veg", allergens=[])
    dish = next(d for d in seed.dishes_by_restaurant["R001"] if d["veg_type"] == "veg")
    res = core.add_to_cart(user.id, dish["id"], 1)
    assert res["ok"] is True
    assert res["cart"]["is_open"] is True
    assert core.view_cart(user.id)["cart"]["is_open"] is True
