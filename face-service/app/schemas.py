"""Request and response bodies of the face service."""

from typing import Dict, List, Optional

from pydantic import BaseModel, Field

UUID_PATTERN = r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
# One base64 image: ~2.7 MB of text for the 2 MB default cap (the decoded size is checked too).
B64_MAX = 3_000_000


class HealthResponse(BaseModel):
    status: str
    service: str
    models_loaded: bool
    model_workers: int
    configured: Dict[str, bool]


class ChallengeRequest(BaseModel):
    exam_id: str = Field(..., pattern=UUID_PATTERN)


class ChallengeResponse(BaseModel):
    challenge: str
    prompt: str
    token: str
    expires_in: int


class StartCheckRequest(BaseModel):
    exam_id: str = Field(..., pattern=UUID_PATTERN)
    token: str = Field(..., min_length=20, max_length=600)
    frames: List[str] = Field(..., min_length=3, max_length=8)
    id_card: Optional[str] = Field(None, max_length=B64_MAX)


class EnrollRequest(BaseModel):
    """A student's own first reference photo: the front photo, the head-turn frames
    (proof a live person is there) and, optionally, the ID card photo."""
    token: str = Field(..., min_length=20, max_length=600)
    photo: str = Field(..., max_length=B64_MAX)
    frames: List[str] = Field(..., min_length=3, max_length=8)
    id_card: Optional[str] = Field(None, max_length=B64_MAX)


class EnrollmentResponse(BaseModel):
    # True: the student has no reference photo yet and should take one.
    needed: bool
    # An ID card photo was registered with the first photo: only then does the
    # identity check before an exam ask for the card.
    id_card: bool = False


class EnrollResponse(BaseModel):
    # "enrolled": saved; "retry": take it again (message says why).
    status: str
    reason: str
    message: str
    id_card_saved: bool = False


class StartCheckResponse(BaseModel):
    # "done": the face was captured (the student isn't told whether it matched);
    # "retry": no clear, live face was seen.
    status: str
    reason: str
    message: str
    check_id: Optional[str] = None
    # The ID card photo was stored: later tries can leave it out.
    id_card_saved: bool = False


class IdCardRequest(BaseModel):
    exam_id: str = Field(..., pattern=UUID_PATTERN)
    check_id: str = Field(..., pattern=UUID_PATTERN)
    id_card: str = Field(..., min_length=16, max_length=B64_MAX)


class IdCardResponse(BaseModel):
    # The student is told only that the photo was saved; the comparison is for the reviewer.
    saved: bool
    message: str


class DuringCheckRequest(BaseModel):
    exam_id: str = Field(..., pattern=UUID_PATTERN)
    attempt_id: str = Field(..., pattern=UUID_PATTERN)
    frame: str = Field(..., min_length=16, max_length=B64_MAX)


class DuringCheckResponse(BaseModel):
    recorded: bool
    next_in_seconds: int


class ReferenceRequest(BaseModel):
    user_id: str = Field(..., pattern=UUID_PATTERN)
    image: str = Field(..., min_length=16, max_length=B64_MAX)


class ReferenceFromCheckRequest(BaseModel):
    check_id: str = Field(..., pattern=UUID_PATTERN)


class ReferenceResponse(BaseModel):
    user_id: str
    status: str
    storage_path: str
    quality: Dict[str, float]


class DeleteResponse(BaseModel):
    user_id: str
    photos_removed: int
    checks_cleared: int


class ErrorDetail(BaseModel):
    code: str
    message: str


def frames_ok(frames: List[str]) -> bool:
    return all(isinstance(f, str) and 16 <= len(f) <= B64_MAX for f in frames)
