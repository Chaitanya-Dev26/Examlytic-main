/**
 * Phase 8a identity checks (docs/proctoring/ANTI-CHEATING-PLAN.md): the part the
 * student pages share. The face service (face-service/) decides and records;
 * this module talks to it and words what the student sees.
 *
 * Rules: never a lockout. A check that can't run (no service, no camera,
 * network) lets the student continue, and the review shows it didn't run.
 *
 * Pure (no React, Vite or Supabase), so tests/identity-checks.test.js runs it in Node.
 */
import { CONSENT_ITEMS, CONSENT_VERSION } from './telemetry.js';

export const IDENTITY_CONSENT_ITEM =
  'Your identity is checked: before you start, a short face check (a head turn) and a photo of your college ID card, ' +
  'both compared with the photo your college has on file; during the exam, a face check every few minutes. ' +
  'The photos are kept for 90 days and only your teachers see them. A check that fails never stops your exam.';

/** The consent list and the version saved with it (identity exams add one line). */
export function consentFor(identity) {
  if (!identity) return { items: CONSENT_ITEMS, version: CONSENT_VERSION };
  return {
    items: [CONSENT_ITEMS[0], IDENTITY_CONSENT_ITEM, ...CONSENT_ITEMS.slice(1)],
    version: `${CONSENT_VERSION}+id2`, // id2: face check first, ID card compared with the reference (11 Dec 2026)
  };
}

/** Failed head-turn tries before the student may continue without one. */
export const START_TRIES = 3;
/** Frames sent for the head turn: ~3 s, enough for a slow turn and back. */
export const BURST = { frames: 7, everyMs: 450 };
export const FIRST_CHECK_MS = 45_000;
export const RETRY_CHECK_MS = 90_000;
export const NO_FRAME_RETRY_MS = 30_000;

/** Delay before the next check during the exam: the server's choice, kept within 2-10 min. */
export function nextCheckDelayMs(serverSeconds) {
  const s = Number(serverSeconds);
  if (!Number.isFinite(s) || s <= 0) return 300_000;
  return Math.min(600, Math.max(120, s)) * 1000;
}

const UNAVAILABLE_CODES = new Set(['NOT_CONFIGURED', 'UNAVAILABLE', 'BUSY', 'TIMEOUT']);

/** The check can't run right now: let the student continue. */
export function isUnavailable(err) {
  const code = err?.code || '';
  return UNAVAILABLE_CODES.has(code) || /^HTTP_5\d\d$/.test(code) || (err?.status >= 500);
}

/** Stop the checks during the exam for good (the attempt ended, the setting is off, signed out). */
export function shouldStopDuring(err) {
  return ['IDENTITY_CHECK_OFF', 'ATTEMPT_CLOSED', 'NOT_YOUR_ATTEMPT', 'UNAUTHORIZED', 'NOT_CONFIGURED', 'USER_ONLY']
    .includes(err?.code);
}

const MESSAGES = {
  CAMERA_BLOCKED: 'Allow the camera for this site in your browser, then try again.',
  NO_CAMERA: 'No camera was found. Connect one, then try again.',
  TOO_MANY_TRIES: 'Too many tries in a short time. You can start the exam now; your teacher will see the check didn\'t finish.',
  CHALLENGE_EXPIRED: 'That took too long. Press Start again.',
  CHALLENGE_USED: 'Press Start again.',
  CHALLENGE_INVALID: 'Press Start again.',
  REQUEST_TOO_LARGE: 'The pictures were too large to send. Try again.',
  IMAGE_TOO_LARGE: 'The pictures were too large to send. Try again.',
  INVALID_IMAGE: 'The camera picture couldn\'t be read. Try again.',
  UNAUTHORIZED: 'Your session has expired. Sign in again, then reopen the exam.',
  CHECK_EXPIRED: 'That took too long. Do the face check again.',
  CHECK_NOT_FOUND: 'Do the face check first, then the ID card.',
};

/** What the student reads for an error from the camera or the face service. */
export function identityErrorMessage(err) {
  if (isUnavailable(err)) {
    return 'The identity check isn\'t available right now. You can start the exam; your teacher will see that the check didn\'t run.';
  }
  return MESSAGES[err?.code] || err?.message || 'Something went wrong. Try again.';
}

/** Errors after which a new head turn is worth trying (and that don't count as a failed try). */
export function canRetryAfter(err) {
  return ['CHALLENGE_EXPIRED', 'CHALLENGE_USED', 'CHALLENGE_INVALID', 'REQUEST_TOO_LARGE', 'IMAGE_TOO_LARGE', 'INVALID_IMAGE', 'CAMERA_BLOCKED', 'NO_CAMERA']
    .includes(err?.code);
}

/**
 * After a start check: { done, canRetry, canContinue, message }.
 * tries: failed tries so far, including this one.
 */
export function afterStart(response, tries) {
  if (response?.status === 'done') {
    return { done: true, canRetry: false, canContinue: true, message: response.message || 'Done.' };
  }
  const left = START_TRIES - tries;
  return {
    done: false,
    canRetry: left > 0,
    canContinue: left <= 0,
    message: left > 0
      ? `${response?.message || 'We couldn\'t check your face.'} ${left === 1 ? '1 try left.' : `${left} tries left.`}`
      : `${response?.message || 'We couldn\'t check your face.'} You can start the exam now; your teacher will see the check didn't finish.`,
  };
}

export class FaceServiceError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'FaceServiceError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Client for the face service. getToken: async () => the Supabase access token.
 * Every method rejects with a FaceServiceError ({ code, message, status }).
 */
export function createFaceClient({ baseUrl, getToken, fetchImpl, timeoutMs = 25_000 }) {
  const root = String(baseUrl || '').trim().replace(/\/+$/, '');
  const doFetch = fetchImpl || ((...args) => globalThis.fetch(...args));

  async function call(method, path, body) {
    if (!root) throw new FaceServiceError('NOT_CONFIGURED', 'The face service is not set up on this site.');
    let token = '';
    try {
      token = (await getToken()) || '';
    } catch {
      token = '';
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await doFetch(`${root}${path}`, {
        method,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl?.signal,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const detail = json?.detail;
        const code = (detail && typeof detail === 'object' && detail.code) || `HTTP_${res.status}`;
        const message = (detail && typeof detail === 'object' && detail.message) || `The face service answered ${res.status}.`;
        throw new FaceServiceError(code, message, res.status);
      }
      return json;
    } catch (err) {
      if (err instanceof FaceServiceError) throw err;
      if (err?.name === 'AbortError') throw new FaceServiceError('TIMEOUT', 'The face service took too long to answer.');
      throw new FaceServiceError('UNAVAILABLE', 'The face service can\'t be reached.');
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    configured: Boolean(root),
    challenge: (examId) => call('POST', '/v1/identity/challenge', { exam_id: examId }),
    start: ({ examId, token, frames, idCard }) =>
      call('POST', '/v1/identity/start', { exam_id: examId, token, frames, id_card: idCard || null }),
    idCard: ({ examId, checkId, idCard }) =>
      call('POST', '/v1/identity/id-card', { exam_id: examId, check_id: checkId, id_card: idCard }),
    during: ({ examId, attemptId, frame }) =>
      call('POST', '/v1/identity/during', { exam_id: examId, attempt_id: attemptId, frame }),
    // A student's own first photo, asked once (src/student/pages/FirstPhoto.jsx).
    enrollment: () => call('GET', '/v1/identity/enrollment'),
    enrollChallenge: () => call('POST', '/v1/identity/enroll/challenge'),
    enroll: ({ token, photo, frames, idCard }) =>
      call('POST', '/v1/identity/enroll', { token, photo, frames, id_card: idCard || null }),
    addReference: (userId, image) => call('POST', '/v1/admin/references', { user_id: userId, image }),
    referenceFromCheck: (checkId) => call('POST', '/v1/admin/references/from-check', { check_id: checkId }),
    deleteFaceData: (userId) => call('DELETE', `/v1/admin/students/${encodeURIComponent(userId)}/face-data`),
  };
}
