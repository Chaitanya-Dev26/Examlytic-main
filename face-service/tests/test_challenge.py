"""Server-chosen head-turn challenges: signed, per student and exam, short-lived, single use."""

import json

import pytest

import conftest  # noqa: F401 - puts the service on sys.path
from app import challenge as ch
from app.ratelimit import MinInterval, RateLimiter

SECRET = "test-challenge-secret-0123456789"
U, E = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"


def test_round_trip_returns_the_direction_the_server_chose():
    issued = ch.issue(SECRET, U, E, ttl_seconds=90, now=1000)
    assert issued["challenge"] in ("turn_left", "turn_right")
    assert "turn your head" in issued["prompt"]
    assert ch.verify(SECRET, issued["token"], U, E, now=1050) == issued["challenge"]


@pytest.mark.parametrize(
    "user, exam, secret, now, code",
    [
        ("33333333-3333-3333-3333-333333333333", E, SECRET, 1050, "CHALLENGE_INVALID"),  # another student
        (U, "44444444-4444-4444-4444-444444444444", SECRET, 1050, "CHALLENGE_INVALID"),  # another exam
        (U, E, "another-secret-0123456789abcdef", 1050, "CHALLENGE_INVALID"),  # not signed by us
        (U, E, SECRET, 1091, "CHALLENGE_EXPIRED"),
    ],
)
def test_refused_tokens(user, exam, secret, now, code):
    token = ch.issue(SECRET, U, E, ttl_seconds=90, now=1000)["token"]
    with pytest.raises(ch.ChallengeError) as err:
        ch.verify(secret, token, user, exam, now=now)
    assert err.value.code == code


def test_an_edited_token_is_refused():
    issued = ch.issue(SECRET, U, E, now=1000)
    payload, sig = issued["token"].split(".")
    body = json.loads(ch._unb64(payload))
    body["c"] = "turn_right" if body["c"] == "turn_left" else "turn_left"
    forged = ch._b64(json.dumps(body, separators=(",", ":")).encode("utf-8"))
    for bad in (f"{forged}.{sig}", f"{payload}.{sig[:-2]}xx", "garbage", ""):
        with pytest.raises(ch.ChallengeError):
            ch.verify(SECRET, bad, U, E, now=1001)


def test_a_missing_secret_is_a_setup_error():
    with pytest.raises(ch.ChallengeError) as err:
        ch.issue("short", U, E)
    assert err.value.code == "NOT_CONFIGURED"


def test_each_token_works_once():
    once = ch.SingleUse(ttl_seconds=180)
    assert once.claim("token-a", now=0)
    assert not once.claim("token-a", now=10)
    assert once.claim("token-b", now=10)
    assert once.claim("token-a", now=181)  # long expired by then anyway


def test_rate_limit_and_min_interval():
    lim = RateLimiter(limit=3, window_seconds=600)
    assert [lim.allow("s", now=t) for t in (0, 1, 2, 3)] == [True, True, True, False]
    assert lim.allow("s", now=601)
    assert lim.allow("other", now=3)
    gap = MinInterval(15)
    assert gap.wait_left("s", now=0) == 0
    assert gap.wait_left("s", now=10) == 5.0
    assert gap.wait_left("s", now=15) == 0
