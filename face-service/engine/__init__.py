"""Reusable biometric recognition primitives decoupled from Supabase & HTTP layers."""

from .detector import YuNetDetector, decode_image, detect_face
from .liveness import CHALLENGES, LivenessResult, evaluate_liveness
from .matcher import (
    DEFAULT_AMBIGUITY_MARGIN,
    DEFAULT_IDENTIFY_THRESHOLD,
    DEFAULT_VERIFY_THRESHOLD,
    compare_faces,
    cosine_similarity,
    identify_student,
    l2_normalize,
)
from .pool import ModelPool
from .quality import FaceQuality, assess_face, face_sharpness, yaw_ratio
from .recognizer import SFaceRecognizer, generate_embedding
from .types import (
    BiometricError,
    BoundingBox,
    CandidateScore,
    DetectedFace,
    FaceTooSmallError,
    IdentificationResult,
    MatchResult,
    MultipleFacesDetectedError,
    NoFaceDetectedError,
)

__all__ = [
    "CHALLENGES",
    "FaceQuality",
    "ModelPool",
    "assess_face",
    "face_sharpness",
    "yaw_ratio",
    "BiometricError",
    "BoundingBox",
    "CandidateScore",
    "DEFAULT_AMBIGUITY_MARGIN",
    "DEFAULT_IDENTIFY_THRESHOLD",
    "DEFAULT_VERIFY_THRESHOLD",
    "DetectedFace",
    "FaceTooSmallError",
    "IdentificationResult",
    "LivenessResult",
    "MatchResult",
    "MultipleFacesDetectedError",
    "NoFaceDetectedError",
    "SFaceRecognizer",
    "YuNetDetector",
    "compare_faces",
    "cosine_similarity",
    "decode_image",
    "detect_face",
    "evaluate_liveness",
    "generate_embedding",
    "identify_student",
    "l2_normalize",
]

