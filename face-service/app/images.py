"""Decode a base64 image from a request, with size limits, and shrink it.

The first version had no limits: any number of frames of any size. One
12-megapixel frame costs ~0.8 s of CPU, so a few requests could stall the service.
"""

import base64
import binascii

import cv2
import numpy as np


class ImageRejected(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def decode_b64_image(raw_b64: str, max_bytes: int, max_side: int) -> np.ndarray:
    """base64 (raw or data URI) -> BGR image whose longest side is at most `max_side`."""
    payload = raw_b64.split(",", 1)[1] if raw_b64.startswith("data:") else raw_b64
    try:
        data = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ImageRejected("INVALID_IMAGE", "The image is not valid base64.") from exc
    if len(data) > max_bytes:
        raise ImageRejected("IMAGE_TOO_LARGE", f"Each image must be under {max_bytes // 1_000_000} MB.")
    img = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        raise ImageRejected("INVALID_IMAGE", "The image could not be read.")
    h, w = img.shape[:2]
    longest = max(h, w)
    if longest > max_side:
        scale = max_side / float(longest)
        img = cv2.resize(img, (max(1, int(w * scale)), max(1, int(h * scale))), interpolation=cv2.INTER_AREA)
    return img


def to_jpeg(img: np.ndarray, quality: int = 88) -> bytes:
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise ImageRejected("INVALID_IMAGE", "The image could not be saved.")
    return buf.tobytes()
