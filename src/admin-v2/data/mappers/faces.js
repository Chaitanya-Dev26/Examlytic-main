/**
 * Face photos (Phase 8a): the reference photo status per student, and matching
 * a bulk upload's files to students by file name. Pure (no React, no Supabase):
 * tests/admin-v2-identity-mappers.test.js runs it in Node.
 *
 * File names: the roll number ("21CS042.jpg"), the email ("asha@college.edu.jpg")
 * or the part before the @ ("asha.jpg"), case and spaces ignored.
 */

const norm = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, '');

/** "Asha Rao 21CS042.JPG" -> "asharao21cs042"; the part before the last dot. */
export function fileStem(name) {
  const base = String(name || '').split(/[\\/]/).pop();
  const dot = base.lastIndexOf('.');
  return norm(dot > 0 ? base.slice(0, dot) : base);
}

const PHOTO_TYPES = /\.(jpe?g|png|webp)$/i;

/**
 * files: [{ name, size, type }], students: [{ id, name, email, roll_no, pending? }].
 * -> [{ file, student | null, status: 'ready' | 'no_match' | 'ambiguous' | 'duplicate' | 'not_signed_in' | 'not_photo' | 'too_big', note }]
 * Face data is kept per account, so a student who hasn't signed in yet (pending) can't get a photo yet.
 */
export function matchPhotoFiles(files, students, { maxBytes = 15_000_000 } = {}) {
  const keys = new Map();
  const add = (key, s) => {
    if (!key) return;
    const list = keys.get(key) || [];
    if (!list.includes(s)) list.push(s);
    keys.set(key, list);
  };
  for (const s of students || []) {
    add(norm(s.roll_no), s);
    add(norm(s.email), s);
    add(norm(String(s.email || '').split('@')[0]), s);
  }
  const taken = new Set();
  return (files || []).map((file) => {
    if (!PHOTO_TYPES.test(file?.name || '') && !/^image\/(jpeg|png|webp)$/.test(file?.type || '')) {
      return { file, student: null, status: 'not_photo', note: 'Not a JPG, PNG or WebP photo' };
    }
    if (file.size > maxBytes) return { file, student: null, status: 'too_big', note: 'Larger than 15 MB' };
    const found = keys.get(fileStem(file.name)) || [];
    if (found.length === 0) return { file, student: null, status: 'no_match', note: 'No student with this roll number or email' };
    if (found.length > 1) return { file, student: null, status: 'ambiguous', note: `Matches ${found.length} students; rename it to the roll number or full email` };
    const student = found[0];
    if (student.pending) return { file, student, status: 'not_signed_in', note: 'Hasn’t signed in yet: add this photo after their first sign-in' };
    if (taken.has(student.id)) return { file, student, status: 'duplicate', note: 'Another file is already for this student' };
    taken.add(student.id);
    return { file, student, status: 'ready', note: '' };
  });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** ISO time -> "14 Dec 2026" (UTC date), or '' when missing. */
export function shortDate(iso) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * admin_face_profiles_v2 (or v1) rows -> Map(user_id -> { status, hasTemplate,
 * checkPhotos, updatedAt, lastCheckAt, selfTaken, idCard }). selfTaken / idCard
 * are null with v1 (where it came from isn't known).
 */
export function mapFaceProfiles(rows) {
  const out = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r?.user_id) continue;
    out.set(r.user_id, {
      status: r.status || 'none',
      hasTemplate: r.has_template === true,
      checkPhotos: Number(r.check_photos) || 0,
      updatedAt: r.updated_at || r.enrolled_at || null,
      lastCheckAt: r.last_check_at || null,
      selfTaken: typeof r.self_taken === 'boolean' ? r.self_taken : null,
      idCard: typeof r.id_card === 'boolean' ? r.id_card : null,
    });
  }
  return out;
}

/** What the Face photos list says about one student. */
export function faceStatus(profile) {
  if (!profile || profile.status === 'none') {
    return profile?.checkPhotos
      ? { key: 'checks', label: 'Identity photos only', tone: 'neutral' }
      : { key: 'none', label: 'Not added yet · asked at next sign-in', tone: 'neutral' };
  }
  if (profile.status === 'enrolled') {
    const when = shortDate(profile.updatedAt);
    if (profile.selfTaken === true) {
      return {
        key: 'enrolled',
        label: `Taken by the student${when ? ` · ${when}` : ''}`,
        tone: 'success',
        note: profile.idCard === true ? 'ID card added' : profile.idCard === false ? 'No ID card' : '',
        selfTaken: true,
      };
    }
    if (profile.selfTaken === false) return { key: 'enrolled', label: `Uploaded by an admin${when ? ` · ${when}` : ''}`, tone: 'success' };
    return { key: 'enrolled', label: 'Reference photo', tone: 'success' };
  }
  if (profile.status === 'revoked') return { key: 'revoked', label: 'Photo switched off', tone: 'warning' };
  return { key: profile.status, label: 'Pending', tone: 'neutral' };
}

/** Students with their status, those without a reference photo first, then by name. */
export function faceRoster(students, profiles) {
  return (students || [])
    .map((s) => ({ ...s, face: faceStatus(profiles.get(s.id)), profile: profiles.get(s.id) || null }))
    .sort((a, b) => (a.face.key === 'enrolled') - (b.face.key === 'enrolled') || String(a.name || '').localeCompare(String(b.name || '')));
}
