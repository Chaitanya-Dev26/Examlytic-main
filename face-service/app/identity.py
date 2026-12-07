"""What an identity check concludes, kept apart from HTTP and Supabase so it can be tested.

Results (attempt_identity_checks.result):
- match:        the face matched what it was compared with;
- mismatch:     a clear face that did not match: a hint for the reviewer, never a block;
- unclear:      no clear, live face (none, several, too small, blurred, turned away, no movement);
- no_reference: a clear face, but nothing to compare it with yet (it becomes the comparison
                for later checks).

During the exam each frame is compared with the first start photo of this attempt; without
one, with the student's reference photo; without either, the first clear frame becomes
the comparison (only then is a frame's template kept). A mismatch becomes an IDENTITY_MISMATCH flag only when two clear checks
in a row disagree (one bad frame is not enough), and once per run of mismatches.
"""

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

from engine import (
    BiometricError,
    DetectedFace,
    SFaceRecognizer,
    YuNetDetector,
    assess_face,
    cosine_similarity,
    evaluate_liveness,
    yaw_ratio,
)

START_MESSAGES = {
    "LIVENESS_PASSED": "Done. Your photo is saved for your teacher.",
    "INSUFFICIENT_FRAMES_FOR_LIVENESS": "The camera didn't send enough pictures. Try again.",
    "NO_FACE_DETECTED": "We couldn't see your face. Sit facing the camera with your whole face in the frame.",
    "MULTIPLE_FACES_DETECTED": "More than one face was in view. Make sure you're alone in the frame.",
    "FACE_TOO_SMALL": "Your face is too far from the camera. Move a little closer.",
    "BLURRY_OR_LOW_QUALITY": "The picture was blurred or too dark. Find more light and hold still before you turn.",
    "FACE_TURNED_AWAY": "Look straight at the camera when you press Start, then turn.",
    "STATIC_IMAGE_SPOOF": "We didn't see any movement. Press Start, then turn your head slowly.",
    "CHALLENGE_NOT_COMPLETED": "We didn't see your head turn. Press Start, then turn your head slowly to the side.",
    "INVALID_IMAGE": "The camera picture couldn't be read. Try again.",
}


def start_message(reason: str) -> str:
    return START_MESSAGES.get(reason, "Something went wrong with the check. Try again.")


@dataclass
class StartOutcome:
    result: str                      # match | mismatch | no_reference | unclear
    reason: str
    embedding: Optional[np.ndarray] = None
    best_index: Optional[int] = None
    similarity_reference: Optional[float] = None
    details: Dict[str, Any] = field(default_factory=dict)


def _best_frame(frames: Sequence[np.ndarray], det: YuNetDetector, min_face: int) -> Tuple[Optional[int], Optional[DetectedFace]]:
    """The frame where the single face looks most straight at the camera."""
    best: Tuple[Optional[int], Optional[DetectedFace], float] = (None, None, 9.0)
    for i, img in enumerate(frames):
        try:
            face = det.detect_single_face(img, min_face_size=min_face)
        except BiometricError:
            continue
        turn = abs(yaw_ratio(face) - 0.5)
        if turn < best[2]:
            best = (i, face, turn)
    return best[0], best[1]


def analyze_start(
    frames: Sequence[np.ndarray],
    challenge: str,
    det: YuNetDetector,
    rec: SFaceRecognizer,
    reference: Optional[np.ndarray],
    cfg: Any,
) -> StartOutcome:
    live = evaluate_liveness(
        frames,
        detector=det,
        challenge_type=challenge,
        min_face_size=cfg.min_face_size_px,
        min_sharpness=cfg.min_sharpness,
    )
    details: Dict[str, Any] = {
        "challenge": challenge,
        "liveness": {"passed": live.liveness_passed, "confidence": live.confidence, **live.metrics},
        "frames": live.frames_analyzed,
    }
    details["direction_ok"] = bool(live.metrics.get("direction_ok"))
    if not live.liveness_passed:
        return StartOutcome("unclear", live.reason, details=details)

    index, face = _best_frame(frames, det, cfg.min_face_size_px)
    if face is None or index is None:
        return StartOutcome("unclear", "NO_FACE_DETECTED", details=details)
    quality = assess_face(frames[index], face, cfg.compare_min_face_px, cfg.min_sharpness, cfg.max_turn)
    details["quality"] = quality.metrics
    if not quality.ok:
        return StartOutcome("unclear", quality.reason, details=details)

    embedding = rec.extract_embedding(frames[index], face)
    if reference is None:
        return StartOutcome("no_reference", "LIVENESS_PASSED", embedding, index, None, details)
    sim = round(cosine_similarity(embedding, reference), 4)
    result = "match" if sim >= cfg.match_threshold else "mismatch"
    return StartOutcome(result, "LIVENESS_PASSED", embedding, index, sim, details)


def analyze_id_card(
    image: np.ndarray,
    live_embedding: Optional[np.ndarray],
    det: YuNetDetector,
    rec: SFaceRecognizer,
) -> Dict[str, Any]:
    """The photo of the student holding the ID card: the biggest face is the person,
    the next one is (usually) the card. Both comparisons are hints for the reviewer,
    who sees the photo; a printed card face is small, so a low score proves nothing."""
    faces = sorted(det.detect_faces(image), key=lambda f: f.bbox.width * f.bbox.height, reverse=True)
    out: Dict[str, Any] = {"faces": len(faces)}
    if not faces:
        return out
    holder = rec.extract_embedding(image, faces[0])
    if live_embedding is not None:
        out["holder_vs_check"] = round(cosine_similarity(holder, live_embedding), 4)
    if len(faces) >= 2:
        card = faces[1]
        out["card_face_px"] = round(float(min(card.bbox.width, card.bbox.height)), 1)
        out["card_vs_holder"] = round(cosine_similarity(rec.extract_embedding(image, card), holder), 4)
    return out


@dataclass
class FrameOutcome:
    ok: bool
    reason: str
    embedding: Optional[np.ndarray] = None
    quality: Dict[str, float] = field(default_factory=dict)
    faces: int = 0


def analyze_frame(image: np.ndarray, det: YuNetDetector, rec: SFaceRecognizer, cfg: Any) -> FrameOutcome:
    faces = det.detect_faces(image)
    if not faces:
        return FrameOutcome(False, "NO_FACE_DETECTED", faces=0)
    if len(faces) > 1:
        return FrameOutcome(False, "MULTIPLE_FACES_DETECTED", faces=len(faces))
    quality = assess_face(image, faces[0], cfg.compare_min_face_px, cfg.min_sharpness, cfg.max_turn)
    if not quality.ok:
        return FrameOutcome(False, quality.reason, quality=quality.metrics, faces=1)
    return FrameOutcome(True, "OK", rec.extract_embedding(image, faces[0]), quality.metrics, 1)


def pick_anchor(rows: Sequence[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """What later checks are compared with: this attempt's FIRST start check with a clear
    face (the person who began the exam; a start check redone on resume doesn't replace
    it), else the first kept frame of the exam. Rows are oldest first and carry
    `encrypted_embedding`."""
    starts = [r for r in rows if r.get("kind") == "start" and r.get("encrypted_embedding")
              and r.get("result") in ("match", "mismatch", "no_reference")]
    if starts:
        return starts[0]
    during = [r for r in rows if r.get("kind") == "during" and r.get("encrypted_embedding")]
    return during[0] if during else None


@dataclass
class DuringDecision:
    result: str                      # match | mismatch | no_reference
    compared_with: Optional[str]     # "start" | "reference" | None
    similarity_start: Optional[float]
    similarity_reference: Optional[float]
    becomes_anchor: bool


def decide_during(
    embedding: np.ndarray,
    anchor: Optional[np.ndarray],
    anchor_kind: Optional[str],
    reference: Optional[np.ndarray],
    threshold: float,
) -> DuringDecision:
    sim_start = round(cosine_similarity(embedding, anchor), 4) if anchor is not None else None
    sim_ref = round(cosine_similarity(embedding, reference), 4) if reference is not None else None
    if sim_start is not None:
        return DuringDecision("match" if sim_start >= threshold else "mismatch", anchor_kind or "start", sim_start, sim_ref, False)
    if sim_ref is not None:
        # No start photo: every frame is compared with the reference, so someone who sat
        # the whole exam in another student's place still disagrees with it twice in a row.
        return DuringDecision("match" if sim_ref >= threshold else "mismatch", "reference", None, sim_ref, False)
    # Nothing to compare with: this frame becomes the comparison for the later ones.
    return DuringDecision("no_reference", None, None, None, True)


def should_flag_during(previous: Sequence[Dict[str, Any]], current_result: str) -> bool:
    """Flag on the second mismatch in a row, once per run of mismatches.

    `previous`: this attempt's earlier during checks, oldest first. Unclear frames
    neither count nor break a run."""
    if current_result != "mismatch":
        return False
    run: List[Dict[str, Any]] = []
    for row in reversed(previous):
        if row.get("kind") != "during" or row.get("result") not in ("match", "mismatch"):
            continue
        if row.get("result") == "match":
            break
        run.append(row)
    if not run:
        return False
    return not any((r.get("details") or {}).get("flagged") for r in run)


def resumed_start(outcome_result: str, sim_reference: Optional[float], sim_start: Optional[float], threshold: float) -> str:
    """A start check redone while the attempt runs (a resumed exam) must also match the
    attempt's first start photo."""
    if outcome_result == "unclear" or sim_start is None:
        return outcome_result
    if sim_start < threshold:
        return "mismatch"
    return outcome_result if sim_reference is not None else "match"
