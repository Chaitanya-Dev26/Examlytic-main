/**
 * The student's own first photo (approved mockup ui-mockups/first-photo.html,
 * design A): asked once, when the face service says they have no reference
 * photo yet. Required, except when the photo check can't run: then the student
 * carries on and is asked at the next sign-in. Nobody is ever locked out.
 *
 * Pure module (no React / Vite / Supabase) so node --test can load it.
 */

export const STEPS = ['why', 'photo', 'turn', 'card', 'review', 'done'];

/** This browser tab already knows the student has a photo (no need to ask the service again). */
export function photoOkKey(userId) {
  return `examlytic-photo-ok-${userId}`;
}

/**
 * Before a check-in page opens -> 'pass' (show the page), 'check' (ask the
 * face service) or 'ask' (go to the photo page).
 * status: the service's answer: 'needed' | 'not_needed' | 'error' | null (not asked yet).
 */
export function gateDecision({ role, configured, cachedOk = false, status = null }) {
  if (role !== 'student' || !configured || cachedOk) return 'pass';
  if (status === null) return 'check';
  return status === 'needed' ? 'ask' : 'pass';
}

/** The service's enrollment answer -> did the student register an ID card with their first photo? */
export function idCardRegistered(res) {
  return Boolean(res && res.needed === false && res.id_card === true);
}

// Problems with the front photo itself: take the photo again.
const PHOTO_REASONS = new Set([
  'NO_FACE_DETECTED', 'MULTIPLE_FACES_DETECTED', 'FACE_TOO_SMALL', 'BLURRY_OR_LOW_QUALITY',
  'FACE_TURNED_AWAY', 'NOT_SAME_PERSON',
]);
const UNAVAILABLE = new Set(['NOT_CONFIGURED', 'UNAVAILABLE', 'BUSY', 'TIMEOUT']);
const AGAIN = new Set(['CHALLENGE_EXPIRED', 'CHALLENGE_USED', 'CHALLENGE_INVALID']);

/**
 * The service's answer to "save my photo" (or its error) -> what the page does:
 * { next: 'done' | 'photo' | 'turn' | 'down' | 'error', message }.
 */
export function enrollOutcome(res, err = null) {
  if (err) {
    const code = err.code || '';
    if (code === 'ALREADY_ENROLLED') return { next: 'done', message: '' };
    if (UNAVAILABLE.has(code) || /^HTTP_5\d\d$/.test(code) || err.status >= 500) return { next: 'down', message: '' };
    if (AGAIN.has(code)) return { next: 'turn', message: 'That took a little too long. Do the head turn once more.' };
    if (code === 'TOO_MANY_TRIES') return { next: 'error', message: 'Too many tries. Wait a few minutes, then try again.' };
    if (['IMAGE_TOO_LARGE', 'INVALID_IMAGE', 'REQUEST_TOO_LARGE'].includes(code)) {
      return { next: 'photo', message: 'The photo couldn’t be read. Take it again.' };
    }
    return { next: 'error', message: err.message || 'Something went wrong. Try again.' };
  }
  if (res?.status === 'enrolled') return { next: 'done', message: '' };
  const message = res?.message || 'Try again.';
  if (PHOTO_REASONS.has(res?.reason)) return { next: 'photo', message };
  return { next: 'turn', message };
}
