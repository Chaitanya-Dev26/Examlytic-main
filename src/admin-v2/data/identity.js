/**
 * Admin v2 identity checks (Phase 8a): the attempt review's "Identity" section
 * and the Students page's "Face photos".
 *
 * Reads:
 *   - RPC admin_identity_checks_v1(p_attempt_id): the exam's setting, the
 *     student's reference photo and every check of the attempt;
 *   - RPC admin_face_profiles_v2() (falls back to _v1): who has a reference photo or
 *     identity photos, and (v2) whether the student took it themselves, with an ID card
 *     (migration 20261216000100_face_photo_source.sql).
 *   Both in migration 20261213000100_identity_checks.sql (tables face_profiles,
 *   face_templates, attempt_identity_checks).
 *   - Storage bucket face-references: signed links (10 min) to the photos;
 *     admins only (policy face_references_admin_all).
 * Writes go through the face service (face-service/, VITE_FACE_SERVICE_URL),
 * which holds the encryption key: add a reference photo, use a start photo as
 * the reference, delete a student's face data.
 * Shaping: ./mappers/identity.js and ./mappers/faces.js.
 */
import { db, isUuid, rpc } from './db';
import { defineQuery, invalidate } from './useData';
import { mapIdentity } from './mappers/identity.js';
import { mapFaceProfiles } from './mappers/faces.js';
import { faceClient, fileToJpegBase64 } from '../../services/identityService';

const BUCKET = 'face-references';

export const faceServiceReady = () => faceClient.configured;

/** path -> signed URL (10 minutes). Missing photos are left out. */
async function signedUrls(paths) {
  if (!paths.length) return {};
  const { data, error } = await db.storage.from(BUCKET).createSignedUrls(paths, 600);
  if (error) return {};
  return Object.fromEntries((data || []).filter((d) => d?.signedUrl && !d.error).map((d) => [d.path, d.signedUrl]));
}

export const getIdentityChecks = defineQuery(
  async function getIdentityChecks(attemptId) {
    if (!isUuid(attemptId)) return null;
    const view = mapIdentity(await rpc('admin_identity_checks_v1', { p_attempt_id: attemptId }));
    if (!view) return null;
    return { ...view, urls: await signedUrls(view.paths).catch(() => ({})) };
  },
  // Signed links last 10 minutes; refetching after 5 keeps them fresh.
  { tags: ['identity', 'attempts'], ttlMs: 300_000 },
);

export const getFaceProfiles = defineQuery(
  async function getFaceProfiles(enabled = true) {
    if (!enabled) return null; // Face photos not opened yet: no request
    // v2 (migration 20261216000100) adds who took the photo; v1 where it isn't applied.
    try {
      return mapFaceProfiles(await rpc('admin_face_profiles_v2'));
    } catch (err) {
      if (err?.kind !== 'missing_rpc') throw err;
      return mapFaceProfiles(await rpc('admin_face_profiles_v1'));
    }
  },
  { tags: ['faces'], ttlMs: 30_000 },
);

/** Signed links for reference photos, for thumbnails in Face photos. */
export async function referencePhotoUrls(userIds) {
  return signedUrls(userIds.map((id) => `${id}/reference.jpg`)).then((byPath) =>
    Object.fromEntries(userIds.map((id) => [id, byPath[`${id}/reference.jpg`]]).filter(([, url]) => url)),
  ).catch(() => ({}));
}

/** Signed link to the ID card photo a student took with their own first photo, or null. */
export async function referenceIdCardUrl(userId) {
  const path = `${userId}/reference-id.jpg`;
  return signedUrls([path]).then((byPath) => byPath[path] || null).catch(() => null);
}

/** A photo file becomes the student's reference (the face service checks it has one clear face). */
export async function uploadReference(userId, file) {
  const image = await fileToJpegBase64(file);
  const result = await faceClient.addReference(userId, image);
  invalidate('faces', 'identity');
  return result;
}

/** A start-check photo (seen in an attempt review) becomes the student's reference. */
export async function referenceFromStartPhoto(checkId) {
  const result = await faceClient.referenceFromCheck(checkId);
  invalidate('faces', 'identity');
  return result;
}

/** Reference photo, templates and every identity photo of the student. The check results stay. */
export async function deleteFaceData(userId) {
  const result = await faceClient.deleteFaceData(userId);
  invalidate('faces', 'identity');
  return result;
}
