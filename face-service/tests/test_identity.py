"""What a check concludes: comparisons, the two-in-a-row flag rule, and real faces."""

import numpy as np
import pytest

from conftest import holding_card, requires_models, side_by_side, webcam_frame
from app.config import Settings
from app.crypto import decrypt_embedding, encrypt_embedding
from app.identity import (
    analyze_frame,
    analyze_id_card,
    analyze_start,
    decide_during,
    pick_anchor,
    resumed_start,
    should_flag_during,
    start_message,
)
from engine import l2_normalize

CFG = Settings(face_embedding_secret="x" * 32, face_challenge_secret="y" * 32)


def vec(seed):
    return l2_normalize(np.random.default_rng(seed).normal(size=128).astype(np.float32))


def test_templates_are_encrypted_and_round_trip():
    v = vec(1)
    token = encrypt_embedding(v, "a" * 32)
    assert np.allclose(decrypt_embedding(token, "a" * 32), v)
    with pytest.raises(Exception):
        decrypt_embedding(token, "b" * 32)


def test_during_compares_with_the_start_photo_first():
    a = vec(1)
    d = decide_during(a, anchor=a, anchor_kind="start", reference=vec(2), threshold=0.4)
    assert (d.result, d.compared_with, d.becomes_anchor) == ("match", "start", False)
    assert d.similarity_start == pytest.approx(1.0, abs=1e-3)
    assert d.similarity_reference is not None  # recorded, but not what decides


def test_without_a_start_photo_every_frame_is_compared_with_the_reference():
    d = decide_during(vec(1), anchor=None, anchor_kind=None, reference=vec(2), threshold=0.4)
    assert (d.result, d.compared_with, d.becomes_anchor) == ("mismatch", "reference", False)


def test_with_nothing_to_compare_the_first_frame_becomes_the_comparison():
    d = decide_during(vec(1), anchor=None, anchor_kind=None, reference=None, threshold=0.4)
    assert (d.result, d.becomes_anchor) == ("no_reference", True)


def test_anchor_is_the_latest_clear_start_else_the_first_kept_frame():
    rows = [
        {"id": "s1", "kind": "start", "result": "unclear", "encrypted_embedding": None},
        {"id": "s2", "kind": "start", "result": "no_reference", "encrypted_embedding": "t2"},
        {"id": "s3", "kind": "start", "result": "match", "encrypted_embedding": "t3"},
        {"id": "d1", "kind": "during", "result": "match", "encrypted_embedding": None},
    ]
    assert pick_anchor(rows)["id"] == "s2"  # the first clear start, not one redone later
    rows = [
        {"id": "d1", "kind": "during", "result": "no_reference", "encrypted_embedding": "t1"},
        {"id": "d2", "kind": "during", "result": "match", "encrypted_embedding": None},
    ]
    assert pick_anchor(rows)["id"] == "d1"
    assert pick_anchor([]) is None


def row(result, flagged=False, kind="during"):
    return {"kind": kind, "result": result, "details": {"flagged": flagged}}


def test_one_mismatch_is_not_enough_two_in_a_row_flag_once():
    assert not should_flag_during([], "mismatch")
    assert not should_flag_during([row("match")], "mismatch")
    assert should_flag_during([row("match"), row("mismatch")], "mismatch")
    # already flagged in this run: no second flag
    assert not should_flag_during([row("mismatch"), row("mismatch", flagged=True)], "mismatch")
    # a match ends the run; a new run can flag again
    assert should_flag_during([row("mismatch", flagged=True), row("match"), row("mismatch")], "mismatch")
    # unclear frames neither count nor break a run
    assert should_flag_during([row("mismatch"), row("unclear")], "mismatch")
    assert not should_flag_during([row("mismatch")], "match")


def test_students_get_plain_messages():
    assert start_message("LIVENESS_PASSED").startswith("Done")
    assert "head turn" in start_message("CHALLENGE_NOT_COMPLETED")
    assert start_message("SOMETHING_NEW")  # never empty


@pytest.fixture(scope="module")
def models():
    from engine import SFaceRecognizer, YuNetDetector

    return YuNetDetector(), SFaceRecognizer()


@requires_models
def test_same_person_matches_and_different_people_dont(models):
    det, rec = models
    collins = analyze_frame(webcam_frame("collins.jpg"), det, rec, CFG)
    collins_again = analyze_frame(webcam_frame("collins.jpg", scale=0.9, roll=6, shift=25), det, rec, CFG)
    hopper = analyze_frame(webcam_frame("hopper.jpg"), det, rec, CFG)
    assert collins.ok and collins_again.ok and hopper.ok
    same = decide_during(collins_again.embedding, collins.embedding, "start", None, CFG.match_threshold)
    other = decide_during(hopper.embedding, collins.embedding, "start", None, CFG.match_threshold)
    assert same.result == "match" and same.similarity_start > 0.8
    assert other.result == "mismatch" and other.similarity_start < 0.3


@requires_models
def test_unclear_frames_are_never_compared(models):
    det, rec = models
    blank = analyze_frame(np.full((480, 640, 3), 90, np.uint8), det, rec, CFG)
    assert (blank.ok, blank.reason) == (False, "NO_FACE_DETECTED")
    two = analyze_frame(side_by_side("collins.jpg", "hopper.jpg"), det, rec, CFG)
    assert (two.ok, two.reason) == (False, "MULTIPLE_FACES_DETECTED")
    tiny = analyze_frame(webcam_frame("collins.jpg", scale=0.25), det, rec, CFG)
    assert not tiny.ok and tiny.reason in ("FACE_TOO_SMALL", "NO_FACE_DETECTED")


@requires_models
def test_a_still_photo_at_the_start_is_unclear_and_never_compared(models):
    det, rec = models
    frames = [webcam_frame("collins.jpg", roll=r) for r in (0, 4, -4, 0)]
    out = analyze_start(frames, "turn_left", det, rec, reference=None, cfg=CFG)
    assert out.result == "unclear"
    assert out.embedding is None and out.similarity_reference is None


@requires_models
def test_id_card_face_is_compared_with_the_reference_only(models):
    det, rec = models
    hopper = analyze_frame(webcam_frame("hopper.jpg"), det, rec, CFG).embedding
    collins = analyze_frame(webcam_frame("collins.jpg"), det, rec, CFG).embedding
    photo = holding_card("collins.jpg", "hopper.jpg")  # Collins holds a card with Hopper's photo
    same = analyze_id_card(photo, hopper, det, rec)
    other = analyze_id_card(photo, collins, det, rec)
    assert same["faces"] == 2 and same["has_reference"] is True
    assert "card_vs_holder" not in same and "holder_vs_check" not in same
    assert same["card_vs_reference"] > other["card_vs_reference"]


@requires_models
def test_id_card_without_a_reference_records_no_score(models):
    det, rec = models
    info = analyze_id_card(holding_card("collins.jpg", "hopper.jpg"), None, det, rec)
    assert info["faces"] == 2 and info["has_reference"] is False
    assert "card_vs_reference" not in info


def test_a_start_check_redone_on_resume_must_match_the_first_start_photo():
    assert resumed_start("no_reference", None, 0.81, 0.4) == "match"
    assert resumed_start("no_reference", None, 0.10, 0.4) == "mismatch"
    assert resumed_start("match", 0.7, 0.10, 0.4) == "mismatch"
    assert resumed_start("mismatch", 0.1, 0.90, 0.4) == "mismatch"  # still disagrees with the reference
    assert resumed_start("unclear", None, None, 0.4) == "unclear"
    assert resumed_start("match", 0.7, None, 0.4) == "match"  # no earlier start photo
