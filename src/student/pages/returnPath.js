/**
 * The page a signed-out student was opening (e.g. an exam link), kept in
 * sessionStorage across the Google sign-in round trip, which always comes
 * back to the site's home page. Only this site's own paths are accepted.
 *
 * Pure module (no React / Vite / Supabase) so node --test can load it.
 */

export const RETURN_KEY = 'examlytic-return-to';
export const RETURN_MAX_AGE_MS = 15 * 60 * 1000;

/** A path on this site, or null: "/exam/…" yes; "//evil.com", "https://…", "/login" no. */
export function safeReturnPath(path) {
  if (typeof path !== 'string' || path.length > 512) return null;
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return null;
  for (let i = 0; i < path.length; i += 1) if (path.charCodeAt(i) < 32) return null; // control characters
  const bare = path.split(/[?#]/)[0];
  if (bare === '/' || bare === '/login') return null;
  return path;
}

/** react-router location -> "/path?query#hash" */
export function pathOf(location) {
  if (!location || typeof location.pathname !== 'string') return null;
  return `${location.pathname}${location.search || ''}${location.hash || ''}`;
}

/** What to store before leaving for Google. */
export function packReturn(path, now = Date.now()) {
  const safe = safeReturnPath(path);
  return safe ? JSON.stringify({ path: safe, at: now }) : null;
}

/** The stored value -> the path to open, or null (missing, too old, unsafe). */
export function unpackReturn(raw, now = Date.now()) {
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v.at !== 'number' || now - v.at > RETURN_MAX_AGE_MS || v.at > now + 60000) return null;
    return safeReturnPath(v.path);
  } catch {
    return null;
  }
}
