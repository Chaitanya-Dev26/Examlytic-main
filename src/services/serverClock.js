/**
 * The server's clock, as seen from this browser.
 *
 * The exam deadline is enforced by the database's clock, but the timer runs
 * in the browser. A laptop clock that is a few minutes off would end the exam
 * early, or keep the student typing after the server has closed it. Every
 * heartbeat (record_student_heartbeat_v2: last_heartbeat_at) and answer save
 * (save_student_answers_v1: saved_at) returns the server's time; each one
 * corrects the offset here, and the timer uses serverNow().
 *
 * Pure module (no React / Vite / Supabase) so node --test can load it.
 */

const MAX_ROUND_TRIP_MS = 5000; // slower replies say too little about the time
const IGNORE_CHANGE_MS = 1000; // keep the timer steady: ignore tiny corrections

let offsetMs = 0;
let synced = false;

/**
 * Note a time the server reported. sentAt / receivedAt: Date.now() before the
 * request and after the reply (the server's time is taken as the midpoint).
 * Returns true when it was used.
 */
export function noteServerTime(serverTime, sentAt, receivedAt) {
  const server = typeof serverTime === 'number' ? serverTime : Date.parse(serverTime);
  if (!Number.isFinite(server) || !Number.isFinite(sentAt) || !Number.isFinite(receivedAt)) return false;
  const roundTrip = receivedAt - sentAt;
  if (roundTrip < 0 || roundTrip > MAX_ROUND_TRIP_MS) return false;
  const next = server - (sentAt + receivedAt) / 2;
  if (!synced || Math.abs(next - offsetMs) >= IGNORE_CHANGE_MS) offsetMs = Math.round(next);
  synced = true;
  return true;
}

/** Now, in the server's time (ms). Same as Date.now() until the first reply. */
export function serverNow() {
  return Date.now() + offsetMs;
}

/** How far the server's clock is ahead of this computer's (ms). */
export function serverOffset() {
  return offsetMs;
}

/** Has the server's time been seen yet? */
export function isServerClockSynced() {
  return synced;
}

/** For tests. */
export function resetServerClock() {
  offsetMs = 0;
  synced = false;
}
