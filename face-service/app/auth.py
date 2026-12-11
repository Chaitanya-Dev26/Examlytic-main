"""Who is calling: a signed-in Examlytic user (Supabase access token) or a trusted server (X-API-Key)."""

import hmac
from dataclasses import dataclass
from typing import Optional

from fastapi import Depends, Header, HTTPException, status

from .config import Settings, get_settings
from .supabase_store import BiometricStore, get_biometric_store


@dataclass(frozen=True)
class Caller:
    user_id: Optional[str]
    role: str  # "student" | "admin" | "service"

    @property
    def is_admin(self) -> bool:
        return self.role in ("admin", "service")


def _unauthorized(message: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={"code": "UNAUTHORIZED", "message": message})


def require_caller(
    authorization: Optional[str] = Header(default=None),
    x_api_key: Optional[str] = Header(default=None),
    settings: Settings = Depends(get_settings),
    store: BiometricStore = Depends(get_biometric_store),
) -> Caller:
    if x_api_key:
        if settings.face_service_api_key and hmac.compare_digest(x_api_key, settings.face_service_api_key):
            return Caller(user_id=None, role="service")
        raise _unauthorized("Invalid X-API-Key.")
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        info = store.verify_supabase_jwt(token) if token else None
        if not info:
            raise _unauthorized("Your session has expired. Sign in again.")
        return Caller(user_id=info["id"], role="admin" if info.get("role") == "admin" else "student")
    raise _unauthorized("Sign in first.")


def require_admin(caller: Caller = Depends(require_caller)) -> Caller:
    if not caller.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail={"code": "ADMIN_ONLY", "message": "Only admins can do this."})
    return caller


def require_user(caller: Caller = Depends(require_caller)) -> Caller:
    """A signed-in person (student or admin); identity checks are always about the caller."""
    if not caller.user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail={"code": "USER_ONLY", "message": "Sign in as a student."})
    return caller
