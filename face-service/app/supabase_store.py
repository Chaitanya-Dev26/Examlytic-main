"""Supabase access for the face service (service-role key, server side only).

Tables (migration 20261213000100_identity_checks.sql):
- face_profiles / face_templates: one reference photo + encrypted template per student;
- attempt_identity_checks: one row per identity check (start or during an exam);
- exam_flags: an IDENTITY_MISMATCH hint for the live monitor and the review queue;
- exams / exam_attempts / users: read only.
Storage bucket `face-references` (private): `{user_id}/reference.jpg` and
`checks/{exam_id}/{user_id}/{check_id}.jpg` (+ `-id.jpg` for the ID card photo).

Changed on 5 Dec 2026 (review of the first version):
- the 1:N gallery cache is gone with the login gate. The reference cache is per
  student, expires after 5 minutes, and is cleared on enrol and delete;
- a revoked reference, or a template that can't be decrypted, counts as none;
  a template made with another secret is rebuilt from the stored photo.
"""

import hashlib
import json
import threading
import time
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from supabase import Client, create_client

from .config import Settings, get_settings
from .crypto import decrypt_embedding, encrypt_embedding

MODEL_VERSION = "sface_2021dec"
CONFIG_MARKER = "---CONFIG---"
CHECK_COLUMNS = (
    "id, exam_id, user_id, exam_attempt_id, kind, result, reason, similarity_reference, "
    "similarity_start, threshold, photo_path, id_card_path, details, created_at"
)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def parse_exam_config(instructions: Optional[str]) -> Dict[str, Any]:
    """Same rule as src/utils/examConfig.js parseExamConfig: JSON after the last marker."""
    if not isinstance(instructions, str) or CONFIG_MARKER not in instructions:
        return {}
    raw = instructions[instructions.rindex(CONFIG_MARKER) + len(CONFIG_MARKER):].strip()
    try:
        parsed = json.loads(raw)
    except ValueError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


class _TtlCache:
    def __init__(self, ttl_seconds: float, max_items: int = 5_000) -> None:
        self.ttl = ttl_seconds
        self.max_items = max_items
        self._items: Dict[str, Tuple[float, Any]] = {}
        self._lock = threading.Lock()

    def get(self, key: str) -> Tuple[bool, Any]:
        with self._lock:
            hit = self._items.get(key)
            if not hit or hit[0] < time.monotonic():
                return False, None
            return True, hit[1]

    def put(self, key: str, value: Any) -> None:
        with self._lock:
            if len(self._items) >= self.max_items:
                self._items.clear()
            self._items[key] = (time.monotonic() + self.ttl, value)

    def drop(self, key: str) -> None:
        with self._lock:
            self._items.pop(key, None)


class BiometricStore:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._client: Optional[Client] = None
        self._client_lock = threading.Lock()
        self._callers = _TtlCache(60)       # sha256(token) -> {id, role}
        self._references = _TtlCache(300)   # user_id -> embedding or None

    # ---- connection -------------------------------------------------------

    @property
    def configured(self) -> bool:
        return bool(self.settings.supabase_url and self.settings.supabase_service_role_key)

    @property
    def client(self) -> Client:
        with self._client_lock:
            if self._client is None:
                if not self.configured:
                    raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.")
                self._client = create_client(self.settings.supabase_url, self.settings.supabase_service_role_key)
            return self._client

    @property
    def bucket(self):
        return self.client.storage.from_(self.settings.face_storage_bucket)

    # ---- callers ----------------------------------------------------------

    def verify_supabase_jwt(self, jwt_token: str) -> Optional[Dict[str, str]]:
        """The caller's user id and role (public.users.role), or None. Cached 60 s per token."""
        key = hashlib.sha256(jwt_token.encode("utf-8")).hexdigest()
        hit, value = self._callers.get(key)
        if hit:
            return value
        try:
            resp = self.client.auth.get_user(jwt_token)
            user = getattr(resp, "user", None)
            if not user:
                return None
            row = self.client.table("users").select("role").eq("id", user.id).limit(1).execute()
            rows = getattr(row, "data", None) or []
            role = (rows[0].get("role") if rows else None) or "student"
            value = {"id": user.id, "role": role}
        except Exception as exc:  # noqa: BLE001 - an unverifiable token is simply refused
            print(f"[face-service] token check failed: {type(exc).__name__}")
            return None
        self._callers.put(key, value)
        return value

    # ---- exams and attempts ----------------------------------------------

    def get_exam(self, exam_id: str) -> Optional[Dict[str, Any]]:
        res = self.client.table("exams").select("id, status, instructions").eq("id", exam_id).limit(1).execute()
        rows = getattr(res, "data", None) or []
        if not rows:
            return None
        row = rows[0]
        return {"id": row["id"], "status": row.get("status"), "config": parse_exam_config(row.get("instructions"))}

    def get_attempt(self, attempt_id: str) -> Optional[Dict[str, Any]]:
        res = (
            self.client.table("exam_attempts")
            .select("id, exam_id, student_id, status, started_at")
            .eq("id", attempt_id)
            .limit(1)
            .execute()
        )
        rows = getattr(res, "data", None) or []
        return rows[0] if rows else None

    def open_attempt_for(self, exam_id: str, user_id: str) -> Optional[Dict[str, Any]]:
        res = (
            self.client.table("exam_attempts")
            .select("id, exam_id, student_id, status, started_at")
            .eq("exam_id", exam_id)
            .eq("student_id", user_id)
            .in_("status", ["in_progress", "interrupted"])
            .order("created_at", desc=True)
            .limit(1)
            .execute()
        )
        rows = getattr(res, "data", None) or []
        return rows[0] if rows else None

    # ---- references -------------------------------------------------------

    def get_profile(self, user_id: str) -> Optional[Dict[str, Any]]:
        res = (
            self.client.table("face_profiles")
            .select("user_id, storage_path, enrollment_status, enrolled_at, updated_at")
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        rows = getattr(res, "data", None) or []
        return rows[0] if rows else None

    def get_reference_embedding(self, user_id: str, rebuild=None) -> Optional[np.ndarray]:
        """The student's enrolled template, or None (not enrolled, revoked, or unreadable).

        `rebuild(photo_bytes) -> embedding` recomputes a template that can't be
        decrypted (made with another FACE_EMBEDDING_SECRET) from the stored photo.
        """
        hit, value = self._references.get(user_id)
        if hit:
            return value
        embedding: Optional[np.ndarray] = None
        profile = self.get_profile(user_id)
        if profile and profile.get("enrollment_status") == "enrolled":
            res = (
                self.client.table("face_templates")
                .select("encrypted_embedding, model_version")
                .eq("user_id", user_id)
                .limit(1)
                .execute()
            )
            rows = getattr(res, "data", None) or []
            token = rows[0].get("encrypted_embedding") if rows else None
            if token and rows[0].get("model_version") == MODEL_VERSION:
                try:
                    embedding = decrypt_embedding(token, self.settings.face_embedding_secret)
                except Exception:  # noqa: BLE001 - wrong secret or damaged value
                    embedding = None
            if embedding is None and rebuild is not None and profile.get("storage_path"):
                try:
                    photo = self.bucket.download(profile["storage_path"])
                    embedding = rebuild(photo)
                    if embedding is not None:
                        self._save_template(user_id, embedding)
                except Exception as exc:  # noqa: BLE001
                    print(f"[face-service] could not rebuild the template of {user_id}: {type(exc).__name__}")
                    embedding = None
        self._references.put(user_id, embedding)
        return embedding

    def _save_template(self, user_id: str, embedding: np.ndarray) -> None:
        self.client.table("face_templates").upsert(
            {
                "user_id": user_id,
                "model_version": MODEL_VERSION,
                "encrypted_embedding": encrypt_embedding(embedding, self.settings.face_embedding_secret),
                "updated_at": now_iso(),
            },
            on_conflict="user_id",
        ).execute()

    def save_reference(self, user_id: str, embedding: np.ndarray, jpeg: bytes, enrolled_by: Optional[str]) -> str:
        path = f"{user_id}/reference.jpg"
        self.bucket.upload(path=path, file=jpeg, file_options={"content-type": "image/jpeg", "upsert": "true"})
        stamp = now_iso()
        self.client.table("face_profiles").upsert(
            {
                "user_id": user_id,
                "storage_path": path,
                "enrollment_status": "enrolled",
                "enrolled_at": stamp,
                "updated_at": stamp,
                "enrolled_by": enrolled_by,
            },
            on_conflict="user_id",
        ).execute()
        self._save_template(user_id, embedding)
        self._references.drop(user_id)
        return path

    def has_reference(self, user_id: str) -> bool:
        """An enrolled reference photo, read fresh (not cached)."""
        profile = self.get_profile(user_id)
        return bool(profile and profile.get("enrollment_status") == "enrolled")

    def save_self_reference(self, user_id: str, embedding: np.ndarray, jpeg: bytes) -> bool:
        """The student's own first photo: only when they have no enrolled one. False when
        one already exists (a second photo is refused until an admin deletes it)."""
        path = f"{user_id}/reference.jpg"
        stamp = now_iso()
        row = {
            "user_id": user_id,
            "storage_path": path,
            "enrollment_status": "enrolled",
            "enrolled_at": stamp,
            "updated_at": stamp,
            "enrolled_by": user_id,
        }
        try:
            self.client.table("face_profiles").insert(row).execute()
        except Exception as err:  # noqa: BLE001
            if str(getattr(err, "code", "")) != "23505":  # not "already exists"
                raise
            # A pending / revoked row may be taken over; an enrolled one never.
            res = (
                self.client.table("face_profiles")
                .update(row)
                .eq("user_id", user_id)
                .neq("enrollment_status", "enrolled")
                .execute()
            )
            if not getattr(res, "data", None):
                return False
        try:
            self.bucket.upload(path=path, file=jpeg, file_options={"content-type": "image/jpeg", "upsert": "true"})
            self._save_template(user_id, embedding)
        except Exception:
            # Undo the claim, so the student can try again.
            self.client.table("face_profiles").delete().eq("user_id", user_id).eq("enrolled_by", user_id).execute()
            self._references.drop(user_id)
            raise
        self._references.drop(user_id)
        return True

    def has_reference_id_card(self, user_id: str) -> bool:
        """An ID card photo registered with the student's first photo ({user_id}/reference-id.jpg)."""
        try:
            items = self.bucket.list(user_id, {"search": "reference-id.jpg"}) or []
        except Exception:  # noqa: BLE001 - can't tell: no card step
            return False
        return any((i or {}).get("name") == "reference-id.jpg" for i in items)

    def save_reference_id_card(self, user_id: str, jpeg: bytes) -> str:
        """The ID card photo taken with the student's own first photo (a hint for teachers)."""
        path = f"{user_id}/reference-id.jpg"
        self.bucket.upload(path=path, file=jpeg, file_options={"content-type": "image/jpeg", "upsert": "true"})
        return path

    def user_exists(self, user_id: str) -> bool:
        res = self.client.table("users").select("id").eq("id", user_id).limit(1).execute()
        return bool(getattr(res, "data", None))

    # ---- identity checks ----------------------------------------------------

    def upload_check_photo(self, exam_id: str, user_id: str, name: str, jpeg: bytes) -> str:
        path = f"checks/{exam_id}/{user_id}/{name}.jpg"
        self.bucket.upload(path=path, file=jpeg, file_options={"content-type": "image/jpeg", "upsert": "true"})
        return path

    def insert_check(self, row: Dict[str, Any], embedding: Optional[np.ndarray] = None) -> Dict[str, Any]:
        payload = dict(row)
        if embedding is not None:
            payload["encrypted_embedding"] = encrypt_embedding(embedding, self.settings.face_embedding_secret)
        res = self.client.table("attempt_identity_checks").insert(payload).execute()
        rows = getattr(res, "data", None) or []
        return rows[0] if rows else payload

    def get_check(self, check_id: str) -> Optional[Dict[str, Any]]:
        res = self.client.table("attempt_identity_checks").select(CHECK_COLUMNS).eq("id", check_id).limit(1).execute()
        rows = getattr(res, "data", None) or []
        return rows[0] if rows else None

    def update_check(self, check_id: str, changes: Dict[str, Any]) -> None:
        self.client.table("attempt_identity_checks").update(changes).eq("id", check_id).execute()

    def link_start_checks(self, exam_id: str, user_id: str, attempt_id: str, since_hours: int = 6) -> List[Dict[str, Any]]:
        """Attach this student's recent start checks (taken before the attempt existed) to the attempt."""
        since = (datetime.now(timezone.utc) - timedelta(hours=since_hours)).isoformat()
        res = (
            self.client.table("attempt_identity_checks")
            .update({"exam_attempt_id": attempt_id})
            .eq("exam_id", exam_id)
            .eq("user_id", user_id)
            .is_("exam_attempt_id", "null")
            .gte("created_at", since)
            .execute()
        )
        return getattr(res, "data", None) or []

    def attempt_checks(self, attempt_id: str, limit: int = 60) -> List[Dict[str, Any]]:
        """This attempt's checks, oldest first, with their encrypted templates."""
        res = (
            self.client.table("attempt_identity_checks")
            .select(CHECK_COLUMNS + ", encrypted_embedding")
            .eq("exam_attempt_id", attempt_id)
            .order("created_at", desc=False)
            .limit(limit)
            .execute()
        )
        return getattr(res, "data", None) or []

    def decrypt(self, token: Optional[str]) -> Optional[np.ndarray]:
        if not token:
            return None
        try:
            return decrypt_embedding(token, self.settings.face_embedding_secret)
        except Exception:  # noqa: BLE001
            return None

    def add_flag(self, exam_id: str, user_id: str, attempt_id: str, metadata: Dict[str, Any]) -> None:
        stamp = now_iso()
        self.client.table("exam_flags").insert(
            {
                "exam_id": exam_id,
                "user_id": user_id,
                "exam_attempt_id": attempt_id,
                "flag_type": "IDENTITY_MISMATCH",
                "timestamp": stamp,
                "metadata": {"source": "face-service", **metadata},
            }
        ).execute()

    # ---- deletion and retention --------------------------------------------

    def _remove_paths(self, paths: List[str]) -> int:
        removed = 0
        for i in range(0, len(paths), 100):
            chunk = paths[i:i + 100]
            if chunk:
                self.bucket.remove(chunk)
                removed += len(chunk)
        return removed

    def delete_face_data(self, user_id: str) -> Dict[str, int]:
        """Reference photo, template, and every identity photo and template of one student.

        The check rows stay (when and whether a face matched), without any photo or template.
        """
        photos: List[str] = [f"{user_id}/reference.jpg", f"{user_id}/reference-id.jpg"]
        res = (
            self.client.table("attempt_identity_checks")
            .select("id, photo_path, id_card_path")
            .eq("user_id", user_id)
            .execute()
        )
        rows = getattr(res, "data", None) or []
        for r in rows:
            photos += [p for p in (r.get("photo_path"), r.get("id_card_path")) if p]
        removed = self._remove_paths(photos)
        self.client.table("attempt_identity_checks").update(
            {"photo_path": None, "id_card_path": None, "encrypted_embedding": None, "photos_deleted_at": now_iso()}
        ).eq("user_id", user_id).execute()
        self.client.table("face_templates").delete().eq("user_id", user_id).execute()
        self.client.table("face_profiles").delete().eq("user_id", user_id).execute()
        try:  # login-gate log of the first version (not in every database)
            self.client.table("face_verification_logs").delete().eq("user_id", user_id).execute()
        except Exception:  # noqa: BLE001
            pass
        self._references.drop(user_id)
        return {"photos_removed": removed, "checks_cleared": len(rows)}

    def sweep_old_checks(self, days: int, batch: int = 200) -> int:
        """Delete identity photos and templates older than `days` (the result rows stay)."""
        if days <= 0:
            return 0
        cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        res = (
            self.client.table("attempt_identity_checks")
            .select("id, photo_path, id_card_path")
            .lt("created_at", cutoff)
            .is_("photos_deleted_at", "null")
            .limit(batch)
            .execute()
        )
        rows = getattr(res, "data", None) or []
        if not rows:
            return 0
        self._remove_paths([p for r in rows for p in (r.get("photo_path"), r.get("id_card_path")) if p])
        ids = [r["id"] for r in rows]
        self.client.table("attempt_identity_checks").update(
            {"photo_path": None, "id_card_path": None, "encrypted_embedding": None, "photos_deleted_at": now_iso()}
        ).in_("id", ids).execute()
        return len(ids)


@lru_cache(maxsize=1)
def get_biometric_store() -> BiometricStore:
    return BiometricStore(get_settings())
