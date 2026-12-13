/**
 * Exam screen (Phase 3, mockup ui-mockups/exam.html v2): the small decisions
 * the screen shows. Pure (no React): tests/student-exam-screen.test.js.
 */

/** An answer counts once it has something in it (spaces alone don't). */
export function isAnswered(value) {
  if (value === null || value === undefined) return false;
  return String(value).trim() !== '';
}

/** Answered / for review / not answered, for the navigator, overview and submit check. */
export function examCounts(questions = [], answers = {}, flagged = {}) {
  let done = 0;
  let flag = 0;
  const left = [];
  questions.forEach((q, i) => {
    if (isAnswered(answers[q.id])) done += 1;
    else left.push(i);
    if (flagged[q.id]) flag += 1;
  });
  const total = questions.length;
  return { total, done, flag, left: total - done, leftIndexes: left, share: total ? done / total : 0 };
}

/** Navigator filter: is question i shown (not dimmed)? filter: all | left | flag. */
export function shownByFilter(filter, { answered, flagged }) {
  if (filter === 'left') return !answered;
  if (filter === 'flag') return !!flagged;
  return true;
}

/** Timer look: normal, low (5 min or less), critical (1 min or less). */
export function timerTone(secondsLeft) {
  if (secondsLeft <= 60) return 'critical';
  if (secondsLeft <= 300) return 'low';
  return 'normal';
}

/** "24:18" or "1:05:09". */
export function clock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${String(m).padStart(2, '0')}:${sec}`;
}

/** "24 min" / "45 s", for the submit check. */
export function timeWords(secondsLeft) {
  const s = Math.max(0, Math.floor(secondsLeft || 0));
  return s >= 60 ? `${Math.floor(s / 60)} min` : `${s} s`;
}

/** Pace hint: minutes for each question still not answered. null when all are answered. */
export function paceMinutes(secondsLeft, questionsLeft) {
  if (!questionsLeft) return null;
  return Math.max(1, Math.round(Math.max(0, secondsLeft) / 60 / questionsLeft));
}

export function wordCount(text) {
  const t = String(text || '').trim();
  return t ? t.split(/\s+/).length : 0;
}

/** What the camera hint under the video says, for a webcam check that started. */
const NUDGES = {
  NO_FACE_DETECTED: "We can't see your face. Sit facing the camera, in good light.",
  LOOKING_AWAY: 'Keep your eyes on the exam screen.',
  MULTIPLE_FACES_DETECTED: 'Only you should be in view of the camera.',
  SUSPICIOUS_OBJECT_DETECTED: 'Put phones and books away from your desk.',
};
export function nudgeText(type) {
  return NUDGES[type] || null;
}

/** Keyboard: which option position a key picks (A–D → 0–3), or -1. */
export function optionIndexForKey(key, optionCount) {
  if (typeof key !== 'string' || key.length !== 1) return -1;
  const i = key.toUpperCase().charCodeAt(0) - 65;
  return i >= 0 && i < Math.min(optionCount, 26) ? i : -1;
}

/** The pause card shows one reason at a time: the first, plus how many follow. */
export function pauseStep(items = []) {
  if (!items.length) return null;
  return { current: items[0], next: items[1] || null, count: items.length };
}

/** True while a camera stream is sending video (not ended, not missing). */
export function isLiveCamera(stream) {
  const track = stream?.getVideoTracks?.()[0];
  return Boolean(track && track.readyState === 'live');
}

/**
 * Why the camera couldn't start, from getUserMedia's error:
 * 'denied' (permission), 'busy' (another app has it), 'missing' (no camera)
 * or 'other'.
 */
export function cameraProblemOf(error) {
  const name = error?.name || '';
  if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(name)) return 'denied';
  if (['NotReadableError', 'TrackStartError', 'AbortError'].includes(name)) return 'busy';
  if (['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError'].includes(name)) return 'missing';
  return 'other';
}

/** The pause card's text for a camera that's off. problem: cameraProblemOf, or 'lost' (stopped mid-exam). */
export function cameraPauseText(problem) {
  const label = 'Turn your camera back on';
  const fix = {
    denied: 'Your browser is blocking the camera. Click the camera icon in the address bar, choose Allow, then press Turn on camera.',
    busy: 'Another app is using your camera. Close Zoom, Teams or FaceTime, then press Turn on camera.',
    missing: 'No camera was found. Connect a camera, then press Turn on camera.',
    lost: 'Your camera stopped sending video. Check it is connected, then press Turn on camera.',
  }[problem] || 'Your camera isn’t on. Press Turn on camera, and allow it if your browser asks.';
  return { label, fix };
}

/** "Itm Skills University" → "IS"; skips small words (of, the, and…). */
export function collegeInitials(name) {
  const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const skip = new Set(['of', 'the', 'and', 'for', 'de', 'la', '&']);
  const main = words.filter((w) => !skip.has(w.toLowerCase()));
  return (main.length ? main : words).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

/**
 * What the exam top bar shows at the far left: the college logo, the
 * college's initials (no logo, or it didn't load), or the Examlytic mark
 * (no college set in Settings).
 */
export function brandMarkKind({ institution, logo_url: logo } = {}, logoFailed = false) {
  if (!String(institution || '').trim()) return 'examlytic';
  return logo && !logoFailed ? 'logo' : 'initials';
}
