"""Regression for the crash found on 5 Dec 2026: several requests at once shared one
OpenCV detector and killed the process. Each request now borrows its own model copy."""

from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pytest

from conftest import requires_models, to_b64, webcam_frame
from test_api import STUDENT, auth, env  # noqa: F401 - the env fixture


@requires_models
def test_many_threads_share_the_pool_safely():
    from app.identity import analyze_frame
    from engine import ModelPool
    from test_identity import CFG

    pool = ModelPool(size=2)
    frames = [webcam_frame("collins.jpg", scale=s) for s in (0.8, 1.0, 1.2)] + [webcam_frame("hopper.jpg", roll=r) for r in (-8, 0, 8)]

    def work(i):
        img = frames[i % len(frames)]
        with pool.borrow() as (det, rec):
            out = analyze_frame(img, det, rec, CFG)
        return i % len(frames), out.embedding

    with ThreadPoolExecutor(max_workers=8) as ex:
        results = list(ex.map(work, range(48)))
    assert len(results) == 48
    # the same frame gives the same template whichever copy of the models ran it
    by_frame = {}
    for idx, emb in results:
        assert emb is not None
        by_frame.setdefault(idx, []).append(emb)
    for embs in by_frame.values():
        for e in embs[1:]:
            assert float(np.dot(embs[0], e)) == pytest.approx(1.0, abs=1e-4)


@requires_models
def test_eight_requests_at_once_do_not_crash_the_service(env):  # noqa: F811
    client, _store = env
    image = to_b64(webcam_frame("collins.jpg"))

    def call(_):
        r = client.post("/v1/admin/references", json={"user_id": STUDENT, "image": image}, headers=auth("admin"))
        return r.status_code

    with ThreadPoolExecutor(max_workers=8) as ex:
        codes = list(ex.map(call, range(24)))
    assert codes == [200] * 24
