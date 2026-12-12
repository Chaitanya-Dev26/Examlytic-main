"""Shared helpers for the face service tests.

Real-model tests need the ONNX models (python scripts/download_models.py) and skip
without them. The two portraits in tests/fixtures are public domain (see their README).
"""

import base64
import sys
from pathlib import Path

import cv2
import numpy as np
import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine.detector import DEFAULT_YUNET_MODEL  # noqa: E402
from engine.recognizer import DEFAULT_SFACE_MODEL  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"
MODELS_PRESENT = DEFAULT_YUNET_MODEL.exists() and DEFAULT_SFACE_MODEL.exists()
requires_models = pytest.mark.skipif(not MODELS_PRESENT, reason="models not downloaded (scripts/download_models.py)")


# Square crops around each face (x, y, side), so the face is ~140 px wide in a
# 640x480 frame, as from a webcam about half a metre away.
CROPS = {"collins.jpg": (93, 0, 260), "hopper.jpg": (4, 0, 222)}


def portrait(name: str) -> np.ndarray:
    img = cv2.imread(str(FIXTURES / name))
    x, y, side = CROPS[name]
    return img[y:y + side, x:x + side]


def webcam_frame(name: str, scale: float = 1.0, roll: float = 0.0, shift: int = 0) -> np.ndarray:
    """A 640x480 frame with the portrait in the middle, like a webcam picture."""
    img = portrait(name)
    canvas = np.full((480, 640, 3), 90, np.uint8)
    h, w = img.shape[:2]
    s = 360 / max(h, w)
    img = cv2.resize(img, (int(w * s), int(h * s)))
    y, x = (480 - img.shape[0]) // 2, (640 - img.shape[1]) // 2
    canvas[y:y + img.shape[0], x:x + img.shape[1]] = img
    m = cv2.getRotationMatrix2D((320, 240), roll, scale)
    m[0, 2] += shift
    return cv2.warpAffine(canvas, m, (640, 480), borderValue=(90, 90, 90))


def side_by_side(a: str, b: str) -> np.ndarray:
    """Two portraits in one frame (two faces)."""
    left = cv2.resize(portrait(a), (300, 300))
    right = cv2.resize(portrait(b), (300, 300))
    canvas = np.full((480, 640, 3), 90, np.uint8)
    canvas[90:390, 10:310] = left
    canvas[90:390, 330:630] = right
    return canvas


def holding_card(holder: str, card: str) -> np.ndarray:
    """A student (big face) holding an ID card (a smaller face) next to it."""
    person = cv2.resize(portrait(holder), (320, 320))
    card_face = cv2.resize(portrait(card), (170, 170))
    canvas = np.full((480, 640, 3), 90, np.uint8)
    canvas[80:400, 20:340] = person
    canvas[150:320, 420:590] = card_face
    return canvas


def to_b64(img: np.ndarray, quality: int = 90) -> str:
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    assert ok
    return base64.b64encode(buf.tobytes()).decode("ascii")
