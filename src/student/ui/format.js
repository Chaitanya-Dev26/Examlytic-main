/** Display helpers for the student pages. Pure: no React, no Supabase. */

/** "Riya Sharma" -> "RS", "riya" -> "R", "" -> "?". */
export function initials(name) {
  const words = String(name || '')
    .trim()
    .split(/[\s._@-]+/)
    .filter(Boolean);
  if (words.length === 0) return '?';
  const first = words[0][0];
  const last = words.length > 1 ? words[words.length - 1][0] : '';
  return (first + last).toUpperCase();
}

/** The name to show for a signed-in student: profile name, Google name, then the email's first part. */
export function displayName(profile, user) {
  const meta = user?.user_metadata || {};
  const candidates = [profile?.user_name, meta.full_name, meta.name, user?.email?.split('@')[0]];
  const found = candidates.find((v) => typeof v === 'string' && v.trim() !== '');
  return found ? found.trim() : 'Student';
}
