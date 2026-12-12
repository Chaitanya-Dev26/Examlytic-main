/**
 * admin_identity_checks_v1 JSON (migration 20261213000100) -> what the attempt
 * review's "Identity" section shows (Phase 8a):
 *
 *   { on, any, summary: { tone, title, detail }, photos[], timeline[], counts,
 *     startCheckId, paths[] }
 *
 * Fairness (docs/proctoring/ANTI-CHEATING-PLAN.md): a mismatch is a hint, never
 * a verdict, so the worst tone here is 'warning'. Pure (no React, no Supabase):
 * tests/admin-v2-identity-mappers.test.js runs it in Node.
 */

export const REASON_LABELS = {
  NO_FACE_DETECTED: 'No face in view',
  MULTIPLE_FACES_DETECTED: 'More than one face',
  FACE_TOO_SMALL: 'Face too far from the camera',
  BLURRY_OR_LOW_QUALITY: 'Blurred or too dark',
  FACE_TURNED_AWAY: 'Face turned away',
  STATIC_IMAGE_SPOOF: 'No movement seen',
  CHALLENGE_NOT_COMPLETED: "Head didn't turn",
  INSUFFICIENT_FRAMES_FOR_LIVENESS: 'Too few pictures',
  INVALID_IMAGE: 'Picture unreadable',
};

export const reasonLabel = (code) => REASON_LABELS[code] || (code ? String(code).toLowerCase().replace(/_/g, ' ') : 'Unclear');

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const CLEAR = new Set(['match', 'mismatch', 'no_reference']);

/** 754 -> "12:34", 3725 -> "1:02:05". */
export function formatOffset(seconds) {
  const s = Math.max(0, Math.round(num(seconds) ?? 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a check was compared with, for its score. */
function comparedWith(c) {
  const d = c.details || {};
  if (c.kind === 'start') {
    // A start check redone on resume is also compared with the attempt's first start photo.
    const s = num(c.similarity_start);
    const r = num(c.similarity_reference);
    if (s !== null && (s < (num(c.threshold) ?? 0.4) || r === null)) return 'start';
    return r !== null ? 'reference' : null;
  }
  return d.compared_with === 'reference' ? 'reference' : d.compared_with ? 'start' : null;
}

function scoreOf(c) {
  const target = comparedWith(c);
  const value = target === 'start' ? num(c.similarity_start) : target === 'reference' ? num(c.similarity_reference) : null;
  return value === null ? null : { value: Math.round(value * 100) / 100, needs: num(c.threshold) ?? 0.4, target };
}

function labelOf(c) {
  const target = comparedWith(c) === 'start' ? (c.kind === 'start' ? 'first start photo' : 'start photo') : 'reference photo';
  if (c.kind === 'start') {
    if (c.result === 'match') return { label: `Start check: matched the ${target}`, tone: 'success' };
    if (c.result === 'no_reference') return { label: 'Start check done (no reference photo to compare)', tone: 'success' };
    if (c.result === 'mismatch') return { label: `Start check: didn't match the ${target}`, tone: 'warning' };
    return { label: `Start check failed: ${reasonLabel(c.reason)}`, tone: 'neutral' };
  }
  if (c.result === 'match') return { label: `Matched the ${target}`, tone: 'success' };
  if (c.result === 'mismatch') return { label: `Didn't match the ${target}${c.details?.flagged ? ' (flagged)' : ''}`, tone: 'warning' };
  if (c.result === 'no_reference') return { label: 'First clear frame, kept to compare the next ones', tone: 'neutral' };
  return { label: reasonLabel(c.reason), tone: 'neutral' };
}

function idCardCaption(info, threshold) {
  if (!info) return '';
  const faces = num(info.faces) ?? 0;
  if (faces === 0) return 'No face found in this photo';
  if (faces === 1) return "The card's photo wasn't found";
  // Since 11 Dec 2026 the card is compared with the reference photo; older rows compared it with the holder.
  const vsReference = num(info.card_vs_reference);
  if (vsReference !== null) {
    return vsReference >= threshold
      ? `The card's photo looks like the reference photo (${vsReference.toFixed(2)})`
      : `Check the card yourself: card photos are small, so the computer can't tell (${vsReference.toFixed(2)})`;
  }
  if (info.has_reference === false) return 'No reference photo to compare the card with';
  const sim = num(info.card_vs_holder);
  if (sim === null) return '';
  return sim >= threshold
    ? `The card's photo looks like the person holding it (${sim.toFixed(2)})`
    : `Check the card yourself: card photos are small, so the computer can't tell (${sim.toFixed(2)})`;
}

export function mapIdentity(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const checks = (Array.isArray(raw.checks) ? raw.checks : []).filter(Boolean);
  const on = raw.identity_check === true;
  const ref = raw.reference && raw.reference.status === 'enrolled' ? raw.reference : null;
  const threshold = num(checks.find((c) => num(c.threshold) !== null)?.threshold) ?? 0.4;

  const starts = checks.filter((c) => c.kind === 'start');
  const clearStarts = starts.filter((c) => CLEAR.has(c.result));
  const firstStart = clearStarts[0] || null;
  const failedStarts = starts.filter((c) => c.result === 'unclear');
  const during = checks.filter((c) => c.kind === 'during');
  const counts = {
    during: during.length,
    match: during.filter((c) => c.result === 'match').length,
    mismatch: during.filter((c) => c.result === 'mismatch').length,
    unclear: during.filter((c) => c.result === 'unclear').length,
    startMismatch: clearStarts.filter((c) => c.result === 'mismatch').length,
    failedStarts: failedStarts.length,
  };

  const timeline = checks.map((c) => ({
    id: c.id,
    kind: c.kind,
    at: c.created_at,
    when: c.kind === 'during' && num(c.offset_seconds) !== null ? `${formatOffset(c.offset_seconds)} in` : 'Before the exam',
    ...labelOf(c),
    score: scoreOf(c),
    photoPath: c.photo_path || null,
  }));

  // Side by side: reference, start photo, ID card, then frames that didn't match.
  const photos = [];
  if (ref?.storage_path) photos.push({ key: 'reference', label: 'Reference photo', path: ref.storage_path, tone: 'neutral', caption: 'Added by an admin' });
  const shownStart = firstStart || starts[starts.length - 1] || null;
  if (shownStart?.photo_path) {
    photos.push({
      key: 'start',
      label: firstStart ? 'Start photo' : 'Start check (failed)',
      path: shownStart.photo_path,
      tone: shownStart.result === 'mismatch' ? 'warning' : 'neutral',
      caption: firstStart ? 'Compared with during the exam' : reasonLabel(shownStart.reason),
    });
  }
  const withCard = starts.find((c) => c.id_card_path);
  if (withCard) {
    photos.push({ key: 'id', label: 'ID card', path: withCard.id_card_path, tone: 'neutral', caption: idCardCaption(withCard.details?.id_card, threshold) });
  }
  const keptFrame = !firstStart ? during.find((c) => c.result === 'no_reference' && c.photo_path) : null;
  if (keptFrame) photos.push({ key: `frame-${keptFrame.id}`, label: 'First clear frame', path: keptFrame.photo_path, tone: 'neutral', caption: `${formatOffset(keptFrame.offset_seconds)} in` });
  during
    .filter((c) => c.result === 'mismatch' && c.photo_path)
    .slice(-3)
    .forEach((c) => photos.push({ key: `mm-${c.id}`, label: "Didn't match", path: c.photo_path, tone: 'warning', caption: `${formatOffset(c.offset_seconds)} in` }));

  const mismatches = counts.mismatch + counts.startMismatch;
  const compared = firstStart ? 'start photo' : ref ? 'reference photo' : 'first clear frame';
  let summary;
  if (!checks.length) {
    summary = on
      ? { tone: 'neutral', title: 'No identity check recorded', detail: "Neither the start check nor a check during the exam reached the face service: it may have been unreachable, or the camera was off." }
      : null;
  } else if (mismatches > 0) {
    const parts = [];
    if (counts.startMismatch) parts.push(`the start photo didn't match the ${clearStarts.find((c) => c.result === 'mismatch' && comparedWith(c) === 'start') ? 'first start photo' : 'reference photo'}`);
    if (counts.mismatch) parts.push(`${plural(counts.mismatch, 'check')} during the exam didn't match the ${compared}`);
    summary = {
      tone: 'warning',
      title: "Face didn't match",
      detail: `${parts.join('; ')}. Compare the photos yourself: light, glasses, a turned head or an old reference photo can cause this. Nothing was decided automatically.`,
    };
  } else if (!firstStart) {
    summary = {
      tone: 'warning',
      title: 'Start check not completed',
      detail: `${failedStarts.length ? `${plural(failedStarts.length, 'try', 'tries')} failed (${[...new Set(failedStarts.map((c) => reasonLabel(c.reason).toLowerCase()))].join(', ')}). ` : 'The start check was skipped. '}`
        + (counts.during ? `Checks during the exam compared with the ${compared}${counts.match ? ` and ${plural(counts.match, 'matched', 'matched')}` : ''}.` : 'No check ran during the exam.'),
    };
  } else {
    summary = {
      tone: 'success',
      title: 'Same person throughout',
      detail: `${firstStart.result === 'match' ? 'The start photo matched the reference photo' : 'Start photo taken (no reference photo)'}`
        + (counts.match ? `, and ${plural(counts.match, 'check')} during the exam matched it.` : '.')
        + (counts.unclear ? ` ${plural(counts.unclear, 'check')} saw no clear face.` : ''),
    };
  }

  const startForReference = [...clearStarts].reverse().find((c) => c.photo_path && !c.photos_deleted_at) || null;
  const paths = [...new Set(photos.map((p) => p.path).filter(Boolean))];

  return {
    on,
    any: checks.length > 0,
    summary,
    hasReference: Boolean(ref),
    photos,
    timeline,
    counts,
    startCheckId: startForReference?.id || null,
    photosDeleted: checks.some((c) => c.photos_deleted_at),
    paths,
  };
}
