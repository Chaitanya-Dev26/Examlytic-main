/**
 * Desktop only (approved mockup ui-mockups/desktop-only.html, design A).
 *
 * Exams need the camera, the whole screen shared and fullscreen, which phones
 * and tablets can't do. The student check-in pages (sign-in, exam code, exam
 * links, device check, exam details, the exam) show a "This exam needs a
 * computer" page on them instead. The done page, admin and the landing page
 * are never gated, and neither is a signed-in admin.
 *
 * A phone or tablet is told apart by what the browser says about the device,
 * never by the window size, so a laptop zoomed to 150% is fine. Only a desktop
 * window narrower than MIN_WINDOW_WIDTH gets the "make this window larger" note.
 *
 * Pure module (no React / Vite / Supabase) so node --test can load it.
 */

export const MIN_WINDOW_WIDTH = 760;

const PHONE_OR_TABLET_RE = /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle|PlayBook|BlackBerry|BB10|Opera Mini|IEMobile|webOS/i;

/**
 * { userAgent, uaDataMobile, maxTouchPoints } (from navigator) -> true on a
 * phone or tablet. iPads since iPadOS 13 say "Macintosh"; a Mac has no touch
 * screen, so "Macintosh" with touch points is an iPad.
 */
export function isPhoneOrTablet({ userAgent = '', uaDataMobile = null, maxTouchPoints = 0 } = {}) {
  if (uaDataMobile === true) return true;
  const ua = String(userAgent || '');
  if (PHONE_OR_TABLET_RE.test(ua)) return true;
  if (/Macintosh/.test(ua) && Number(maxTouchPoints) > 1) return true;
  return false;
}

/** This browser's device, read once. */
export function readDevice(nav = typeof navigator !== 'undefined' ? navigator : {}) {
  return isPhoneOrTablet({
    userAgent: nav.userAgent,
    uaDataMobile: nav.userAgentData ? Boolean(nav.userAgentData.mobile) : null,
    maxTouchPoints: nav.maxTouchPoints,
  });
}

/**
 * What to show instead of the page: 'device' (phone or tablet), 'small'
 * (a desktop window that's too narrow) or null (the page itself).
 */
export function deviceGate({ phoneOrTablet = false, width = null, isAdmin = false } = {}) {
  if (isAdmin) return null;
  if (phoneOrTablet) return 'device';
  if (Number.isFinite(width) && width > 0 && width < MIN_WINDOW_WIDTH) return 'small';
  return null;
}
