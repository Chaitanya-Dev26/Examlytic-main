/**
 * The check-in pass: the device check and the agreement each leave a mark in
 * this browser tab (sessionStorage), and the exam page only starts a NEW
 * attempt when both are there. Typing /exam/<id>/attempt directly sends the
 * student back to the exam details page instead. Resuming a running attempt
 * (a reload mid-exam) never needs it, and neither do admins or testers.
 *
 * Pure module (no React / Vite / Supabase) so node --test can load it.
 */

export const PASS_MAX_AGE_MS = 3 * 60 * 60 * 1000; // a device check counts for 3 hours

export function passKey(examId) {
  return `examlytic-checkin-${examId}`;
}

function read(raw) {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** raw stored value + step ('checked' | 'agreed') -> the new value to store. */
export function markStep(raw, step, now = Date.now()) {
  if (step !== 'checked' && step !== 'agreed') return raw ?? null;
  return JSON.stringify({ ...read(raw), [step]: now });
}

/** Both steps done, the device check recently and the agreement after it? */
export function hasPass(raw, now = Date.now()) {
  const v = read(raw);
  const fresh = (t) => typeof t === 'number' && t <= now + 60000 && now - t <= PASS_MAX_AGE_MS;
  return fresh(v.checked) && fresh(v.agreed) && v.agreed >= v.checked;
}

/**
 * May the exam page go on? resumable: an in_progress / interrupted attempt
 * already exists. exempt: admin or tester.
 */
export function mayOpenAttempt({ resumable = false, exempt = false, raw = null, now = Date.now() } = {}) {
  return Boolean(resumable || exempt || hasPass(raw, now));
}
