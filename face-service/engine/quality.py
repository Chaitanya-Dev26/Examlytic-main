"""Is a detected face good enough to compare? (size, sharpness, how far it is turned)

A face that is small, blurred or turned far away gives a low similarity even for
the right person. Such frames are recorded as "unclear" instead of being
compared, so they never turn into a false "didn't match" (fairness rule 6).
"""

from dataclasses import dataclass, field
from typing import Dict

import cv2
import numpy as np

from .types import DetectedFace


def yaw_ratio(face: DetectedFace) -> float:
    """Where the nose tip sits along the line between the eyes: 0.5 = facing the camera.

    Measured along the eye line, so tilting, moving or resizing a flat photo doesn't
    change it, while a real head turn moves the nose (it sticks out) a lot: ~0.15-0.3
    for a 20-40 degree turn. In a camera frame (not mirrored) it grows when the person
    turns to their own left and shrinks when they turn to their right.
    """
    r = np.asarray(face.landmarks[0], dtype=np.float64)
    l = np.asarray(face.landmarks[1], dtype=np.float64)
    n = np.asarray(face.landmarks[2], dtype=np.float64)
    eye = l - r
    span = float(eye @ eye)
    if span < 1e-6:
        return 0.5
    return float(((n - r) @ eye) / span)


def face_sharpness(bgr: np.ndarray, face: DetectedFace) -> float:
    """Variance of the Laplacian over the face box (low = blurred)."""
    h, w = bgr.shape[:2]
    x1 = max(0, int(face.bbox.x))
    y1 = max(0, int(face.bbox.y))
    x2 = min(w, int(face.bbox.x + face.bbox.width))
    y2 = min(h, int(face.bbox.y + face.bbox.height))
    roi = bgr[y1:y2, x1:x2]
    if roi.size == 0:
        return 0.0
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


@dataclass(frozen=True)
class FaceQuality:
    ok: bool
    reason: str  # "OK" | "FACE_TOO_SMALL" | "BLURRY_OR_LOW_QUALITY" | "FACE_TURNED_AWAY"
    metrics: Dict[str, float] = field(default_factory=dict)


def assess_face(
    bgr: np.ndarray,
    face: DetectedFace,
    min_face_size: int = 64,
    min_sharpness: float = 18.0,
    max_turn: float = 0.25,
) -> FaceQuality:
    """Good enough to compare: big enough, sharp enough, and roughly facing the camera."""
    sharp = face_sharpness(bgr, face)
    yaw = yaw_ratio(face)
    size = float(min(face.bbox.width, face.bbox.height))
    metrics = {"face_px": round(size, 1), "sharpness": round(sharp, 2), "yaw": round(yaw, 3)}
    if size < min_face_size:
        return FaceQuality(False, "FACE_TOO_SMALL", metrics)
    if sharp < min_sharpness:
        return FaceQuality(False, "BLURRY_OR_LOW_QUALITY", metrics)
    if abs(yaw - 0.5) > max_turn:
        return FaceQuality(False, "FACE_TURNED_AWAY", metrics)
    return FaceQuality(True, "OK", metrics)
