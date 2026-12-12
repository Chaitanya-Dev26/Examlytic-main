import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BURST,
  START_TRIES,
  afterStart,
  canRetryAfter,
  consentFor,
  createFaceClient,
  identityErrorMessage,
  isUnavailable,
  nextCheckDelayMs,
  shouldStopDuring,
} from '../src/services/proctoring/identity.js';
import { CONSENT_ITEMS, CONSENT_VERSION } from '../src/services/proctoring/telemetry.js';

describe('identity checks: consent', () => {
  it('adds one identity line and its own version only for exams with the check', () => {
    assert.deepEqual(consentFor(false), { items: CONSENT_ITEMS, version: CONSENT_VERSION });
    const id = consentFor(true);
    assert.equal(id.items.length, CONSENT_ITEMS.length + 1);
    assert.match(id.items[1], /ID card/);
    assert.match(id.items[1], /90 days/);
    assert.match(id.items[1], /never stops your exam/);
    assert.equal(id.version, `${CONSENT_VERSION}+id2`);
    assert.ok(id.version.length <= 40, 'record_exam_consent_v1 keeps 40 characters');
  });
});

describe('identity checks: the start step never locks anyone out', () => {
  it('done ends the step', () => {
    assert.deepEqual(afterStart({ status: 'done', message: 'Done.' }, 0), { done: true, canRetry: false, canContinue: true, message: 'Done.' });
  });

  it('a failed try can be retried, and after the last one the student continues', () => {
    const first = afterStart({ status: 'retry', message: "We didn't see your head turn." }, 1);
    assert.equal(first.canRetry, true);
    assert.equal(first.canContinue, false);
    assert.match(first.message, /2 tries left/);
    const last = afterStart({ status: 'retry', message: 'x' }, START_TRIES);
    assert.equal(last.canRetry, false);
    assert.equal(last.canContinue, true);
    assert.match(last.message, /You can start the exam now/);
  });

  it('when the service is down or not set up, the student is told they can start', () => {
    for (const err of [{ code: 'UNAVAILABLE' }, { code: 'NOT_CONFIGURED' }, { code: 'BUSY' }, { code: 'HTTP_502' }, { code: 'X', status: 503 }, { code: 'TIMEOUT' }]) {
      assert.equal(isUnavailable(err), true, err.code);
      assert.match(identityErrorMessage(err), /You can start the exam/);
    }
    assert.equal(isUnavailable({ code: 'CHALLENGE_EXPIRED', status: 409 }), false);
  });

  it('an expired or reused challenge is retried without counting as a try', () => {
    assert.equal(canRetryAfter({ code: 'CHALLENGE_EXPIRED' }), true);
    assert.equal(canRetryAfter({ code: 'CHALLENGE_USED' }), true);
    assert.equal(canRetryAfter({ code: 'TOO_MANY_TRIES' }), false);
  });

  it('sends ~3 s of frames, within what the service accepts (3-8)', () => {
    assert.ok(BURST.frames >= 3 && BURST.frames <= 8);
    assert.ok(BURST.frames * BURST.everyMs >= 2500);
  });
});

describe('identity checks: during the exam', () => {
  it('follows the server, within 2-10 minutes', () => {
    assert.equal(nextCheckDelayMs(300), 300_000);
    assert.equal(nextCheckDelayMs(5), 120_000);
    assert.equal(nextCheckDelayMs(99_999), 600_000);
    assert.equal(nextCheckDelayMs(undefined), 300_000);
  });

  it('stops for good only when the attempt or the setting is over', () => {
    for (const code of ['ATTEMPT_CLOSED', 'IDENTITY_CHECK_OFF', 'NOT_YOUR_ATTEMPT', 'UNAUTHORIZED', 'NOT_CONFIGURED']) {
      assert.equal(shouldStopDuring({ code }), true, code);
    }
    for (const code of ['UNAVAILABLE', 'TOO_SOON', 'BUSY', 'HTTP_500']) assert.equal(shouldStopDuring({ code }), false, code);
  });
});

describe('identity checks: the face service client', () => {
  const fakeFetch = (status, body, seen = []) => async (url, init) => {
    seen.push({ url, init });
    return { ok: status < 400, status, json: async () => body };
  };

  it('is off without an address, and says so', async () => {
    const client = createFaceClient({ baseUrl: '', getToken: async () => 't' });
    assert.equal(client.configured, false);
    await assert.rejects(client.challenge('e'), { code: 'NOT_CONFIGURED' });
  });

  it('sends the token and the body, and returns the JSON', async () => {
    const seen = [];
    const client = createFaceClient({ baseUrl: 'https://face.example.edu/', getToken: async () => 'jwt-1', fetchImpl: fakeFetch(200, { recorded: true, next_in_seconds: 300 }, seen) });
    const res = await client.during({ examId: 'e1', attemptId: 'a1', frame: 'b64' });
    assert.deepEqual(res, { recorded: true, next_in_seconds: 300 });
    assert.equal(seen[0].url, 'https://face.example.edu/v1/identity/during');
    assert.equal(seen[0].init.headers.Authorization, 'Bearer jwt-1');
    assert.deepEqual(JSON.parse(seen[0].init.body), { exam_id: 'e1', attempt_id: 'a1', frame: 'b64' });
  });

  it('turns the service errors into codes', async () => {
    const client = createFaceClient({ baseUrl: 'https://f', getToken: async () => 'x', fetchImpl: fakeFetch(409, { detail: { code: 'ATTEMPT_CLOSED', message: 'This exam attempt has ended.' } }) });
    await assert.rejects(client.during({ examId: 'e', attemptId: 'a', frame: 'f' }), { code: 'ATTEMPT_CLOSED', status: 409 });
    const down = createFaceClient({ baseUrl: 'https://f', getToken: async () => 'x', fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
    await assert.rejects(down.challenge('e'), { code: 'UNAVAILABLE' });
    const odd = createFaceClient({ baseUrl: 'https://f', getToken: async () => 'x', fetchImpl: fakeFetch(502, null) });
    await assert.rejects(odd.challenge('e'), { code: 'HTTP_502' });
  });
});

it('the ID card goes to /v1/identity/id-card with its face check id', async () => {
  const calls = [];
  const client = createFaceClient({
    baseUrl: 'https://face.example',
    getToken: async () => 'tok',
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return { ok: true, json: async () => ({ saved: true, message: 'Your ID card photo is saved.' }) };
    },
  });
  const res = await client.idCard({ examId: 'e1', checkId: 'c1', idCard: 'b64' });
  assert.equal(res.saved, true);
  assert.equal(calls[0].url, 'https://face.example/v1/identity/id-card');
  assert.deepEqual(calls[0].body, { exam_id: 'e1', check_id: 'c1', id_card: 'b64' });
});
