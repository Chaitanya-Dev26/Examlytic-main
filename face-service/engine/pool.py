"""A small pool of model copies, so two requests never share one OpenCV model.

OpenCV's FaceDetectorYN and FaceRecognizerSF are not thread-safe. The web
server runs requests on several threads, and sharing one detector between them
crashed the whole process (review of 5 Dec 2026: 8 requests at once killed it).
Each request borrows its own detector + recognizer pair and gives it back.
"""

from contextlib import contextmanager
from queue import Empty, Queue
from typing import Iterator, Tuple

from .detector import YuNetDetector
from .recognizer import SFaceRecognizer
from .types import BiometricError

ModelPair = Tuple[YuNetDetector, SFaceRecognizer]


class ModelPool:
    """`size` copies of the detector and recognizer; requests take turns per copy."""

    def __init__(self, size: int = 2, score_threshold: float = 0.75) -> None:
        if size < 1:
            raise ValueError("The model pool needs at least one copy.")
        self.size = size
        self._free: "Queue[ModelPair]" = Queue()
        for _ in range(size):
            self._free.put((YuNetDetector(score_threshold=score_threshold), SFaceRecognizer()))

    @contextmanager
    def borrow(self, timeout: float = 30.0) -> Iterator[ModelPair]:
        try:
            pair = self._free.get(timeout=timeout)
        except Empty as exc:
            raise BiometricError("BUSY", "The face service is busy. Try again in a moment.") from exc
        try:
            yield pair
        finally:
            self._free.put(pair)
