"""Settings for the Examlytic face service (environment variables or `.env`)."""

from functools import lru_cache
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    service_name: str = "examlytic-face-service"
    environment: str = "development"
    port: int = 8001

    # Supabase (the service-role key stays on this server, never in the browser).
    supabase_url: str = ""
    supabase_service_role_key: str = ""
    face_storage_bucket: str = "face-references"

    # Encrypts face templates (AES-256-GCM). 16+ characters; never stored in Supabase.
    # Templates made with another secret can't be read and count as "no reference".
    face_embedding_secret: str = ""
    # Signs the head-turn challenges. 16+ characters; different from the one above.
    face_challenge_secret: str = ""
    challenge_ttl_seconds: int = 90

    # Optional key for server-to-server calls (acts as an admin).
    face_service_api_key: str = ""

    # Copies of the models; requests beyond this wait their turn (no shared models).
    model_workers: int = 2
    yunet_score_threshold: float = 0.75

    # Request limits.
    max_body_bytes: int = 16_000_000
    max_image_bytes: int = 2_000_000
    max_image_side: int = 1280

    # Faces.
    match_threshold: float = 0.40
    min_face_size_px: int = 48
    compare_min_face_px: int = 64
    reference_min_face_px: int = 80
    min_sharpness: float = 18.0
    max_turn: float = 0.25

    # Students: start checks and challenges per 10 minutes; seconds between checks during an exam.
    identity_calls_per_10_min: int = 20
    during_min_interval_seconds: int = 15

    # Identity photos and start templates are deleted after this many days (0 = never).
    retention_days: int = 90

    # Comma-separated origins of the Examlytic site.
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    def parsed_cors_origins(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
