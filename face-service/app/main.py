"""Examlytic face service: identity checks for exams (Phase 8a, docs/proctoring/ANTI-CHEATING-PLAN.md).

Students (Supabase access token):
- POST /v1/identity/challenge   a head turn chosen and signed by the server
- POST /v1/identity/start       3-8 frames of the head turn (face check), before the exam
- POST /v1/identity/id-card     then the ID card photo, attached to that start check
- POST /v1/identity/during      one webcam frame, every few minutes during the exam
Admins (admin token, or X-API-Key from a trusted server):
- POST   /v1/admin/references              a student's reference photo (one per call; the
                                           admin page sends many for a bulk upload)
- POST   /v1/admin/references/from-check   use a start-check photo as the reference
- DELETE /v1/admin/students/{id}/face-data the student's photos and templates

Never a lockout: the student is told only "done" or "try again"; results are stored for
the reviewer, and a mismatch is an IDENTITY_MISMATCH hint (yellow), never a verdict.

Replaces the first version's login gate (/v1/enroll, /v1/verify, /v1/identify,
/v1/liveness): see the review of 5 Dec 2026 in the plan.
"""

import random
import threading
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from functools import lru_cache
from typing import Any, Callable, Dict, Optional

import cv2
import numpy as np
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from engine import BiometricError, ModelPool, SFaceRecognizer, YuNetDetector, assess_face, cosine_similarity
from engine.detector import DEFAULT_YUNET_MODEL
from engine.recognizer import DEFAULT_SFACE_MODEL

from . import challenge as challenges
from .auth import Caller, require_admin, require_user
from .config import Settings, get_settings
from .identity import (
    analyze_frame,
    analyze_id_card,
    analyze_start,
    decide_during,
    pick_anchor,
    resumed_start,
    should_flag_during,
    start_message,
)
from .images import ImageRejected, decode_b64_image, to_jpeg
from .ratelimit import MinInterval, RateLimiter
from .schemas import (
    ChallengeRequest,
    ChallengeResponse,
    DeleteResponse,
    DuringCheckRequest,
    DuringCheckResponse,
    EnrollmentResponse,
    EnrollRequest,
    EnrollResponse,
    HealthResponse,
    IdCardRequest,
    IdCardResponse,
    ReferenceFromCheckRequest,
    ReferenceRequest,
    ReferenceResponse,
    StartCheckRequest,
    StartCheckResponse,
)
from .supabase_store import BiometricStore, get_biometric_store

REFERENCE_MESSAGES = {
    "NO_FACE_DETECTED": "No face found in this photo.",
    "MULTIPLE_FACES_DETECTED": "This photo has more than one face. Use a photo of the student alone.",
    "FACE_TOO_SMALL": "The face is too small. Use a photo where the face is at least 80 pixels wide.",
    "BLURRY_OR_LOW_QUALITY": "The photo is blurred or too dark.",
    "FACE_TURNED_AWAY": "The face is turned away. Use a photo where the student looks at the camera.",
}

# A student's own first photo (asked once, on the site's "Add your photo" page).
# Its head-turn challenge is scoped to this, not to an exam.
ENROLL_SCOPE = "enroll"
ENROLL_MESSAGES = {
    **REFERENCE_MESSAGES,
    "MULTIPLE_FACES_DETECTED": "More than one face is in the photo. Make sure only you are in view.",
    "FACE_TOO_SMALL": "Move a little closer to the camera.",
    "FACE_TURNED_AWAY": "Look straight at the camera for the photo.",
    "NOT_SAME_PERSON": "The photo and the head turn don't look like the same person. Take them again.",
}


@lru_cache(maxsize=1)
def get_pool() -> ModelPool:
    cfg = get_settings()
    return ModelPool(size=max(1, cfg.model_workers), score_threshold=cfg.yunet_score_threshold)


def _error(code: int, key: str, message: str) -> HTTPException:
    return HTTPException(status_code=code, detail={"code": key, "message": message})


class BodySizeLimit:
    """Refuses request bodies over `max_bytes` (413), with or without Content-Length."""

    def __init__(self, app, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        declared = dict(scope.get("headers") or []).get(b"content-length")
        if declared is not None and declared.isdigit() and int(declared) > self.max_bytes:
            await self._too_large(send)
            return
        seen = 0

        async def limited_receive():
            nonlocal seen
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > self.max_bytes:
                    raise _BodyTooLarge()
            return message

        try:
            await self.app(scope, limited_receive, send)
        except _BodyTooLarge:
            await self._too_large(send)

    @staticmethod
    async def _too_large(send):
        response = JSONResponse(
            status_code=413,
            content={"detail": {"code": "REQUEST_TOO_LARGE", "message": "The request is too large."}},
        )
        await send({"type": "http.response.start", "status": 413, "headers": response.raw_headers})
        await send({"type": "http.response.body", "body": response.body})


class _BodyTooLarge(Exception):
    pass


def _decode(raw: str, cfg: Settings) -> np.ndarray:
    try:
        return decode_b64_image(raw, cfg.max_image_bytes, cfg.max_image_side)
    except ImageRejected as err:
        raise _error(status.HTTP_422_UNPROCESSABLE_ENTITY, err.code, err.message) from err


def _lenient_embedding(photo: bytes, det: YuNetDetector, rec: SFaceRecognizer, cfg: Settings) -> Optional[np.ndarray]:
    """Template from a stored reference photo (used to rebuild an unreadable template)."""
    img = cv2.imdecode(np.frombuffer(photo, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return None
    try:
        face = det.detect_single_face(img, min_face_size=cfg.min_face_size_px)
    except BiometricError:
        return None
    return rec.extract_embedding(img, face)


def _strict_reference(img: np.ndarray, det: YuNetDetector, rec: SFaceRecognizer, cfg: Settings):
    """A reference photo must show exactly one big, sharp face looking at the camera."""
    faces = det.detect_faces(img)
    if not faces:
        reason, quality = "NO_FACE_DETECTED", None
    elif len(faces) > 1:
        reason, quality = "MULTIPLE_FACES_DETECTED", None
    else:
        quality = assess_face(img, faces[0], cfg.reference_min_face_px, cfg.min_sharpness, 0.2)
        reason = quality.reason
    if reason != "OK":
        raise _error(status.HTTP_422_UNPROCESSABLE_ENTITY, reason, REFERENCE_MESSAGES.get(reason, "This photo can't be used."))
    return rec.extract_embedding(img, faces[0]), quality.metrics


# The ID card photo must follow its face check within this time.
ID_CARD_WINDOW_SECONDS = 15 * 60


def _seconds_since(iso: Optional[str]) -> Optional[int]:
    if not iso:
        return None
    try:
        start = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
    except ValueError:
        return None
    return max(0, int((datetime.now(timezone.utc) - start).total_seconds()))


def create_app(settings: Optional[Settings] = None) -> FastAPI:
    """`settings`: for tests; the service reads its environment (`.env`)."""
    settings = settings or get_settings()
    stop = threading.Event()

    def sweeper(store: BiometricStore, days: int) -> None:
        while not stop.wait(5):
            try:
                for _ in range(50):
                    if store.sweep_old_checks(days) == 0:
                        break
            except Exception as exc:  # noqa: BLE001 - retried next round
                print(f"[face-service] retention sweep failed: {type(exc).__name__}")
            if stop.wait(6 * 3600):
                return

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        store = get_biometric_store()
        if store.configured and settings.retention_days > 0:
            threading.Thread(target=sweeper, args=(store, settings.retention_days), daemon=True).start()
        yield
        stop.set()

    application = FastAPI(
        title="Examlytic face service",
        version="2.0.0",
        description="Identity checks for Examlytic exams (YuNet + SFace).",
        lifespan=lifespan,
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.parsed_cors_origins(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "X-API-Key"],
    )
    application.add_middleware(BodySizeLimit, max_bytes=settings.max_body_bytes)

    identity_calls = RateLimiter(settings.identity_calls_per_10_min, 600)
    during_calls = RateLimiter(60, 600)
    during_gap = MinInterval(settings.during_min_interval_seconds)
    used_tokens = challenges.SingleUse(settings.challenge_ttl_seconds * 2)

    def exam_with_identity(store: BiometricStore, exam_id: str) -> Dict[str, Any]:
        exam = store.get_exam(exam_id)
        if not exam:
            raise _error(status.HTTP_404_NOT_FOUND, "EXAM_NOT_FOUND", "This exam doesn't exist.")
        if exam["config"].get("identity_check") is not True:
            raise _error(status.HTTP_409_CONFLICT, "IDENTITY_CHECK_OFF", "This exam has no identity check.")
        return exam

    def rebuild_with(det, rec, cfg) -> Callable[[bytes], Optional[np.ndarray]]:
        return lambda photo: _lenient_embedding(photo, det, rec, cfg)

    @application.get("/health", response_model=HealthResponse)
    def health(cfg: Settings = Depends(get_settings), store: BiometricStore = Depends(get_biometric_store)) -> HealthResponse:
        return HealthResponse(
            status="ok",
            service=cfg.service_name,
            models_loaded=DEFAULT_YUNET_MODEL.exists() and DEFAULT_SFACE_MODEL.exists(),
            model_workers=cfg.model_workers,
            configured={
                "supabase": store.configured,
                "embedding_secret": len(cfg.face_embedding_secret.strip()) >= 16,
                "challenge_secret": len(cfg.face_challenge_secret.strip()) >= 16,
            },
        )

    # ---- students -------------------------------------------------------------

    @application.post("/v1/identity/challenge", response_model=ChallengeResponse)
    def identity_challenge(
        body: ChallengeRequest,
        caller: Caller = Depends(require_user),
        cfg: Settings = Depends(get_settings),
        store: BiometricStore = Depends(get_biometric_store),
    ) -> ChallengeResponse:
        if not identity_calls.allow(f"id:{caller.user_id}"):
            raise _error(status.HTTP_429_TOO_MANY_REQUESTS, "TOO_MANY_TRIES", "Too many tries. Wait a few minutes.")
        exam_with_identity(store, body.exam_id)
        try:
            issued = challenges.issue(cfg.face_challenge_secret, caller.user_id, body.exam_id, cfg.challenge_ttl_seconds)
        except challenges.ChallengeError as err:
            raise _error(status.HTTP_503_SERVICE_UNAVAILABLE, err.code, err.message) from err
        return ChallengeResponse(**issued)

    @application.post("/v1/identity/start", response_model=StartCheckResponse)
    def identity_start(
        body: StartCheckRequest,
        caller: Caller = Depends(require_user),
        cfg: Settings = Depends(get_settings),
        store: BiometricStore = Depends(get_biometric_store),
        pool: ModelPool = Depends(get_pool),
    ) -> StartCheckResponse:
        uid = caller.user_id
        if not identity_calls.allow(f"id:{uid}"):
            raise _error(status.HTTP_429_TOO_MANY_REQUESTS, "TOO_MANY_TRIES", "Too many tries. Wait a few minutes.")
        try:
            challenge = challenges.verify(cfg.face_challenge_secret, body.token, uid, body.exam_id)
        except challenges.ChallengeError as err:
            raise _error(status.HTTP_409_CONFLICT, err.code, err.message) from err
        if not used_tokens.claim(body.token):
            raise _error(status.HTTP_409_CONFLICT, "CHALLENGE_USED", "This check was already sent. Start it again.")
        exam_with_identity(store, body.exam_id)

        frames = [_decode(f, cfg) for f in body.frames]
        id_card = _decode(body.id_card, cfg) if body.id_card else None

        with pool.borrow() as (det, rec):
            reference = store.get_reference_embedding(uid, rebuild=rebuild_with(det, rec, cfg))
            outcome = analyze_start(frames, challenge, det, rec, reference, cfg)
            id_info = analyze_id_card(id_card, reference, det, rec) if id_card is not None else None

        check_id = str(uuid.uuid4())
        photo_path = store.upload_check_photo(body.exam_id, uid, check_id, to_jpeg(frames[outcome.best_index or 0]))
        id_path = store.upload_check_photo(body.exam_id, uid, f"{check_id}-id", to_jpeg(id_card)) if id_card is not None else None
        attempt = store.open_attempt_for(body.exam_id, uid)
        details = {**outcome.details, "has_reference": reference is not None}
        if id_info is not None:
            details["id_card"] = id_info
        result, sim_start, compared_with = outcome.result, None, "reference"
        if attempt and outcome.embedding is not None:
            # Resumed exam: the attempt already has a first start photo; compare with it too.
            store.link_start_checks(body.exam_id, uid, attempt["id"])
            first = pick_anchor(store.attempt_checks(attempt["id"]))
            first_emb = store.decrypt(first.get("encrypted_embedding")) if first else None
            if first_emb is not None:
                sim_start = round(cosine_similarity(outcome.embedding, first_emb), 4)
                result = resumed_start(outcome.result, outcome.similarity_reference, sim_start, cfg.match_threshold)
                compared_with = "start" if sim_start < cfg.match_threshold else compared_with
                details["anchor_check_id"] = first.get("id")
        flag_now = bool(attempt) and result == "mismatch"
        if flag_now:
            details["flagged"] = True
        store.insert_check(
            {
                "id": check_id,
                "exam_id": body.exam_id,
                "user_id": uid,
                "exam_attempt_id": attempt["id"] if attempt else None,
                "kind": "start",
                "result": result,
                "reason": outcome.reason,
                "similarity_reference": outcome.similarity_reference,
                "similarity_start": sim_start,
                "threshold": cfg.match_threshold,
                "photo_path": photo_path,
                "id_card_path": id_path,
                "offset_seconds": _seconds_since(attempt.get("started_at")) if attempt else None,
                "details": details,
            },
            embedding=outcome.embedding if outcome.result != "unclear" else None,
        )
        if flag_now:
            store.add_flag(body.exam_id, uid, attempt["id"], {
                "kind": "start", "check_id": check_id, "compared_with": compared_with,
                "similarity": sim_start if compared_with == "start" else outcome.similarity_reference,
                "threshold": cfg.match_threshold,
            })
        done = result != "unclear"
        return StartCheckResponse(
            status="done" if done else "retry",
            reason=outcome.reason,
            message=start_message(outcome.reason),
            check_id=check_id,
            id_card_saved=id_path is not None,
        )

    @application.post("/v1/identity/id-card", response_model=IdCardResponse)
    def identity_id_card(
        body: IdCardRequest,
        caller: Caller = Depends(require_user),
        cfg: Settings = Depends(get_settings),
        store: BiometricStore = Depends(get_biometric_store),
        pool: ModelPool = Depends(get_pool),
    ) -> IdCardResponse:
        """The ID card photo, after the face check: attached to the student's own recent
        start check and compared with the reference photo (a hint for the reviewer)."""
        uid = caller.user_id
        if not identity_calls.allow(f"id:{uid}"):
            raise _error(status.HTTP_429_TOO_MANY_REQUESTS, "TOO_MANY_TRIES", "Too many tries. Wait a few minutes.")
        row = store.get_check(body.check_id)
        if not row or row.get("user_id") != uid or row.get("exam_id") != body.exam_id or row.get("kind") != "start":
            raise _error(status.HTTP_404_NOT_FOUND, "CHECK_NOT_FOUND", "Do the face check first, then the ID card.")
        if row.get("id_card_path"):
            raise _error(status.HTTP_409_CONFLICT, "ID_CARD_ALREADY_SAVED", "Your ID card photo is already saved.")
        age = _seconds_since(row.get("created_at"))
        if age is not None and age > ID_CARD_WINDOW_SECONDS:
            raise _error(status.HTTP_409_CONFLICT, "CHECK_EXPIRED", "That took too long. Do the face check again.")
        exam_with_identity(store, body.exam_id)

        image = _decode(body.id_card, cfg)
        with pool.borrow() as (det, rec):
            reference = store.get_reference_embedding(uid, rebuild=rebuild_with(det, rec, cfg))
            info = analyze_id_card(image, reference, det, rec)
        path = store.upload_check_photo(body.exam_id, uid, f"{body.check_id}-id", to_jpeg(image))
        store.update_check(body.check_id, {
            "id_card_path": path,
            "details": {**(row.get("details") or {}), "id_card": info},
        })
        return IdCardResponse(saved=True, message="Your ID card photo is saved.")

    @application.post("/v1/identity/during", response_model=DuringCheckResponse)
    def identity_during(
        body: DuringCheckRequest,
        caller: Caller = Depends(require_user),
        cfg: Settings = Depends(get_settings),
        store: BiometricStore = Depends(get_biometric_store),
        pool: ModelPool = Depends(get_pool),
    ) -> DuringCheckResponse:
        uid = caller.user_id
        wait = during_gap.wait_left(f"during:{uid}")
        if wait > 0 or not during_calls.allow(f"during:{uid}"):
            raise _error(status.HTTP_429_TOO_MANY_REQUESTS, "TOO_SOON", "Checked a moment ago.")
        exam_with_identity(store, body.exam_id)
        attempt = store.get_attempt(body.attempt_id)
        if not attempt or attempt.get("student_id") != uid or attempt.get("exam_id") != body.exam_id:
            raise _error(status.HTTP_403_FORBIDDEN, "NOT_YOUR_ATTEMPT", "This isn't your exam attempt.")
        if attempt.get("status") not in ("in_progress", "interrupted"):
            raise _error(status.HTTP_409_CONFLICT, "ATTEMPT_CLOSED", "This exam attempt has ended.")

        store.link_start_checks(body.exam_id, uid, body.attempt_id)
        rows = store.attempt_checks(body.attempt_id)
        offset = _seconds_since(attempt.get("started_at"))

        # A start photo that didn't match the reference: raise the hint now that the attempt exists.
        starts = [r for r in rows if r.get("kind") == "start" and r.get("result") in ("match", "mismatch", "no_reference")]
        last_start = starts[-1] if starts else None
        if last_start and last_start.get("result") == "mismatch" and not (last_start.get("details") or {}).get("flagged"):
            store.update_check(last_start["id"], {"details": {**(last_start.get("details") or {}), "flagged": True}})
            store.add_flag(body.exam_id, uid, body.attempt_id, {
                "kind": "start", "check_id": last_start["id"], "compared_with": "reference",
                "similarity": last_start.get("similarity_reference"), "threshold": last_start.get("threshold"),
            })

        image = _decode(body.frame, cfg)
        with pool.borrow() as (det, rec):
            frame = analyze_frame(image, det, rec, cfg)
            reference = store.get_reference_embedding(uid, rebuild=rebuild_with(det, rec, cfg)) if frame.ok else None

        next_in = random.randint(240, 360)
        check_id = str(uuid.uuid4())
        base = {
            "id": check_id,
            "exam_id": body.exam_id,
            "user_id": uid,
            "exam_attempt_id": body.attempt_id,
            "kind": "during",
            "threshold": cfg.match_threshold,
            "offset_seconds": offset,
        }
        if not frame.ok:
            store.insert_check({**base, "result": "unclear", "reason": frame.reason,
                                "details": {"quality": frame.quality, "faces": frame.faces}})
            return DuringCheckResponse(recorded=True, next_in_seconds=next_in)

        anchor_row = pick_anchor(rows)
        anchor = store.decrypt(anchor_row.get("encrypted_embedding")) if anchor_row else None
        anchor_kind = None if anchor_row is None else ("start" if anchor_row.get("kind") == "start" else "first_frame")
        decision = decide_during(frame.embedding, anchor, anchor_kind, reference, cfg.match_threshold)
        flag = should_flag_during([r for r in rows if r.get("kind") == "during"], decision.result)
        photo_path = None
        if decision.result == "mismatch" or decision.becomes_anchor:
            photo_path = store.upload_check_photo(body.exam_id, uid, check_id, to_jpeg(image))
        store.insert_check(
            {
                **base,
                "result": decision.result,
                "reason": "OK",
                "similarity_start": decision.similarity_start,
                "similarity_reference": decision.similarity_reference,
                "photo_path": photo_path,
                "details": {
                    "compared_with": decision.compared_with,
                    "anchor_check_id": anchor_row.get("id") if anchor_row else None,
                    "quality": frame.quality,
                    "flagged": flag,
                },
            },
            embedding=frame.embedding if decision.becomes_anchor else None,
        )
        if flag:
            similarity = decision.similarity_start if decision.compared_with != "reference" else decision.similarity_reference
            store.add_flag(body.exam_id, uid, body.attempt_id, {
                "kind": "during", "check_id": check_id, "compared_with": decision.compared_with,
                "similarity": similarity, "threshold": cfg.match_threshold, "offset_seconds": offset,
            })
        return DuringCheckResponse(recorded=True, next_in_seconds=next_in)

    # ---- a student's own first photo (asked once) -------------------------------

    @application.get("/v1/identity/enrollment", response_model=EnrollmentResponse)
    def enrollment_status(
        caller: Caller = Depends(require_user),
        store: BiometricStore = Depends(get_biometric_store),
    ) -> EnrollmentResponse:
        uid = caller.user_id
        needed = not store.has_reference(uid)
        return EnrollmentResponse(needed=needed, id_card=False if needed else store.has_reference_id_card(uid))

    @application.post("/v1/identity/enroll/challenge", response_model=ChallengeResponse)
    def enroll_challenge(
        caller: Caller = Depends(require_user),
        cfg: Settings = Depends(get_settings),
        store: BiometricStore = Depends(get_biometric_store),
    ) -> ChallengeResponse:
        uid = caller.user_id
        if not identity_calls.allow(f"id:{uid}"):
            raise _error(status.HTTP_429_TOO_MANY_REQUESTS, "TOO_MANY_TRIES", "Too many tries. Wait a few minutes.")
        if store.has_reference(uid):
            raise _error(status.HTTP_409_CONFLICT, "ALREADY_ENROLLED", "Your photo is already saved.")
        try:
            issued = challenges.issue(cfg.face_challenge_secret, uid, ENROLL_SCOPE, cfg.challenge_ttl_seconds)
        except challenges.ChallengeError as err:
            raise _error(status.HTTP_503_SERVICE_UNAVAILABLE, err.code, err.message) from err
        return ChallengeResponse(**issued)

    @application.post("/v1/identity/enroll", response_model=EnrollResponse)
    def enroll(
        body: EnrollRequest,
        caller: Caller = Depends(require_user),
        cfg: Settings = Depends(get_settings),
        store: BiometricStore = Depends(get_biometric_store),
        pool: ModelPool = Depends(get_pool),
    ) -> EnrollResponse:
        """Saves the student's own reference photo, once. A second photo is refused
        (ALREADY_ENROLLED) until an admin deletes their face data."""
        uid = caller.user_id
        if not identity_calls.allow(f"id:{uid}"):
            raise _error(status.HTTP_429_TOO_MANY_REQUESTS, "TOO_MANY_TRIES", "Too many tries. Wait a few minutes.")
        try:
            challenge = challenges.verify(cfg.face_challenge_secret, body.token, uid, ENROLL_SCOPE)
        except challenges.ChallengeError as err:
            raise _error(status.HTTP_409_CONFLICT, err.code, err.message) from err
        if not used_tokens.claim(body.token):
            raise _error(status.HTTP_409_CONFLICT, "CHALLENGE_USED", "This check was already sent. Start it again.")
        if store.has_reference(uid):
            raise _error(status.HTTP_409_CONFLICT, "ALREADY_ENROLLED", "Your photo is already saved.")

        photo = _decode(body.photo, cfg)
        frames = [_decode(f, cfg) for f in body.frames]
        id_card = _decode(body.id_card, cfg) if body.id_card else None

        def retry(reason: str) -> EnrollResponse:
            text = ENROLL_MESSAGES.get(reason) or start_message(reason)
            return EnrollResponse(status="retry", reason=reason, message=text)

        with pool.borrow() as (det, rec):
            try:
                embedding, _quality = _strict_reference(photo, det, rec, cfg)
            except HTTPException as err:
                detail = err.detail if isinstance(err.detail, dict) else {}
                return retry(detail.get("code", "BLURRY_OR_LOW_QUALITY"))
            # The head turn proves a live person, and must be the same person as the photo.
            live = analyze_start(frames, challenge, det, rec, embedding, cfg)
            if live.result == "unclear":
                return retry(live.reason)
            if live.result != "match":
                return retry("NOT_SAME_PERSON")

        if not store.save_self_reference(uid, embedding, to_jpeg(photo, 92)):
            raise _error(status.HTTP_409_CONFLICT, "ALREADY_ENROLLED", "Your photo is already saved.")
        id_saved = False
        if id_card is not None:
            try:
                store.save_reference_id_card(uid, to_jpeg(id_card))
                id_saved = True
            except Exception as exc:  # noqa: BLE001 - the photo is saved; the card is a hint
                print(f"[face-service] could not save the ID card of {uid}: {type(exc).__name__}")
        return EnrollResponse(status="enrolled", reason="ENROLLED", message="Your photo is saved.", id_card_saved=id_saved)

    # ---- admins ----------------------------------------------------------------

    @application.post("/v1/admin/references", response_model=ReferenceResponse)
    def add_reference(
        body: ReferenceRequest,
        caller: Caller = Depends(require_admin),
        cfg: Settings = Depends(get_settings),
        store: BiometricStore = Depends(get_biometric_store),
        pool: ModelPool = Depends(get_pool),
    ) -> ReferenceResponse:
        if not store.user_exists(body.user_id):
            raise _error(status.HTTP_404_NOT_FOUND, "NO_SUCH_STUDENT", "This student doesn't exist.")
        image = _decode(body.image, cfg)
        with pool.borrow() as (det, rec):
            embedding, quality = _strict_reference(image, det, rec, cfg)
        path = store.save_reference(body.user_id, embedding, to_jpeg(image, 92), caller.user_id)
        return ReferenceResponse(user_id=body.user_id, status="enrolled", storage_path=path, quality=quality)

    @application.post("/v1/admin/references/from-check", response_model=ReferenceResponse)
    def reference_from_check(
        body: ReferenceFromCheckRequest,
        caller: Caller = Depends(require_admin),
        cfg: Settings = Depends(get_settings),
        store: BiometricStore = Depends(get_biometric_store),
        pool: ModelPool = Depends(get_pool),
    ) -> ReferenceResponse:
        check = store.get_check(body.check_id)
        if not check:
            raise _error(status.HTTP_404_NOT_FOUND, "NO_SUCH_CHECK", "This check doesn't exist.")
        if check.get("kind") != "start" or not check.get("photo_path"):
            raise _error(status.HTTP_409_CONFLICT, "NO_PHOTO", "This check has no photo to use.")
        photo = store.bucket.download(check["photo_path"])
        image = cv2.imdecode(np.frombuffer(photo, dtype=np.uint8), cv2.IMREAD_COLOR)
        if image is None:
            raise _error(status.HTTP_409_CONFLICT, "NO_PHOTO", "The photo of this check can't be read.")
        with pool.borrow() as (det, rec):
            embedding, quality = _strict_reference(image, det, rec, cfg)
        path = store.save_reference(check["user_id"], embedding, to_jpeg(image, 92), caller.user_id)
        return ReferenceResponse(user_id=check["user_id"], status="enrolled", storage_path=path, quality=quality)

    @application.delete("/v1/admin/students/{user_id}/face-data", response_model=DeleteResponse)
    def delete_face_data(
        user_id: uuid.UUID,
        _caller: Caller = Depends(require_admin),
        store: BiometricStore = Depends(get_biometric_store),
    ) -> DeleteResponse:
        result = store.delete_face_data(str(user_id))
        return DeleteResponse(user_id=str(user_id), **result)

    @application.exception_handler(BiometricError)
    async def biometric_error(_request, exc: BiometricError):
        code = 503 if exc.code == "BUSY" else 422
        return JSONResponse(status_code=code, content={"detail": {"code": exc.code, "message": exc.message}})

    return application


app = create_app()
