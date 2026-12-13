/**
 * Exam code entry helpers (pure; tested in tests/student-exam-code.test.js).
 * A short code is 3 letters, a dash and 4 letters or digits (PHY-7K2Q), see
 * examlytic_new_exam_code in migration 20261129000200. resolve_exam_code_v1
 * also accepts the exam's full id, so a pasted exam link works too.
 */

export const CODE_LENGTH = 7;

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const UUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_IN_TEXT = /(?:^|[^A-Za-z0-9])([A-Za-z]{3}-?[A-Za-z0-9]{4})(?![A-Za-z0-9])/;

/** True when the text looks like a pasted link or a full exam id rather than a typed code. */
export function looksLikeLink(text) {
  const t = String(text || '').trim();
  return /^https?:\/\//i.test(t) || /^www\./i.test(t) || UUID_ONLY.test(t);
}

/** The exam id or short code inside a pasted link, or null. */
export function codeFromLink(text) {
  const t = String(text || '').trim();
  const uuid = t.match(UUID_IN_TEXT);
  if (uuid) return uuid[0].toLowerCase();
  let path = t;
  try {
    const url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    path = `${url.pathname} ${url.search}`;
  } catch {
    // not a URL: search the raw text
  }
  const code = path.match(CODE_IN_TEXT);
  return code ? formatCode(code[1]).value : null;
}

/**
 * Typed text -> { value: 'PHY-7K2Q' as far as typed, chars: 'PHY7K2Q' }.
 * The first 3 characters must be letters; anything else that isn't a letter
 * or digit is dropped. Never longer than the code.
 */
export function formatCode(raw) {
  const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let head = '';
  let i = 0;
  for (; i < clean.length && head.length < 3; i += 1) {
    if (/[A-Z]/.test(clean[i])) head += clean[i];
  }
  const tail = head.length === 3 ? clean.slice(i, i + 4) : '';
  const chars = head + tail;
  return { value: head.length === 3 ? `${head}-${tail}` : head, chars };
}

/**
 * The input after the student typed or deleted: formatCode, except that
 * deleting the dash (Backspace right after "PHY-") would only put it straight
 * back, so the letter before the dash goes with it.
 */
export function nextCodeValue(previous, typed) {
  const prev = String(previous || '');
  const text = String(typed || '');
  const next = formatCode(text);
  if (text.length < prev.length && next.value === formatCode(prev).value) {
    let i = 0;
    while (i < text.length && text[i] === prev[i]) i += 1;
    if (prev[i] === '-' && i > 0) return formatCode(prev.slice(0, i - 1) + prev.slice(i + 1));
  }
  return next;
}

/** What to send to resolve_exam_code_v1 for the current input, or an error message. */
export function codeToSubmit({ value, link }) {
  if (link) {
    const found = codeFromLink(link);
    return found ? { code: found } : { error: "We couldn't find an exam code in that link. Type the code instead." };
  }
  const { chars } = formatCode(value);
  if (!chars) return { error: 'Enter the exam code your teacher gave you.' };
  if (chars.length < CODE_LENGTH) {
    return { error: `That code is too short. Exam codes have ${CODE_LENGTH} characters, like PHY-7K2Q.` };
  }
  return { code: `${chars.slice(0, 3)}-${chars.slice(3)}` };
}
