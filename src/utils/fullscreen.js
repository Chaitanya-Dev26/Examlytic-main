/**
 * Fullscreen helpers for the exam.
 *
 * Browsers only allow fullscreen from inside a click (a "user gesture"), so
 * call enterFullscreen() at the top of a click handler, before any await.
 * The exam is a single page, so fullscreen started on the rules page stays on
 * through the 3-2-1 countdown and into the questions.
 *
 * Pure: the document is passed in, so node --test can use a fake one
 * (tests/fullscreen.test.js). Never throws.
 */

/** True when the page (or any element) is fullscreen. */
export function isFullscreen(doc = globalThis.document) {
  return Boolean(doc && (doc.fullscreenElement || doc.webkitFullscreenElement));
}

/**
 * Ask for fullscreen on the whole page. Resolves to true when the page is
 * fullscreen afterwards, false when the browser refused (no click, or the
 * student said no). Already fullscreen: true, nothing asked.
 */
export async function enterFullscreen(doc = globalThis.document) {
  if (!doc) return false;
  if (isFullscreen(doc)) return true;
  const el = doc.documentElement;
  try {
    if (el?.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else if (el?.webkitRequestFullscreen) await el.webkitRequestFullscreen();
    else return false;
  } catch {
    return false;
  }
  return isFullscreen(doc);
}

/** Leave fullscreen if it's on (e.g. the student cancelled before starting). Never throws. */
export async function exitFullscreen(doc = globalThis.document) {
  if (!isFullscreen(doc)) return;
  try {
    if (doc.exitFullscreen) await doc.exitFullscreen();
    else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
  } catch {
    // already left
  }
}
