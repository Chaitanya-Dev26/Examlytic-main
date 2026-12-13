"""The HTTP API with an in-memory stand-in for Supabase: who may call what, the start and
during checks end to end, flags only on two mismatches in a row, request limits."""

import copy
import uuid
from datetime import datetime, timedelta, timezone

import numpy as np
import pytest
from fastapi.testclient import TestClient

from conftest import holding_card, requires_models, side_by_side, to_b64, webcam_frame
from app import main as main_module
from app.config import Settings, get_settings
from app.crypto import decrypt_embedding, encrypt_embedding
from app.identity import StartOutcome
from app.supabase_store import get_biometric_store

STUDENT, OTHER, ADMIN = (str(uuid.UUID(int=i)) for i in (1, 2, 3))
EXAM, PLAIN_EXAM = str(uuid.UUID(int=10)), str(uuid.UUID(int=11))
SECRET = "e" * 32
CFG = Settings(
    face_embedding_secret=SECRET,
    face_challenge_secret="c" * 32,
    during_min_interval_seconds=0,
    identity_calls_per_10_min=1000,
    max_body_bytes=4_000_000,
)


class FakeStore:
    configured = True

    def __init__(self):
        self.tokens = {"student": {"id": STUDENT, "role": "student"}, "other": {"id": OTHER, "role": "student"},
                       "admin": {"id": ADMIN, "role": "admin"}}
        self.exams = {EXAM: {"id": EXAM, "status": "published", "config": {"identity_check": True}},
                      PLAIN_EXAM: {"id": PLAIN_EXAM, "status": "published", "config": {}}}
        self.attempts = {}
        self.references = {}
        self.checks = []
        self.flags = []
        self.files = {}
        self.bucket = self

    # storage bucket stand-in
    def download(self, path):
        return self.files[path]

    def verify_supabase_jwt(self, token):
        return self.tokens.get(token)

    def get_exam(self, exam_id):
        return self.exams.get(exam_id)

    def get_attempt(self, attempt_id):
        return self.attempts.get(attempt_id)

    def open_attempt_for(self, exam_id, user_id):
        for a in self.attempts.values():
            if a["exam_id"] == exam_id and a["student_id"] == user_id and a["status"] in ("in_progress", "interrupted"):
                return a
        return None

    def start_attempt(self, user=STUDENT, status="in_progress"):
        aid = str(uuid.uuid4())
        started = (datetime.now(timezone.utc) - timedelta(minutes=3)).isoformat()
        self.attempts[aid] = {"id": aid, "exam_id": EXAM, "student_id": user, "status": status, "started_at": started}
        return aid

    def get_reference_embedding(self, user_id, rebuild=None):
        return self.references.get(user_id)

    def save_reference(self, user_id, embedding, jpeg, enrolled_by):
        self.references[user_id] = embedding
        self.files[f"{user_id}/reference.jpg"] = jpeg
        return f"{user_id}/reference.jpg"

    def has_reference(self, user_id):
        return user_id in self.references

    def save_self_reference(self, user_id, embedding, jpeg):
        if user_id in self.references:
            return False
        self.references[user_id] = embedding
        self.enrolled_by = getattr(self, "enrolled_by", {})
        self.enrolled_by[user_id] = user_id
        self.files[f"{user_id}/reference.jpg"] = jpeg
        return True

    def has_reference_id_card(self, user_id):
        return f"{user_id}/reference-id.jpg" in self.files

    def save_reference_id_card(self, user_id, jpeg):
        self.files[f"{user_id}/reference-id.jpg"] = jpeg
        return f"{user_id}/reference-id.jpg"

    def user_exists(self, user_id):
        return user_id in (STUDENT, OTHER)

    def upload_check_photo(self, exam_id, user_id, name, jpeg):
        path = f"checks/{exam_id}/{user_id}/{name}.jpg"
        self.files[path] = jpeg
        return path

    def insert_check(self, row, embedding=None):
        stored = dict(row, encrypted_embedding=encrypt_embedding(embedding, SECRET) if embedding is not None else None)
        self.checks.append(stored)
        return stored

    def get_check(self, check_id):
        return next((c for c in self.checks if c["id"] == check_id), None)

    def update_check(self, check_id, changes):
        self.get_check(check_id).update(changes)

    def link_start_checks(self, exam_id, user_id, attempt_id, since_hours=6):
        for c in self.checks:
            if c["exam_id"] == exam_id and c["user_id"] == user_id and c["exam_attempt_id"] is None:
                c["exam_attempt_id"] = attempt_id

    def attempt_checks(self, attempt_id, limit=60):
        return [copy.deepcopy(c) for c in self.checks if c["exam_attempt_id"] == attempt_id]

    def decrypt(self, token):
        return decrypt_embedding(token, SECRET) if token else None

    def add_flag(self, exam_id, user_id, attempt_id, metadata):
        self.flags.append({"exam_id": exam_id, "user_id": user_id, "attempt_id": attempt_id, **metadata})

    def delete_face_data(self, user_id):
        self.references.pop(user_id, None)
        photos = [p for p in self.files if p.startswith(f"{user_id}/") or f"/{user_id}/" in p]
        for p in photos:
            del self.files[p]
        for c in self.checks:
            if c["user_id"] == user_id:
                c.update(photo_path=None, id_card_path=None, encrypted_embedding=None)
        return {"photos_removed": len(photos), "checks_cleared": sum(c["user_id"] == user_id for c in self.checks)}


class FakePool:
    """Real models when present; the API tests that don't compare faces don't need them."""

    def __init__(self):
        self._real = None

    def borrow(self, timeout=30.0):
        if self._real is None:
            from engine import ModelPool

            self._real = ModelPool(size=2)
        return self._real.borrow(timeout)


POOL = FakePool()


@pytest.fixture
def env():
    store = FakeStore()
    app = main_module.create_app(CFG)
    app.dependency_overrides[get_settings] = lambda: CFG
    app.dependency_overrides[get_biometric_store] = lambda: store
    app.dependency_overrides[main_module.get_pool] = lambda: POOL
    return TestClient(app), store


def auth(who):
    return {"Authorization": f"Bearer {who}"}


def challenge(client, who="student", exam=EXAM):
    r = client.post("/v1/identity/challenge", json={"exam_id": exam}, headers=auth(who))
    assert r.status_code == 200, r.text
    return r.json()


def test_health_does_not_need_a_token(env):
    client, _ = env
    r = client.get("/health")
    assert r.status_code == 200
    assert set(r.json()["configured"]) == {"supabase", "embedding_secret", "challenge_secret"}


def test_who_may_call_what(env):
    client, _ = env
    assert client.post("/v1/identity/challenge", json={"exam_id": EXAM}).status_code == 401
    assert client.post("/v1/identity/challenge", json={"exam_id": EXAM}, headers=auth("forged")).status_code == 401
    r = client.post("/v1/admin/references", json={"user_id": STUDENT, "image": "x" * 40}, headers=auth("student"))
    assert r.status_code == 403 and r.json()["detail"]["code"] == "ADMIN_ONLY"
    assert client.delete(f"/v1/admin/students/{STUDENT}/face-data", headers=auth("student")).status_code == 403
    assert client.post("/v1/verify", json={}, headers=auth("student")).status_code == 404  # login gate removed


def test_exams_without_the_setting_refuse_checks(env):
    client, _ = env
    r = client.post("/v1/identity/challenge", json={"exam_id": PLAIN_EXAM}, headers=auth("student"))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "IDENTITY_CHECK_OFF"


def test_too_few_frames_and_oversized_bodies_are_refused(env):
    client, _ = env
    tok = challenge(client)["token"]
    r = client.post("/v1/identity/start", json={"exam_id": EXAM, "token": tok, "frames": ["a" * 20] * 2}, headers=auth("student"))
    assert r.status_code == 422
    r = client.post("/v1/identity/start", content=b"{" + b" " * 4_100_000 + b"}",
                    headers={**auth("student"), "Content-Type": "application/json"})
    assert r.status_code == 413 and r.json()["detail"]["code"] == "REQUEST_TOO_LARGE"


def test_a_challenge_is_for_one_student_and_one_try(env, monkeypatch):
    client, _ = env
    monkeypatch.setattr(main_module, "analyze_start", lambda *a, **k: StartOutcome("unclear", "NO_FACE_DETECTED"))
    tok = challenge(client)["token"]
    frames = [to_b64(np.full((120, 160, 3), 90, np.uint8))] * 3
    body = {"exam_id": EXAM, "token": tok, "frames": frames}
    r = client.post("/v1/identity/start", json=body, headers=auth("other"))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "CHALLENGE_INVALID"
    assert client.post("/v1/identity/start", json=body, headers=auth("student")).status_code == 200
    r = client.post("/v1/identity/start", json=body, headers=auth("student"))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "CHALLENGE_USED"


@requires_models
def test_a_still_photo_at_the_start_means_try_again(env):
    client, store = env
    tok = challenge(client)["token"]
    frames = [to_b64(webcam_frame("collins.jpg", roll=r)) for r in (0, 3, -3, 0)]
    r = client.post("/v1/identity/start", json={"exam_id": EXAM, "token": tok, "frames": frames,
                                                "id_card": to_b64(side_by_side("collins.jpg", "hopper.jpg"))},
                    headers=auth("student"))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "retry" and body["reason"] in ("CHALLENGE_NOT_COMPLETED", "STATIC_IMAGE_SPOOF")
    assert body["id_card_saved"] is True
    row = store.checks[-1]
    assert (row["kind"], row["result"], row["exam_attempt_id"]) == ("start", "unclear", None)
    assert row["encrypted_embedding"] is None and row["photo_path"] and row["id_card_path"]
    assert row["details"]["id_card"]["faces"] == 2
    assert store.flags == []


def fake_start(result, similarity, embedding):
    return lambda *a, **k: StartOutcome(result, "LIVENESS_PASSED", embedding, 0, similarity, {"challenge": "turn_left"})


@requires_models
def test_start_mismatch_is_flagged_once_when_the_attempt_exists(env, monkeypatch):
    client, store = env
    from engine import SFaceRecognizer, YuNetDetector
    from app.identity import analyze_frame

    det, rec = YuNetDetector(), SFaceRecognizer()
    collins = analyze_frame(webcam_frame("collins.jpg"), det, rec, CFG).embedding
    monkeypatch.setattr(main_module, "analyze_start", fake_start("mismatch", 0.12, collins))
    tok = challenge(client)["token"]
    frames = [to_b64(webcam_frame("collins.jpg"))] * 3
    r = client.post("/v1/identity/start", json={"exam_id": EXAM, "token": tok, "frames": frames}, headers=auth("student"))
    assert r.json()["status"] == "done"  # the student isn't told it didn't match
    assert store.flags == []  # no attempt yet
    attempt = store.start_attempt()
    r = client.post("/v1/identity/during", json={"exam_id": EXAM, "attempt_id": attempt, "frame": frames[0]}, headers=auth("student"))
    assert r.status_code == 200, r.text
    assert [f["kind"] for f in store.flags] == ["start"]
    assert store.checks[0]["exam_attempt_id"] == attempt  # linked on the first check of the attempt
    # the frame matches the start photo
    assert store.checks[-1]["result"] == "match" and store.checks[-1]["photo_path"] is None
    client.post("/v1/identity/during", json={"exam_id": EXAM, "attempt_id": attempt, "frame": frames[0]}, headers=auth("student"))
    assert len(store.flags) == 1


@requires_models
def test_during_flags_on_the_second_mismatch_in_a_row_only(env, monkeypatch):
    client, store = env
    from engine import SFaceRecognizer, YuNetDetector
    from app.identity import analyze_frame

    det, rec = YuNetDetector(), SFaceRecognizer()
    collins = analyze_frame(webcam_frame("collins.jpg"), det, rec, CFG).embedding
    monkeypatch.setattr(main_module, "analyze_start", fake_start("no_reference", None, collins))
    tok = challenge(client)["token"]
    me = to_b64(webcam_frame("collins.jpg", scale=0.95, shift=10))
    someone_else = to_b64(webcam_frame("hopper.jpg"))
    nobody = to_b64(np.full((480, 640, 3), 90, np.uint8))
    client.post("/v1/identity/start", json={"exam_id": EXAM, "token": tok, "frames": [me] * 3}, headers=auth("student"))
    attempt = store.start_attempt()

    def during(frame):
        r = client.post("/v1/identity/during", json={"exam_id": EXAM, "attempt_id": attempt, "frame": frame}, headers=auth("student"))
        assert r.status_code == 200, r.text
        assert 240 <= r.json()["next_in_seconds"] <= 360
        return store.checks[-1]

    assert during(me)["result"] == "match"
    first = during(someone_else)
    assert first["result"] == "mismatch" and first["photo_path"] and store.flags == []
    assert during(nobody)["result"] == "unclear"  # doesn't break the run
    second = during(someone_else)
    assert second["details"]["flagged"] is True
    assert [f["kind"] for f in store.flags] == ["during"]
    assert store.flags[0]["compared_with"] == "start" and store.flags[0]["similarity"] < CFG.match_threshold
    during(someone_else)
    assert len(store.flags) == 1  # once per run
    during(me)
    during(someone_else)
    during(someone_else)
    assert len(store.flags) == 2  # a new run after a match
    assert all(c["offset_seconds"] >= 170 for c in store.checks if c["kind"] == "during")


def test_during_checks_only_for_your_own_open_attempt(env):
    client, store = env
    frame = to_b64(np.full((120, 160, 3), 90, np.uint8))
    theirs = store.start_attempt(user=OTHER)
    r = client.post("/v1/identity/during", json={"exam_id": EXAM, "attempt_id": theirs, "frame": frame}, headers=auth("student"))
    assert r.status_code == 403
    done = store.start_attempt(status="completed")
    r = client.post("/v1/identity/during", json={"exam_id": EXAM, "attempt_id": done, "frame": frame}, headers=auth("student"))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "ATTEMPT_CLOSED"


@requires_models
def test_reference_photos_must_show_one_clear_face(env):
    client, store = env
    r = client.post("/v1/admin/references", json={"user_id": STUDENT, "image": to_b64(webcam_frame("collins.jpg"))}, headers=auth("admin"))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "enrolled" and STUDENT in store.references
    for img, code in (
        (side_by_side("collins.jpg", "hopper.jpg"), "MULTIPLE_FACES_DETECTED"),
        (np.full((480, 640, 3), 90, np.uint8), "NO_FACE_DETECTED"),
    ):
        r = client.post("/v1/admin/references", json={"user_id": OTHER, "image": to_b64(img)}, headers=auth("admin"))
        assert r.status_code == 422 and r.json()["detail"]["code"] == code
    r = client.post("/v1/admin/references", json={"user_id": str(uuid.UUID(int=99)), "image": to_b64(webcam_frame("hopper.jpg"))}, headers=auth("admin"))
    assert r.status_code == 404


@requires_models
def test_a_start_photo_can_become_the_reference_and_face_data_can_be_deleted(env, monkeypatch):
    client, store = env
    from engine import SFaceRecognizer, YuNetDetector
    from app.identity import analyze_frame

    det, rec = YuNetDetector(), SFaceRecognizer()
    collins = analyze_frame(webcam_frame("collins.jpg"), det, rec, CFG).embedding
    monkeypatch.setattr(main_module, "analyze_start", fake_start("no_reference", None, collins))
    tok = challenge(client)["token"]
    r = client.post("/v1/identity/start", json={"exam_id": EXAM, "token": tok, "frames": [to_b64(webcam_frame("collins.jpg"))] * 3}, headers=auth("student"))
    check_id = r.json()["check_id"]
    r = client.post("/v1/admin/references/from-check", json={"check_id": check_id}, headers=auth("admin"))
    assert r.status_code == 200, r.text
    assert float(np.dot(store.references[STUDENT], collins)) > 0.9
    r = client.delete(f"/v1/admin/students/{STUDENT}/face-data", headers=auth("admin"))
    assert r.status_code == 200 and r.json()["photos_removed"] >= 2
    assert STUDENT not in store.references
    assert all(c["photo_path"] is None and c["encrypted_embedding"] is None for c in store.checks)


@requires_models
def test_someone_else_redoing_the_start_check_on_resume_is_flagged(env, monkeypatch):
    client, store = env
    from engine import SFaceRecognizer, YuNetDetector
    from app.identity import analyze_frame

    det, rec = YuNetDetector(), SFaceRecognizer()
    collins = analyze_frame(webcam_frame("collins.jpg"), det, rec, CFG).embedding
    hopper = analyze_frame(webcam_frame("hopper.jpg"), det, rec, CFG).embedding
    frames = [to_b64(webcam_frame("collins.jpg"))] * 3
    monkeypatch.setattr(main_module, "analyze_start", fake_start("no_reference", None, collins))
    client.post("/v1/identity/start", json={"exam_id": EXAM, "token": challenge(client)["token"], "frames": frames}, headers=auth("student"))
    attempt = store.start_attempt()
    # the browser crashed; someone else comes back and redoes the start check
    monkeypatch.setattr(main_module, "analyze_start", fake_start("no_reference", None, hopper))
    r = client.post("/v1/identity/start", json={"exam_id": EXAM, "token": challenge(client)["token"], "frames": frames}, headers=auth("student"))
    assert r.json()["status"] == "done"
    redo = store.checks[-1]
    assert redo["exam_attempt_id"] == attempt and redo["result"] == "mismatch" and redo["similarity_start"] < 0.4
    assert [(f["kind"], f["compared_with"]) for f in store.flags] == [("start", "start")]
    # and the later checks still compare with the first start photo
    client.post("/v1/identity/during", json={"exam_id": EXAM, "attempt_id": attempt, "frame": to_b64(webcam_frame("hopper.jpg"))}, headers=auth("student"))
    assert store.checks[-1]["result"] == "mismatch" and store.checks[-1]["details"]["anchor_check_id"] == store.checks[0]["id"]


def start_check(client, monkeypatch, who="student"):
    """A recorded start (face) check, without comparing real faces."""
    monkeypatch.setattr(main_module, "analyze_start", fake_start("no_reference", None, None))
    tok = challenge(client, who)["token"]
    frames = [to_b64(np.full((120, 160, 3), 90, np.uint8))] * 3
    r = client.post("/v1/identity/start", json={"exam_id": EXAM, "token": tok, "frames": frames}, headers=auth(who))
    assert r.status_code == 200, r.text
    return r.json()["check_id"]


def test_the_id_card_belongs_to_your_own_recent_face_check(env, monkeypatch):
    client, store = env
    check_id = start_check(client, monkeypatch)
    card = to_b64(np.full((120, 160, 3), 90, np.uint8))
    missing = client.post("/v1/identity/id-card", json={"exam_id": EXAM, "check_id": str(uuid.uuid4()), "id_card": card}, headers=auth("student"))
    assert missing.status_code == 404 and missing.json()["detail"]["code"] == "CHECK_NOT_FOUND"
    theirs = client.post("/v1/identity/id-card", json={"exam_id": EXAM, "check_id": check_id, "id_card": card}, headers=auth("other"))
    assert theirs.status_code == 404
    wrong_exam = client.post("/v1/identity/id-card", json={"exam_id": PLAIN_EXAM, "check_id": check_id, "id_card": card}, headers=auth("student"))
    assert wrong_exam.status_code == 404
    store.get_check(check_id)["created_at"] = (datetime.now(timezone.utc) - timedelta(minutes=20)).isoformat()
    old = client.post("/v1/identity/id-card", json={"exam_id": EXAM, "check_id": check_id, "id_card": card}, headers=auth("student"))
    assert old.status_code == 409 and old.json()["detail"]["code"] == "CHECK_EXPIRED"
    assert store.get_check(check_id)["id_card_path"] is None


@requires_models
def test_the_id_card_is_compared_with_the_reference_and_saved_once(env, monkeypatch):
    client, store = env
    from engine import SFaceRecognizer, YuNetDetector
    from app.identity import analyze_frame

    det, rec = YuNetDetector(), SFaceRecognizer()
    store.references[STUDENT] = analyze_frame(webcam_frame("hopper.jpg"), det, rec, CFG).embedding
    check_id = start_check(client, monkeypatch)
    body = {"exam_id": EXAM, "check_id": check_id, "id_card": to_b64(holding_card("hopper.jpg", "hopper.jpg"))}
    r = client.post("/v1/identity/id-card", json=body, headers=auth("student"))
    assert r.status_code == 200, r.text
    assert r.json() == {"saved": True, "message": "Your ID card photo is saved."}
    row = store.get_check(check_id)
    assert row["id_card_path"].endswith(f"{check_id}-id.jpg")
    info = row["details"]["id_card"]
    assert info["faces"] == 2 and info["has_reference"] is True
    assert info["card_vs_reference"] >= CFG.match_threshold
    assert row["details"]["challenge"] == "turn_left"  # the face check's details are kept
    assert store.flags == []  # a hint for the reviewer, never a flag
    again = client.post("/v1/identity/id-card", json=body, headers=auth("student"))
    assert again.status_code == 409 and again.json()["detail"]["code"] == "ID_CARD_ALREADY_SAVED"


# ---- a student's own first photo (asked once) ---------------------------------------

def enroll_body(client, who="student", photo="collins.jpg", card=False):
    r = client.post("/v1/identity/enroll/challenge", headers=auth(who))
    assert r.status_code == 200, r.text
    body = {"token": r.json()["token"], "photo": to_b64(webcam_frame(photo)), "frames": [to_b64(webcam_frame(photo))] * 3}
    if card:
        body["id_card"] = to_b64(holding_card("collins.jpg", "collins.jpg"))
    return body


@requires_models
def test_a_student_saves_their_own_photo_once(env, monkeypatch):
    client, store = env
    assert client.get("/v1/identity/enrollment", headers=auth("student")).json() == {"needed": True, "id_card": False}
    monkeypatch.setattr(main_module, "analyze_start", fake_start("match", 0.9, None))
    r = client.post("/v1/identity/enroll", json=enroll_body(client, card=True), headers=auth("student"))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "enrolled" and r.json()["id_card_saved"] is True
    assert STUDENT in store.references and store.enrolled_by[STUDENT] == STUDENT
    assert f"{STUDENT}/reference-id.jpg" in store.files
    assert client.get("/v1/identity/enrollment", headers=auth("student")).json() == {"needed": False, "id_card": True}
    # never a second photo: no new challenge, and an old one is refused too
    r = client.post("/v1/identity/enroll/challenge", headers=auth("student"))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "ALREADY_ENROLLED"
    # until an admin deletes it: then the student is asked again
    client.delete(f"/v1/admin/students/{STUDENT}/face-data", headers=auth("admin"))
    assert f"{STUDENT}/reference-id.jpg" not in store.files
    assert client.get("/v1/identity/enrollment", headers=auth("student")).json() == {"needed": True, "id_card": False}


@requires_models
def test_a_second_photo_with_an_old_challenge_is_refused(env, monkeypatch):
    client, store = env
    monkeypatch.setattr(main_module, "analyze_start", fake_start("match", 0.9, None))
    first, second = enroll_body(client), enroll_body(client)
    assert client.post("/v1/identity/enroll", json=first, headers=auth("student")).json()["status"] == "enrolled"
    # no ID card with this one: the exam's identity check won't ask for the card
    assert client.get("/v1/identity/enrollment", headers=auth("student")).json() == {"needed": False, "id_card": False}
    r = client.post("/v1/identity/enroll", json=second, headers=auth("student"))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "ALREADY_ENROLLED"


@requires_models
def test_the_photo_and_the_head_turn_must_be_the_same_live_person(env, monkeypatch):
    client, store = env
    monkeypatch.setattr(main_module, "analyze_start", fake_start("mismatch", 0.1, None))
    r = client.post("/v1/identity/enroll", json=enroll_body(client), headers=auth("student"))
    assert r.json()["status"] == "retry" and r.json()["reason"] == "NOT_SAME_PERSON"
    monkeypatch.setattr(main_module, "analyze_start", lambda *a, **k: StartOutcome("unclear", "LIVENESS_FAILED", None, None, None, {}))
    r = client.post("/v1/identity/enroll", json=enroll_body(client), headers=auth("student"))
    assert r.json()["status"] == "retry"
    assert STUDENT not in store.references


@requires_models
def test_a_photo_without_one_clear_face_is_retaken(env):
    client, store = env
    body = enroll_body(client)
    body["photo"] = to_b64(side_by_side("collins.jpg", "hopper.jpg"))
    r = client.post("/v1/identity/enroll", json=body, headers=auth("student"))
    assert r.json() ["status"] == "retry" and r.json()["reason"] == "MULTIPLE_FACES_DETECTED"
    assert STUDENT not in store.references


def test_an_exam_challenge_cannot_save_a_photo(env):
    client, store = env
    tok = challenge(client)["token"]
    body = {"token": tok, "photo": to_b64(webcam_frame("collins.jpg")), "frames": [to_b64(webcam_frame("collins.jpg"))] * 3}
    r = client.post("/v1/identity/enroll", json=body, headers=auth("student"))
    assert r.status_code == 409
    assert STUDENT not in store.references
