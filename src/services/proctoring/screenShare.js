/**
 * One screen share for the whole check-in (agreed with the user on 2026-12-13).
 *
 * The student picks their entire screen once, on the device check. The share
 * is kept open here (in this page's memory only) and the exam page takes it
 * for both the live view and the recording, so no second picker opens. A
 * picker always throws Chrome out of fullscreen, and fullscreen starts on the
 * rules page.
 *
 * Nothing is recorded or sent while the share is only kept here: recording
 * and streaming start on the exam page, as before.
 *
 * Pure (no React, no Supabase): tests/screen-share.test.js.
 */

let kept = null;

/**
 * Screen video size for the live view and the recording (agreed 2026-12-13):
 * 1280×720 at 24 frames a second. Full Retina size (2940×1912) made the live
 * view stutter and the recording 7× bigger.
 */
export const SCREEN_VIDEO = {
  width: { ideal: 1280, max: 1280 },
  height: { ideal: 720, max: 720 },
  frameRate: { ideal: 24, max: 24 },
};

/**
 * Recording bit rate: 400 kbit/s video + 32 kbit/s microphone, so a 2-minute
 * recording is at most about 6.5 MB (0.432 Mbit/s × 120 s ÷ 8).
 */
export const RECORDING_BITS = { video: 400_000, audio: 32_000 };

/** Bring a share to SCREEN_VIDEO (one picked elsewhere may be full size). Never throws. */
export async function limitScreenShare(stream) {
  const track = stream?.getVideoTracks?.()[0];
  if (!track?.applyConstraints) return false;
  try {
    await track.applyConstraints(SCREEN_VIDEO);
    return true;
  } catch {
    return false;
  }
}

const stopTracks = (stream) => {
  try {
    stream?.getTracks?.().forEach((t) => t.stop());
  } catch {
    // already stopped
  }
};

/** A share is usable while it has a live video track. */
export function isLiveShare(stream) {
  if (!stream || stream.active === false) return false;
  try {
    return stream.getVideoTracks().some((t) => t.readyState === 'live');
  } catch {
    return false;
  }
}

/** Keep this share for the exam page (a newer share replaces and stops the older one). */
export function keepScreenShare(stream) {
  if (kept && kept !== stream) stopTracks(kept);
  kept = stream || null;
}

/**
 * The exam page takes the kept share (once), with why there's none:
 * { stream, reason: 'kept' | 'none' (never kept, or already taken) | 'ended' }.
 */
export function takeScreenShareWithReason() {
  const stream = kept;
  kept = null;
  if (isLiveShare(stream)) return { stream, reason: 'kept' };
  stopTracks(stream);
  return { stream: null, reason: stream ? 'ended' : 'none' };
}

/** The exam page takes the kept share (once). null when there's none or it ended. */
export function takeScreenShare() {
  return takeScreenShareWithReason().stream;
}

/** True while a usable share is kept. */
export function hasScreenShare() {
  return isLiveShare(kept);
}

/** Stop and forget the kept share (the student went back to the exam code page). */
export function releaseScreenShare() {
  stopTracks(kept);
  kept = null;
}
