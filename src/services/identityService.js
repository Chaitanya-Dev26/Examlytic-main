/**
 * The face service client for this site (Phase 8a identity checks), plus the
 * browser helpers that turn the webcam into pictures. Logic and wording live in
 * ./proctoring/identity.js (pure, tested); the service is face-service/.
 *
 * VITE_FACE_SERVICE_URL empty = identity checks are off on this site.
 */
import supabase from '../SupabaseClient';
import { createFaceClient, FaceServiceError } from './proctoring/identity';

export const faceClient = createFaceClient({
  baseUrl: import.meta.env.VITE_FACE_SERVICE_URL || '',
  getToken: async () => (await supabase.auth.getSession()).data?.session?.access_token || '',
});

/** The same service with a short wait, for the "do I still need a photo?" question before pages open. */
export const faceQuickClient = createFaceClient({
  baseUrl: import.meta.env.VITE_FACE_SERVICE_URL || '',
  getToken: async () => (await supabase.auth.getSession()).data?.session?.access_token || '',
  timeoutMs: 6000,
});

/** One JPEG of what the camera sees now (not mirrored), as base64 without the data: prefix; null if not ready. */
export function grabFrame(video, { maxWidth = 640, quality = 0.85 } = {}) {
  if (!video || video.readyState < 2 || !video.videoWidth) return null;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', quality);
  return url.startsWith('data:image/jpeg') ? url.split(',', 2)[1] : null;
}

/** `frames` pictures, one every `everyMs`. onProgress(i) after each. */
export async function captureBurst(video, { frames, everyMs }, onProgress) {
  const out = [];
  for (let i = 0; i < frames; i += 1) {
    const frame = grabFrame(video);
    if (frame) out.push(frame);
    onProgress?.(i + 1);
    if (i < frames - 1) await new Promise((r) => setTimeout(r, everyMs));
  }
  return out;
}

/** The camera the student picked in the device check (diagnostics), else the front one. */
export async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new FaceServiceError('NO_CAMERA', 'This browser can\'t use a camera.');
  }
  const preferred = localStorage.getItem('examlytic_preferred_camera_id');
  const video = { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' };
  if (preferred) video.deviceId = { ideal: preferred };
  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio: false });
  } catch (err) {
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new FaceServiceError('CAMERA_BLOCKED', 'The camera is blocked.');
    }
    throw new FaceServiceError('NO_CAMERA', 'No camera was found.');
  }
}

/** A picture file -> base64 JPEG, longest side at most maxSide (admin reference photos). */
export async function fileToJpegBase64(file, { maxSide = 1280, quality = 0.92 } = {}) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new FaceServiceError('INVALID_IMAGE', 'This file can\'t be read. Use a JPG or PNG photo.');
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', quality).split(',', 2)[1];
}
