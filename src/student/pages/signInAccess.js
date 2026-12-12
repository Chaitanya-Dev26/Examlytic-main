/**
 * Sign-in is roster only (migration 20261215000100): the server refuses any
 * Google account the admin didn't add. These helpers turn that refusal into
 * the message on the sign-in page. Pure (tested in tests/student-sign-in-access.test.js).
 */

/** sessionStorage key: the refusal survives the redirect back to /login. */
export const DENIED_KEY = 'examlytic_sign_in_denied';

// Our own refusal text, or Supabase's generic wording when it doesn't pass the
// hook's message on (e.g. "Error running hook URI"): both mean "not on the list".
const NOT_REGISTERED = /not registered|not on the roster|NOT_ON_ROSTER|hook/i;

/** The message for an account that isn't on the roster. */
export function notRegisteredMessage(email) {
  const who = email ? `${email} isn't` : "This Google account isn't";
  return {
    title: "You can't sign in with this account.",
    body: `${who} on your college's student list for Examlytic. Use the account your teacher added, or ask your teacher to add this email.`,
  };
}

/**
 * The error Supabase sends back to the site after Google, from the query
 * string or the #hash, or null. A refusal by the sign-in rule gets the
 * friendly message; any other error is shown as it is.
 */
export function deniedFromUrl(search = '', hash = '') {
  const read = (text) => new URLSearchParams(String(text || '').replace(/^[?#]/, ''));
  const q = read(search);
  const h = read(hash);
  const error = q.get('error') || h.get('error');
  const description = q.get('error_description') || h.get('error_description') || '';
  if (!error && !description) return null;
  if (NOT_REGISTERED.test(description)) return notRegisteredMessage('');
  return {
    title: "Sign-in didn't finish.",
    body: description || 'Google sign-in was cancelled or failed. Please try again.',
  };
}

/** Parse what was stored under DENIED_KEY; null when missing or broken. */
export function readDenied(raw) {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v.title === 'string' && typeof v.body === 'string' ? { title: v.title, body: v.body } : null;
  } catch {
    return null;
  }
}
