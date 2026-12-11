"""Multi-frame liveness: is this a person turning their head in front of the camera?

Changed on 5 Dec 2026 (review of the first version):
- at least `min_frames` usable frames are required. One still image used to pass;
- the head must really turn: the nose moves along the line between the eyes
  (`quality.yaw_ratio`). Moving, tilting, resizing or shearing a flat photo in software
  barely moves it, and camera noise on a still picture doesn't either;
- frames without a face, or blurred by the movement, are skipped instead of failing
  the check (a fast turn blurs a frame or two). A second face in any frame fails it;
- the direction the server asked for (`turn_left` / `turn_right`) is recorded as
  `direction_ok`. It is not enforced, because a mirrored camera would fail an honest
  student every time.

Honest limit: a browser can't prove the frames come from a real camera. Someone who
scripts the requests can send frames rendered from a 3D model of a face. This check
stops a photo held up to the camera. The checks during the exam, the recording and
the human reviewer catch the rest.
"""

from collections import Counter
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Union

import cv2
import numpy as np

from .detector import YuNetDetector, decode_image
from .quality import face_sharpness, yaw_ratio
from .types import BiometricError, DetectedFace

CHALLENGES = ("turn_left", "turn_right")


@dataclass(frozen=True)
class LivenessResult:
    liveness_passed: bool
    confidence: float
    reason: str
    frames_analyzed: int
    metrics: Dict[str, float] = field(default_factory=dict)


def evaluate_liveness(
    frames: Sequence[Union[bytes, np.ndarray]],
    detector: Optional[YuNetDetector] = None,
    challenge_type: Optional[str] = None,
    min_face_size: int = 48,
    min_sharpness: float = 18.0,
    min_motion_delta: float = 0.35,
    min_turn: float = 0.12,
    min_frames: int = 3,
    min_turned_frames: int = 2,
) -> LivenessResult:
    """Check a short burst of webcam frames for one sharp face that turns."""
    if len(frames) < min_frames:
        return LivenessResult(False, 0.0, "INSUFFICIENT_FRAMES_FOR_LIVENESS", len(frames))

    det = detector or YuNetDetector()
    decoded: List[np.ndarray] = []
    faces: List[DetectedFace] = []
    sharpness: List[float] = []
    skipped: Counter = Counter()

    for frame in frames:
        try:
            bgr = decode_image(frame)
            found = det.detect_faces(bgr)
        except BiometricError as err:
            return LivenessResult(False, 0.0, err.code, len(faces))
        if len(found) > 1:
            return LivenessResult(False, 0.0, "MULTIPLE_FACES_DETECTED", len(faces) + 1)
        if not found:
            skipped["NO_FACE_DETECTED"] += 1
            continue
        face = found[0]
        if min(face.bbox.width, face.bbox.height) < min_face_size:
            skipped["FACE_TOO_SMALL"] += 1
            continue
        sharp = face_sharpness(bgr, face)
        if sharp < min_sharpness:
            skipped["BLURRY_OR_LOW_QUALITY"] += 1
            continue
        decoded.append(bgr)
        faces.append(face)
        sharpness.append(sharp)

    if len(faces) < min_frames:
        reason = skipped.most_common(1)[0][0] if skipped else "INSUFFICIENT_FRAMES_FOR_LIVENESS"
        return LivenessResult(False, 0.0, reason, len(faces), {k.lower(): float(v) for k, v in skipped.items()})

    yaws = [yaw_ratio(f) for f in faces]
    pixel_diffs: List[float] = []
    landmark_shifts: List[float] = []
    for i in range(1, len(decoded)):
        prev_gray = cv2.cvtColor(cv2.resize(decoded[i - 1], (160, 120)), cv2.COLOR_BGR2GRAY)
        curr_gray = cv2.cvtColor(cv2.resize(decoded[i], (160, 120)), cv2.COLOR_BGR2GRAY)
        pixel_diffs.append(float(np.mean(np.abs(curr_gray.astype(np.float32) - prev_gray.astype(np.float32)))))
        prev_pts = np.asarray(faces[i - 1].landmarks, dtype=np.float32)
        curr_pts = np.asarray(faces[i].landmarks, dtype=np.float32)
        landmark_shifts.append(float(np.mean(np.linalg.norm(curr_pts - prev_pts, axis=1))))

    max_pixel_diff = max(pixel_diffs)
    max_landmark_shift = max(landmark_shifts)
    yaw_span = max(yaws) - min(yaws)
    # Person's left = the nose moves toward their left eye in a camera frame = yaw grows.
    turned_left = max(yaws) - yaws[0]
    turned_right = yaws[0] - min(yaws)
    # A real turn holds for a moment; one jittery landmark doesn't count. YuNet's landmarks
    # move up to ~0.15 on a low-resolution photo that is only tilted or moved (5 Dec 2026).
    turn = max(turned_left, turned_right)
    turned_frames = sum(1 for y in yaws if abs(y - yaws[0]) >= 0.75 * min_turn)
    direction_ok = (
        (challenge_type == "turn_left" and turned_left >= min_turn)
        or (challenge_type == "turn_right" and turned_right >= min_turn)
    )
    metrics = {
        "avg_sharpness": round(float(np.mean(sharpness)), 3),
        "max_pixel_diff": round(max_pixel_diff, 4),
        "max_landmark_shift": round(max_landmark_shift, 4),
        "yaw_span": round(yaw_span, 4),
        "turned_left": round(turned_left, 4),
        "turned_right": round(turned_right, 4),
        "direction_ok": 1.0 if direction_ok else 0.0,
        "turned_frames": float(turned_frames),
        "frames_skipped": float(sum(skipped.values())),
    }

    # Identical frames: a re-sent still image.
    if max_pixel_diff < min_motion_delta and max_landmark_shift < 0.25:
        return LivenessResult(False, 0.15, "STATIC_IMAGE_SPOOF", len(decoded), metrics)

    # The head has to turn, and stay turned for at least two frames.
    if turn < min_turn or turned_frames < min_turned_frames:
        return LivenessResult(False, 0.25, "CHALLENGE_NOT_COMPLETED", len(decoded), metrics)

    confidence = min(
        0.99,
        0.70
        + min(0.15, turn / 2.0)
        + min(0.10, max_landmark_shift / 10.0)
        + (0.04 if direction_ok else 0.0),
    )
    return LivenessResult(True, round(confidence, 4), "LIVENESS_PASSED", len(decoded), metrics)
