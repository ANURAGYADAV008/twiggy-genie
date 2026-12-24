"""Authentication: JWT access tokens, static eval token, password hashing, MCP verifier."""
from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from passlib.context import CryptContext

from .filters import city_center
from .models import ProfileIn, User, validate_allergens, validate_diet
from .seed import ensure_eval_user
from .store import (
    EVAL_TOKEN,
    EVAL_USER_ID,
    JWT_ALGORITHM,
    JWT_EXPIRE_MINUTES,
    JWT_SECRET,
    create_user,
    get_user,
    get_user_by_email,
    update_user,
)

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    if not password_hash:
        return False
    try:
        return pwd_context.verify(password, password_hash)
    except Exception:
        return False


def create_access_token(
    user_id: str,
    *,
    email: str | None = None,
    token_type: str = "access",
    expires_minutes: int | None = None,
    extra: dict[str, Any] | None = None,
) -> str:
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "sub": user_id,
        "typ": token_type,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=expires_minutes or JWT_EXPIRE_MINUTES)).timestamp()),
        "iss": "twiggy-genie",
    }
    if email:
        payload["email"] = email
    if extra:
        payload.update(extra)
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def decode_token(token: str) -> dict[str, Any] | None:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM], options={"verify_aud": False})
    except JWTError:
        return None


def _clean_bearer(value: str | None) -> str | None:
    if not value:
        return None
    value = value.strip()
    if value.lower().startswith("bearer "):
        value = value[7:].strip()
    return value or None


def user_from_token(token: str | None) -> User | None:
    token = _clean_bearer(token)
    if not token:
        return None
    if EVAL_TOKEN and secrets.compare_digest(token, EVAL_TOKEN):
        ensure_eval_user()
        return get_user(EVAL_USER_ID)
    payload = decode_token(token)
    if not payload:
        return None
    user_id = payload.get("sub")
    if not user_id:
        return None
    return get_user(str(user_id))


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> User:
    token = None
    if credentials and credentials.credentials:
        token = credentials.credentials
    if not token:
        token = request.headers.get("x-eval-token") or request.query_params.get("token")
    user = user_from_token(token)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing bearer token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def profile_to_fields(profile: ProfileIn | dict[str, Any] | None, *, base_city: str | None = None) -> dict[str, Any]:
    """Normalise a profile payload into DB field values, filling address from city centre."""
    data = profile.model_dump(exclude_unset=True) if isinstance(profile, ProfileIn) else dict(profile or {})
    fields: dict[str, Any] = {}
    if "name" in data and data["name"] is not None:
        fields["name"] = str(data["name"]).strip()[:120] or "Guest"
    if "diet" in data and data["diet"] is not None:
        fields["diet"] = validate_diet(str(data["diet"]))
    if "allergens" in data and data["allergens"] is not None:
        fields["allergens"] = validate_allergens(list(data["allergens"]))
    if "budget" in data:
        fields["budget"] = int(data["budget"]) if data.get("budget") is not None else None
    city = data.get("city") or base_city
    if city:
        center = city_center(str(city))
        fields["city"] = center["city"]
        if "address_label" in data and data["address_label"]:
            fields["address_label"] = str(data["address_label"])[:255]
        else:
            fields.setdefault("address_label", center["label"])
        fields.setdefault("address_lat", center["lat"])
        fields.setdefault("address_lng", center["lng"])
    if data.get("address_label") and "address_label" not in fields:
        fields["address_label"] = str(data["address_label"])[:255]
    if data.get("address_lat") is not None:
        fields["address_lat"] = float(data["address_lat"])
    if data.get("address_lng") is not None:
        fields["address_lng"] = float(data["address_lng"])
    return fields


def create_guest_user(profile: ProfileIn | None = None) -> User:
    user_id = f"guest-{secrets.token_hex(6)}"
    fields = profile_to_fields(profile, base_city="Bengaluru")
    center = city_center(fields.get("city") or "Bengaluru")
    return create_user(
        user_id=user_id,
        name=fields.get("name", "Guest"),
        diet=fields.get("diet", "any"),
        allergens=fields.get("allergens", []),
        city=fields.get("city", center["city"]),
        address_label=fields.get("address_label", center["label"]),
        address_lat=fields.get("address_lat", center["lat"]),
        address_lng=fields.get("address_lng", center["lng"]),
        budget=fields.get("budget"),
    )


def create_eval_user(profile: ProfileIn | None = None, user_id: str | None = None) -> User:
    """Create (or update) an isolated eval user with the intent profile applied."""
    uid = (user_id or f"eval-{secrets.token_hex(6)}").strip()[:64]
    existing = get_user(uid)
    if existing:
        fields = profile_to_fields(profile, base_city=existing.city or "Bengaluru")
        updated = update_user(uid, **fields) or existing
        return updated
    fields = profile_to_fields(profile, base_city="Bengaluru")
    center = city_center(fields.get("city") or "Bengaluru")
    return create_user(
        user_id=uid,
        email=f"{uid}@eval.twiggy.local",
        name=fields.get("name", f"Eval {uid[-6:]}"),
        diet=fields.get("diet", "any"),
        allergens=fields.get("allergens", []),
        city=fields.get("city", center["city"]),
        address_label=fields.get("address_label", center["label"]),
        address_lat=fields.get("address_lat", center["lat"]),
        address_lng=fields.get("address_lng", center["lng"]),
        budget=fields.get("budget"),
        is_eval=True,
    )


def ensure_demo_user() -> None:
    if get_user_by_email("demo@twiggy.dev") is None:
        center = city_center("Bengaluru")
        create_user(
            user_id="demo-user",
            email="demo@twiggy.dev",
            name="Demo Foodie",
            password_hash=hash_password("demo1234"),
            diet="any",
            allergens=[],
            city="Bengaluru",
            address_label=center["label"],
            address_lat=center["lat"],
            address_lng=center["lng"],
        )


# ---------------------------------------------------------------------------
# FastMCP bearer-token verifier (MCP Streamable HTTP /mcp)
# ---------------------------------------------------------------------------
try:  # pragma: no cover - imported when FastMCP is installed
    from fastmcp.server.auth import AccessToken, TokenVerifier

    class TwiggyTokenVerifier(TokenVerifier):
        """Accepts Twiggy JWTs and the static EVAL_TOKEN for the MCP endpoint."""

        async def verify_token(self, token: str) -> AccessToken | None:
            user = user_from_token(token)
            if not user:
                return None
            return AccessToken(
                token=token,
                client_id=user.id,
                scopes=[],
                claims={
                    "sub": user.id,
                    "email": user.email,
                    "typ": "eval" if user.is_eval else "access",
                    "is_eval": bool(user.is_eval),
                },
            )
except Exception:  # pragma: no cover
    TwiggyTokenVerifier = None  # type: ignore[assignment]
