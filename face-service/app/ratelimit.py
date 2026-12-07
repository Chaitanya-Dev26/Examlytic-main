"""Per-key sliding-window limits, kept in memory (one service process)."""

import threading
import time
from collections import defaultdict, deque
from typing import Deque, Dict, Optional


class RateLimiter:
    """At most `limit` calls per `window_seconds` for each key."""

    def __init__(self, limit: int, window_seconds: float) -> None:
        self.limit = limit
        self.window = window_seconds
        self._calls: Dict[str, Deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str, now: Optional[float] = None) -> bool:
        t = time.monotonic() if now is None else now
        with self._lock:
            calls = self._calls[key]
            while calls and calls[0] <= t - self.window:
                calls.popleft()
            if len(calls) >= self.limit:
                return False
            calls.append(t)
            if len(self._calls) > 10_000:  # forget idle keys
                for k in [k for k, v in self._calls.items() if not v][:5_000]:
                    del self._calls[k]
            return True


class MinInterval:
    """At least `seconds` between two calls with the same key."""

    def __init__(self, seconds: float) -> None:
        self.seconds = seconds
        self._last: Dict[str, float] = {}
        self._lock = threading.Lock()

    def wait_left(self, key: str, now: Optional[float] = None) -> float:
        """0 when allowed (and the call is counted), otherwise seconds to wait."""
        t = time.monotonic() if now is None else now
        with self._lock:
            last = self._last.get(key)
            if last is not None and t - last < self.seconds:
                return round(self.seconds - (t - last), 1)
            self._last[key] = t
            if len(self._last) > 20_000:
                cutoff = t - 3600
                self._last = {k: v for k, v in self._last.items() if v > cutoff}
            return 0.0
