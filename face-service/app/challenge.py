"""Head-turn challenges chosen and signed by the server.

The browser asks for a challenge, shows the prompt, and sends the frames back
with the token. The token says who it is for, which exam, which direction and
until when, signed with HMAC-SHA256, so it can't be made up, reused for another
student or exam, or kept for later.
"""

import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
from typing import Dict, Optional

from engine import CHALLENGES

PROMPTS = {
    "turn_left": "Look at the camera, press Start, then slowly turn your head to your left.",
    "turn_right": "Look at the camera, press Start, then slowly turn your head to your right.",
}


class ChallengeError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _key(secret: str) -> bytes:
    if not secret or len(secret.strip()) < 16:
        raise ChallengeError("NOT_CONFIGURED", "FACE_CHALLENGE_SECRET must be set (16+ characters).")
    return hashlib.sha256(("challenge:" + secret).encode("utf-8")).digest()


def issue(secret: str, user_id: str, exam_id: str, ttl_seconds: int = 90, now: Optional[float] = None) -> Dict:
    challenge = secrets.choice(CHALLENGES)
    body = {"u": user_id, "e": exam_id, "c": challenge, "x": int((now or time.time()) + ttl_seconds), "n": secrets.token_hex(8)}
    payload = _b64(json.dumps(body, separators=(",", ":")).encode("utf-8"))
    sig = _b64(hmac.new(_key(secret), payload.encode("ascii"), hashlib.sha256).digest())
    return {"challenge": challenge, "prompt": PROMPTS[challenge], "token": f"{payload}.{sig}", "expires_in": ttl_seconds}


def verify(secret: str, token: str, user_id: str, exam_id: str, now: Optional[float] = None) -> str:
    """Returns the challenge ('turn_left' / 'turn_right') or raises ChallengeError."""
    try:
        payload, sig = token.split(".", 1)
        expected = _b64(hmac.new(_key(secret), payload.encode("ascii"), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, expected):
            raise ChallengeError("CHALLENGE_INVALID", "This check was not started here. Start it again.")
        body = json.loads(_unb64(payload))
    except ChallengeError:
        raise
    except Exception as exc:  # noqa: BLE001 - any malformed token
        raise ChallengeError("CHALLENGE_INVALID", "This check was not started here. Start it again.") from exc
    if body.get("u") != user_id or body.get("e") != exam_id:
        raise ChallengeError("CHALLENGE_INVALID", "This check belongs to another student or exam.")
    if int(body.get("x", 0)) < int(now or time.time()):
        raise ChallengeError("CHALLENGE_EXPIRED", "The check took too long. Start it again.")
    if body.get("c") not in CHALLENGES:
        raise ChallengeError("CHALLENGE_INVALID", "Unknown check. Start it again.")
    return body["c"]


class SingleUse:
    """Each challenge token works once: a new try needs a new challenge."""

    def __init__(self, ttl_seconds: float) -> None:
        self.ttl = ttl_seconds
        self._seen: Dict[str, float] = {}
        self._lock = threading.Lock()

    def claim(self, token: str, now: Optional[float] = None) -> bool:
        t = time.monotonic() if now is None else now
        key = hashlib.sha256(token.encode("utf-8")).hexdigest()
        with self._lock:
            if len(self._seen) > 50_000:
                self._seen = {k: v for k, v in self._seen.items() if v > t}
            if self._seen.get(key, 0) > t:
                return False
            self._seen[key] = t + self.ttl
            return True
