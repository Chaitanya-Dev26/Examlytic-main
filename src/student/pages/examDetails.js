/**
 * Exam details page (Phase 2d): the "left to start" ring and the question
 * facts. Pure; tested in tests/student-exam-details.test.js.
 *
 * The attempt timer runs from started_at for the exam's duration and is not
 * cut by end_at, so end_at only limits when a student can START.
 */

export const URGENT_SECONDS = 15 * 60;

const toMs = (v) => {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
};

/**
 * -> null (no closing time) or { secondsLeft, fraction (0-1, ring fill), urgent, closed, closesAt: Date }
 * The ring is full when the exam opens and empties as end_at gets closer.
 */
export function closingInfo({ endAt, startAt, durationMinutes, now = Date.now() }) {
  const end = toMs(endAt);
  if (end === null) return null;
  const secondsLeft = Math.max(0, Math.floor((end - now) / 1000));
  const start = toMs(startAt);
  const windowSeconds = start !== null && end > start
    ? (end - start) / 1000
    : Math.max(secondsLeft, (Number(durationMinutes) || 60) * 60 * 2);
  return {
    secondsLeft,
    fraction: windowSeconds > 0 ? Math.min(1, secondsLeft / windowSeconds) : 0,
    urgent: secondsLeft > 0 && secondsLeft < URGENT_SECONDS,
    closed: secondsLeft === 0,
    closesAt: new Date(end),
  };
}

/** 5025 -> "1:23:45", 300 -> "5:00". */
export function formatCountdown(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/**
 * Question facts for the chart. Every question counts the same (grading.js).
 * -> { count, perQuestion: '≈ 2 min' | null, passPercent | null, passCount | null }
 */
export function examFacts({ questionCount, durationMinutes, passPercentage }) {
  const count = Math.max(0, Math.floor(Number(questionCount) || 0));
  const minutes = Number(durationMinutes) || 0;
  let perQuestion = null;
  if (count > 0 && minutes > 0) {
    const each = minutes / count;
    perQuestion = each >= 1 ? `≈ ${Math.round(each)} min` : `≈ ${Math.max(10, Math.round((each * 60) / 10) * 10)} sec`;
  }
  const pct = Number(passPercentage);
  const passPercent = Number.isFinite(pct) && pct > 0 && pct <= 100 ? pct : null;
  const passCount = passPercent !== null && count > 0 ? Math.ceil((count * passPercent) / 100 - 1e-9) : null;
  return { count, perQuestion, passPercent, passCount };
}

/** Seconds -> { days, hours, minutes, seconds } for the "opens in" countdown. */
export function countdownParts(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  return {
    days: Math.floor(s / 86400),
    hours: Math.floor((s % 86400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
  };
}
