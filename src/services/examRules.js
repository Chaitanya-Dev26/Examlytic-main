/**
 * The exam page's timing and submit rules, in one place so the tests check
 * the code the exam page really runs (src/Pages/ExamAttempt.jsx imports these).
 *
 * Pure module (no React / Vite / Supabase) so node --test can load it.
 */

/** No heartbeat this close to the deadline: the server closes the attempt on a late heartbeat. */
export const HEARTBEAT_QUIET_MS = 3000;

/** Auto-submit retries after the time ran out: 4, 8, 16, then every 20 seconds. */
export const AUTO_SUBMIT_RETRY_MAX_MS = 20000;

/** Whole seconds left before expiresAt (ms), never below 0. */
export function secondsUntil(expiresAt, now) {
  return Math.max(0, Math.floor((expiresAt - now) / 1000));
}

/** Seconds left of an attempt that started at startMs (from started_at, never the client's state). */
export function remainingSeconds(startMs, durationSeconds, now) {
  const elapsed = Math.max(0, Math.floor((now - startMs) / 1000));
  return Math.max(0, durationSeconds - elapsed);
}

/** Send a heartbeat now? Not while submitting, and not in the last seconds. */
export function shouldSendHeartbeat({ finishing = false, expiresAt = null, now }) {
  if (finishing) return false;
  if (expiresAt && now >= expiresAt - HEARTBEAT_QUIET_MS) return false;
  return true;
}

/** Wait before auto-submit retry number n (0, 1, 2, …). */
export function autoSubmitRetryDelay(n) {
  const tries = Math.max(0, Math.floor(Number(n) || 0));
  return Math.min(AUTO_SUBMIT_RETRY_MAX_MS, 4000 * 2 ** Math.min(tries, 10));
}

/**
 * The submit RPC's answer -> { refused, closedStatus, score }. The server can
 * refuse without an error ({ success: false, error: 'EXAM_EXPIRED' |
 * 'ATTEMPT_CLOSED' }): then the answers were not taken, keep the local copy.
 * score null = not graded yet, never a fake 0.
 */
export function readSubmitResult(result) {
  const refused = Boolean(result) && result.success === false;
  return {
    refused,
    closedStatus: refused ? (result.status === 'terminated' ? 'terminated' : 'expired') : null,
    score: refused ? null : (result?.score ?? null),
  };
}

/**
 * An unsubmitted attempt found when the exam page opens ->
 * { action: 'resume', remaining } | { action: 'done', attemptStatus } | { action: 'fresh', remaining }.
 * One attempt per exam: only admins, testers and allowed retakes (mayStartAgain) get a fresh one.
 */
export function attemptOnOpen({ status, startMs, durationSeconds, now, mayStartAgain = false }) {
  const remaining = remainingSeconds(startMs, durationSeconds, now);
  if (remaining > 0 && ['in_progress', 'interrupted'].includes(status)) return { action: 'resume', remaining };
  if (!mayStartAgain) return { action: 'done', attemptStatus: status === 'terminated' ? 'terminated' : 'expired' };
  return { action: 'fresh', remaining: durationSeconds };
}
