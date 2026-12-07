"""Liveness (5 Dec 2026 rules): several frames, a real head turn held for two frames,
skipped blurred or face-less frames, and photos moved in software never passing."""

from pathlib import Path

import cv2
import numpy as np
import pytest

from conftest import requires_models, webcam_frame
from engine import BoundingBox, DetectedFace, evaluate_liveness


def _textured(seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return rng.integers(40, 220, size=(240, 320, 3), dtype=np.uint8)


def _face(nose_x: float) -> DetectedFace:
    # eyes at x=60 and x=100, so yaw = (nose_x - 60) / 40
    return DetectedFace(
        bbox=BoundingBox(x=30, y=30, width=100, height=100),
        confidence=0.98,
        landmarks=((60.0, 70.0), (100.0, 70.0), (nose_x, 90.0), (65.0, 115.0), (95.0, 115.0)),
        raw_detection=np.zeros(15, dtype=np.float32),
    )


class _SeqDetector:
    """Returns the given faces per frame: a list per call (empty = no face)."""

    model_path = Path(__file__)

    def __init__(self, per_frame):
        self.per_frame = list(per_frame)
        self.i = 0

    def detect_faces(self, _img):
        out = self.per_frame[min(self.i, len(self.per_frame) - 1)]
        self.i += 1
        return out


def _turn(*noses):
    return _SeqDetector([[_face(n)] for n in noses])


def test_fewer_than_three_frames_never_pass():
    res = evaluate_liveness([_textured(1), _textured(2)], detector=_turn(80, 90))
    assert not res.liveness_passed
    assert res.reason == "INSUFFICIENT_FRAMES_FOR_LIVENESS"


def test_the_same_frame_sent_again_is_a_still_image():
    frame = _textured(3)
    res = evaluate_liveness([frame, frame.copy(), frame.copy()], detector=_turn(80, 80, 80))
    assert not res.liveness_passed
    assert res.reason == "STATIC_IMAGE_SPOOF"


def test_a_held_turn_passes_and_records_the_direction():
    frames = [_textured(i) for i in range(5)]
    # yaw 0.5 -> 0.75 (turned to the person's left) and held
    res = evaluate_liveness(frames, detector=_turn(80, 85, 90, 90, 89), challenge_type="turn_left")
    assert res.liveness_passed, res
    assert res.metrics["direction_ok"] == 1.0
    res = evaluate_liveness(frames, detector=_turn(80, 85, 90, 90, 89), challenge_type="turn_right")
    assert res.liveness_passed  # the wrong way still passes (mirrored cameras), but it's recorded
    assert res.metrics["direction_ok"] == 0.0


def test_one_jittery_frame_is_not_a_turn():
    frames = [_textured(i) for i in range(5)]
    res = evaluate_liveness(frames, detector=_turn(80, 80, 88, 80, 81))
    assert not res.liveness_passed
    assert res.reason == "CHALLENGE_NOT_COMPLETED"


def test_a_small_turn_is_not_enough():
    frames = [_textured(i) for i in range(5)]
    res = evaluate_liveness(frames, detector=_turn(80, 82, 83, 83, 82))  # 0.075
    assert not res.liveness_passed
    assert res.reason == "CHALLENGE_NOT_COMPLETED"


def test_frames_without_a_face_are_skipped():
    frames = [_textured(i) for i in range(6)]
    det = _SeqDetector([[_face(80)], [], [_face(86)], [_face(90)], [], [_face(90)]])
    res = evaluate_liveness(frames, detector=det, challenge_type="turn_left")
    assert res.liveness_passed, res
    assert res.metrics["frames_skipped"] == 2.0


def test_too_few_frames_with_a_face_says_why():
    frames = [_textured(i) for i in range(4)]
    det = _SeqDetector([[_face(80)], [], [], [_face(90)]])
    res = evaluate_liveness(frames, detector=det)
    assert not res.liveness_passed
    assert res.reason == "NO_FACE_DETECTED"


def test_a_second_face_fails_the_check():
    frames = [_textured(i) for i in range(4)]
    det = _SeqDetector([[_face(80)], [_face(85), _face(70)], [_face(90)], [_face(90)]])
    res = evaluate_liveness(frames, detector=det)
    assert not res.liveness_passed
    assert res.reason == "MULTIPLE_FACES_DETECTED"


def test_blurred_frames_are_skipped_not_fatal():
    sharp = [_textured(i) for i in range(4)]
    flat = np.full((240, 320, 3), 128, dtype=np.uint8)
    res = evaluate_liveness(sharp[:2] + [flat] + sharp[2:], detector=_turn(80, 86, 90, 90, 90), challenge_type="turn_left")
    assert res.liveness_passed, res
    res = evaluate_liveness([flat, flat.copy(), flat.copy()], detector=_turn(80, 90, 90))
    assert not res.liveness_passed
    assert res.reason == "BLURRY_OR_LOW_QUALITY"


@requires_models
@pytest.mark.parametrize("name", ["collins.jpg", "hopper.jpg"])
def test_a_photo_moved_tilted_or_resized_in_software_never_passes(name):
    from engine import YuNetDetector

    det = YuNetDetector()
    bursts = {
        "tilted": [webcam_frame(name, roll=r) for r in (-15, -5, 0, 5, 15, 0)],
        "moved and resized": [webcam_frame(name, scale=s, shift=x) for s, x in ((0.9, -40), (1.0, 0), (1.1, 40), (1.0, 20))],
        "one still frame": [webcam_frame(name)] * 6,
    }
    for label, frames in bursts.items():
        res = evaluate_liveness(frames, detector=det, challenge_type="turn_left")
        assert not res.liveness_passed, f"{label}: {res}"


@requires_models
def test_a_printed_photo_turned_toward_the_camera_never_passes():
    from engine import YuNetDetector

    det = YuNetDetector()

    def turned(img, deg, dist):
        h, w = img.shape[:2]
        t, f = np.radians(deg), w * dist
        src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
        dst = []
        for x, y in src:
            X, Y = x - w / 2, y - h / 2
            z = f + X * np.sin(t)
            dst.append([w / 2 + f * X * np.cos(t) / z, h / 2 + f * Y / z])
        m = cv2.getPerspectiveTransform(src, np.float32(dst))
        return cv2.warpPerspective(img, m, (w, h), borderValue=(90, 90, 90))

    for name in ("collins.jpg", "hopper.jpg"):
        base = webcam_frame(name)
        frames = [turned(base, d, 1.0) for d in (0, -20, -40, -40, -20, 0)]
        res = evaluate_liveness(frames, detector=det, challenge_type="turn_left")
        assert not res.liveness_passed, f"{name}: {res}"
