/** Join class names, skipping empty values: cx('a', cond && 'b') -> 'a b'. Pure. */
export function cx(...parts) {
  return parts.filter((p) => typeof p === 'string' && p.trim() !== '').join(' ');
}

/** Tones a status pill or banner can take. Anything else falls back to 'neutral'. */
export const TONES = Object.freeze(['neutral', 'primary', 'success', 'warning', 'danger']);

export function toneOf(tone) {
  return TONES.includes(tone) ? tone : 'neutral';
}

/** Elements a keyboard user can Tab to, for the modal's focus trap. */
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Where Tab should go next inside a trapped container.
 * index = position of the focused element in the focusable list (-1 if none),
 * count = number of focusable elements, back = Shift+Tab.
 * Returns the index to focus, or null to let the browser move on its own.
 */
export function nextTrapIndex(index, count, back) {
  if (count <= 0) return null;
  if (back) return index <= 0 ? count - 1 : null;
  return index === -1 || index >= count - 1 ? 0 : null;
}
