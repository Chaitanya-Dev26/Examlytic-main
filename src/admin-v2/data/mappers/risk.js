/**
 * Review queue risk score (anti-cheating plan, Phase 9 step 1, agreed 5 Dec 2026).
 *
 * Input, per attempt:
 *   events      the case's events (./reviews.js mapEvents: type, duration_seconds,
 *               note, reported_by)
 *   signals     mapSignals(admin_review_cases_v2 `signals`): the attempt's
 *               Attempt insights facts (migration 20261214000100), or null on an
 *               older database (then only the events count)
 *   similarity  this attempt's pairs in Results → Similar answers
 *               (similarityByAttempt), or null
 *
 * The evidence forms 8 kinds, and each kind counts as weak, strong or near-proof:
 *   High    near-proof, or strong evidence of 2+ different kinds
 *   Medium  one strong kind, or weak evidence of 3+ kinds
 *   Low     everything else
 * Within a level: near-proof first, then more strong kinds, then more weak kinds.
 *
 * Fairness (rule 6): never counted: a shared network, a shared lab computer used
 * at another time, matching correct answers, unclear face checks, connection
 * drops and page reloads (none of them is an input here). The level only orders
 * the queue and explains it; a human decides, and students never see it.
 *
 * Pure (no React, no Supabase): tests/admin-v2-risk.test.js.
 */
import { formatSpan } from './insights.js';

export const RISK_LEVELS = {
  high: { label: 'High', tone: 'danger', rank: 0 },
  medium: { label: 'Medium', tone: 'warning', rank: 1 },
  low: { label: 'Low', tone: 'neutral', rank: 2 },
};

export const STRENGTH = {
  near: { label: 'Near-proof', rank: 0 },
  strong: { label: 'Strong', rank: 1 },
  weak: { label: 'Weak', rank: 2 },
};

/** The kinds of evidence; equally strong kinds are shown in this order. */
export const KINDS = [
  { key: 'proctor', label: 'Proctor' },
  { key: 'browser', label: 'Shared browser' },
  { key: 'answers', label: 'Similar answers' },
  { key: 'tamper', label: 'Tampering' },
  { key: 'webcam', label: 'Webcam' },
  { key: 'identity', label: 'Identity' },
  { key: 'screen', label: 'Screen' },
  { key: 'typing', label: 'Typing' },
];

/** Every alert type (utils/alerts.js) and the kind it counts toward. */
export const EVENT_KIND = {
  NO_FACE_DETECTED: 'webcam',
  MULTIPLE_FACES_DETECTED: 'webcam',
  SUSPICIOUS_OBJECT_DETECTED: 'webcam',
  LOOKING_AWAY: 'webcam',
  DETECTION_STALLED: 'webcam',
  IDENTITY_MISMATCH: 'identity',
  TAB_SWITCH: 'screen',
  FULLSCREEN_EXIT: 'screen',
  SCREEN_SHARE_STOPPED: 'screen',
  SCREEN_SHARE_DECLINED: 'screen',
  SCREEN_SHARE_PAUSED: 'screen',
  SECOND_MONITOR: 'screen',
  SCREEN_SHARE_NOT_FULL: 'screen',
  COPY_CUT_PASTE: 'typing',
  AUTOMATION_DETECTED: 'tamper',
  DEVTOOLS_OPEN: 'tamper',
  VIRTUAL_DEVICE: 'tamper',
  EXTENSION_ACTIVITY: 'tamper',
  VIRTUAL_MACHINE: 'tamper',
  UNSUPPORTED_BROWSER: 'tamper',
  PROCTOR_FLAGGED: 'proctor',
  PROCTOR_WARNING: 'proctor',
  PROCTOR_TERMINATED: 'proctor',
};

/**
 * The agreed thresholds. Flags from before Phase 2 have no duration, so for
 * them the number of flags decides.
 */
export const THRESHOLDS = {
  objectSeconds: 10, // phone / book, or another person
  objectTimes: 3,
  noFaceSeconds: 60,
  noFaceTimesUntimed: 5,
  lookingAwaySeconds: 120,
  lookingAwayTimesUntimed: 10,
  awaySeconds: 60,
  identityFlags: 2,
};

/** Shown under every explanation (fairness rule 6). */
export const NOT_COUNTED =
  'Not counted: a shared network, a shared lab computer used at another time, matching correct answers, unclear face checks, connection drops and page reloads.';

const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []);
const times = (n, one = 'time', many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const byStrength = (a, b) => STRENGTH[a.strength].rank - STRENGTH[b.strength].rank;
const clip = (text, max) => {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** ["Asha"] -> "Asha"; ["Asha", "Ravi"] -> "Asha and Ravi"; 4 people -> "Asha, Ravi and 2 others". */
export function listNames(names, total = names.length) {
  const shown = names.slice(0, 2);
  const rest = Math.max(0, total - shown.length);
  if (!shown.length) return total ? times(total, 'other student') : '';
  if (rest) return `${shown.join(', ')} and ${times(rest, 'other')}`;
  return shown.length === 2 ? `${shown[0]} and ${shown[1]}` : shown[0];
}

const listWords = (words) => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** admin_review_cases_v2 `signals` -> plain numbers and lists; null when missing (v1). */
export function mapSignals(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const typing = raw.typing && typeof raw.typing === 'object' ? raw.typing : {};
  const tamper = raw.tamper && typeof raw.tamper === 'object' ? raw.tamper : {};
  const shared = raw.shared && typeof raw.shared === 'object' ? raw.shared : {};
  return {
    available: raw.available === true,
    noTelemetry: raw.no_telemetry === true,
    awaySeconds: num(raw.away_seconds),
    pastes: num(raw.pastes),
    typing: {
      bursts: num(typing.bursts),
      dumpsAfterPause: num(typing.dumps_after_pause),
      pasteAttempts: num(typing.paste_attempts),
      robotic: num(typing.robotic),
    },
    tamper: {
      patched: strings(tamper.patched),
      workerMismatch: strings(tamper.worker_mismatch),
      blockedGaps: num(tamper.blocked_gaps),
      longestBlocked: num(tamper.longest_blocked_seconds),
    },
    deviceChanged: raw.device_changed === true,
    secondScreen: raw.second_screen === true,
    shared: { sameTime: num(shared.same_time), names: strings(shared.names) },
  };
}

/**
 * Results → Similar answers (mappers/similarity.js analyzeSimilarity) folded per
 * attempt: Map(attempt id -> { level: 'red' | 'yellow', partners: [{ name,
 * attempt_id, level }] }), red partners first. Nothing for "not enough data".
 */
export function similarityByAttempt(analysis) {
  const out = new Map();
  if (!analysis || analysis.status !== 'ok') return out;
  for (const p of Array.isArray(analysis.pairs) ? analysis.pairs : []) {
    if (p?.level !== 'red' && p?.level !== 'yellow') continue;
    for (const [me, other] of [[p.a, p.b], [p.b, p.a]]) {
      if (!me?.attempt_id) continue;
      const cur = out.get(me.attempt_id) || { level: 'yellow', partners: [] };
      if (p.level === 'red') cur.level = 'red';
      cur.partners.push({ name: other?.name || 'Student', attempt_id: other?.attempt_id || null, level: p.level });
      out.set(me.attempt_id, cur);
    }
  }
  for (const v of out.values()) v.partners.sort((x, y) => (x.level === y.level ? 0 : x.level === 'red' ? -1 : 1));
  return out;
}

function tally(events, type) {
  const list = events.filter((e) => e?.type === type);
  const timed = list.filter((e) => num(e.duration_seconds) > 0);
  return { count: list.length, timed: timed.length, seconds: timed.reduce((sum, e) => sum + num(e.duration_seconds), 0) };
}

const seen = (t) => (t.seconds > 0 ? formatSpan(t.seconds) : times(t.count));
const howOften = (t) => `${times(t.count)}${t.seconds > 0 ? `, ${formatSpan(t.seconds)} in total` : ''}.`;

/**
 * -> { level, nearProof, strongKinds, weakKinds, kinds: [{ key, label, strength,
 *      reasons: [{ strength, short, detail }] }], summary, headline }
 * kinds and reasons strongest first.
 */
export function scoreRisk({ events = [], signals = null, similarity = null } = {}) {
  const list = Array.isArray(events) ? events : [];
  const s = signals;
  const T = THRESHOLDS;
  const found = Object.fromEntries(KINDS.map((k) => [k.key, []]));
  const add = (kind, strength, short, detail = '') => found[kind].push({ strength, short, detail });
  const event = (type, kind, strength, short, detail = '') => {
    const n = tally(list, type).count;
    if (n) add(kind, strength, n > 1 ? `${short} ${times(n)}` : short, detail);
  };

  // Webcam
  const object = tally(list, 'SUSPICIOUS_OBJECT_DETECTED');
  if (object.count) {
    add('webcam', object.seconds >= T.objectSeconds || object.count >= T.objectTimes ? 'strong' : 'weak',
      `Phone or book seen ${seen(object)}`,
      `${howOften(object)} Strong from ${T.objectSeconds} s in total or ${T.objectTimes} times.`);
  }
  const person = tally(list, 'MULTIPLE_FACES_DETECTED');
  if (person.count) {
    add('webcam', person.seconds >= T.objectSeconds || person.count >= T.objectTimes ? 'strong' : 'weak',
      `Another person seen ${seen(person)}`,
      `${howOften(person)} Strong from ${T.objectSeconds} s in total or ${T.objectTimes} times.`);
  }
  const noFace = tally(list, 'NO_FACE_DETECTED');
  if (noFace.count) {
    const strong = noFace.seconds >= T.noFaceSeconds || (noFace.timed === 0 && noFace.count >= T.noFaceTimesUntimed);
    add('webcam', strong ? 'strong' : 'weak',
      noFace.seconds > 0 ? `No face for ${formatSpan(noFace.seconds)}` : `No face (${times(noFace.count, 'flag')})`,
      `${howOften(noFace)} Strong from ${formatSpan(T.noFaceSeconds)} in total.`);
  }
  const away = tally(list, 'LOOKING_AWAY');
  if (away.count) {
    const strong = away.seconds >= T.lookingAwaySeconds || (away.timed === 0 && away.count >= T.lookingAwayTimesUntimed);
    add('webcam', strong ? 'strong' : 'weak',
      away.seconds > 0 ? `Looking away ${formatSpan(away.seconds)}` : `Looking away (${times(away.count, 'flag')})`,
      `${howOften(away)} Strong from ${formatSpan(T.lookingAwaySeconds)} in total.`);
  }
  event('DETECTION_STALLED', 'webcam', 'weak', 'Camera checks paused', "The webcam checks couldn't run: camera off or frozen, or the models didn't load.");

  // Face check (Phase 8a)
  const mismatches = tally(list, 'IDENTITY_MISMATCH').count;
  if (mismatches) {
    add('identity', mismatches >= T.identityFlags ? 'strong' : 'weak',
      mismatches === 1 ? "Face didn't match once" : `Face didn't match ${times(mismatches)}`,
      'Each time means two clear mismatches in a row. Light, glasses or an old photo can cause it: compare the photos in Identity.');
  }

  // Screen
  const switches = tally(list, 'TAB_SWITCH');
  const awaySeconds = Math.max(s ? s.awaySeconds : 0, switches.seconds);
  const switchWords = times(switches.count, 'tab switch', 'tab switches');
  if (awaySeconds >= T.awaySeconds) {
    add('screen', 'strong', `Away from the exam ${formatSpan(awaySeconds)}`,
      `${switches.count ? `${switchWords}, ` : ''}${formatSpan(awaySeconds)} in total. Strong from ${formatSpan(T.awaySeconds)} in total.`);
  } else if (awaySeconds > 0 || switches.count) {
    add('screen', 'weak',
      switches.count ? `${switchWords}${awaySeconds > 0 ? ` (${formatSpan(awaySeconds)})` : ''}` : `Away ${formatSpan(awaySeconds)}`,
      `Short visits to other tabs or windows. Strong from ${formatSpan(T.awaySeconds)} in total.`);
  }
  event('SCREEN_SHARE_STOPPED', 'screen', 'strong', 'Stopped screen sharing', 'The screen share ended during the exam.');
  event('SCREEN_SHARE_DECLINED', 'screen', 'strong', 'Refused screen sharing');
  event('SECOND_MONITOR', 'screen', 'strong', 'Second monitor connected');
  event('SCREEN_SHARE_NOT_FULL', 'screen', 'strong', 'Shared only part of the screen', 'A window or tab was shared, not the whole screen.');
  event('FULLSCREEN_EXIT', 'screen', 'weak', 'Left fullscreen');
  event('SCREEN_SHARE_PAUSED', 'screen', 'weak', 'Screen share paused');
  if (s?.secondScreen && !tally(list, 'SECOND_MONITOR').count) {
    add('screen', 'weak', 'Second screen at the start', 'The computer reported more than one screen.');
  }

  // Typing (Phase 6 telemetry; per answer in the answer sheet)
  if (s?.typing.robotic) {
    add('typing', 'strong', `Machine-like typing in ${times(s.typing.robotic, 'answer')}`, 'Evenly timed keystrokes, typical of auto-typing tools.');
  }
  const pastes = Math.max(s ? s.pastes : 0, s ? s.typing.pasteAttempts : 0);
  const clipboard = tally(list, 'COPY_CUT_PASTE').count;
  if (pastes) add('typing', 'weak', `Tried to paste ${times(pastes)}`, 'Paste is blocked; the text is kept in Attempt insights.');
  else if (clipboard) add('typing', 'weak', times(clipboard, 'copy or paste attempt'), 'Copy and paste are blocked.');
  if (s?.typing.bursts) add('typing', 'weak', times(s.typing.bursts, 'fast typing burst'), '8+ characters a second for 5 s.');
  if (s?.typing.dumpsAfterPause) {
    add('typing', 'weak', `${times(s.typing.dumpsAfterPause, 'long answer')} right after a long pause`, 'A minute or more of nothing, then 150+ characters within 30 s.');
  }

  // Tampering
  if (s?.tamper.patched.length) {
    const fns = s.tamper.patched;
    add('tamper', 'strong', 'Browser functions replaced',
      `Changed: ${fns.slice(0, 4).join(', ')}${fns.length > 4 ? ` and ${fns.length - 4} more` : ''}. Usually an extension or a console script switching the checks off.`);
  }
  if (s?.tamper.blockedGaps) {
    add('tamper', 'strong', `Checks went silent for ${formatSpan(s.tamper.longestBlocked)}`,
      `The page kept sending events while the integrity checks stopped (${times(s.tamper.blockedGaps)}, the longest ${formatSpan(s.tamper.longestBlocked)}).`);
  }
  event('AUTOMATION_DETECTED', 'tamper', 'strong', 'Automation tool detected');
  event('DEVTOOLS_OPEN', 'tamper', 'strong', 'DevTools or side panel opened');
  event('VIRTUAL_DEVICE', 'tamper', 'strong', 'Virtual camera or audio', 'A virtual device can play a recording instead of the real camera.');
  event('EXTENSION_ACTIVITY', 'tamper', 'weak', 'Browser extension activity');
  event('VIRTUAL_MACHINE', 'tamper', 'weak', 'Virtual machine');
  event('UNSUPPORTED_BROWSER', 'tamper', 'weak', 'Unsupported browser');
  if (s?.tamper.workerMismatch.length) add('tamper', 'weak', 'Browser hides its real settings', 'A background check saw different settings than the page.');
  if (s?.noTelemetry) {
    add('tamper', 'weak', 'Integrity checks never reported', 'The exam page was open, but no check results arrived: blocked, or an old browser or site version.');
  }

  // Shared browser (the random per-browser id, never the hardware model)
  if (s?.shared.sameTime) {
    add('browser', 'near', `Same browser as ${listNames(s.shared.names, s.shared.sameTime)} at the same time`,
      'Both accounts were used in this browser during this exam: one person may be taking it for two accounts.');
  }
  if (s?.deviceChanged) {
    add('browser', 'weak', 'Changed device mid-exam', 'The exam was reopened in another browser or computer. A crash or a flat battery can explain it.');
  }

  // Similar answers (Phase 7)
  if (similarity?.level === 'red' || similarity?.level === 'yellow') {
    const partners = Array.isArray(similarity.partners) ? similarity.partners : [];
    const who = listNames(partners.map((p) => p.name || 'Student'), partners.length) || 'another student';
    if (similarity.level === 'red') {
      add('answers', 'near', `Very similar answers with ${who}`, 'Red in Results → Similar answers: two different strong clues, or near-proof.');
    } else {
      add('answers', 'strong', `Similar answers with ${who}`, 'Yellow in Results → Similar answers: one strong clue.');
    }
  }

  // Proctor (people)
  const reports = list.filter((e) => e?.type === 'PROCTOR_FLAGGED');
  if (reports.length) {
    const notes = reports.map((e) => e.note).filter(Boolean);
    const by = [...new Set(reports.map((e) => e.reported_by).filter(Boolean))];
    add('proctor', 'strong', reports.length > 1 ? `Reported for review ${times(reports.length)}` : 'Reported for review',
      [by.length ? `By ${listWords(by)}.` : '', notes.length ? `“${clip(notes[0], 140)}”${notes.length > 1 ? ` and ${times(notes.length - 1, 'more note')}.` : ''}` : 'No note.']
        .filter(Boolean)
        .join(' '));
  }
  event('PROCTOR_TERMINATED', 'proctor', 'strong', 'Exam ended by a proctor');
  event('PROCTOR_WARNING', 'proctor', 'weak', 'Warning sent');

  const kinds = KINDS.map(({ key, label }) => {
    const reasons = found[key].sort(byStrength);
    return reasons.length ? { key, label, strength: reasons[0].strength, reasons } : null;
  })
    .filter(Boolean)
    .sort(byStrength);

  const nearProof = kinds.some((k) => k.strength === 'near');
  const strong = kinds.filter((k) => k.strength !== 'weak');
  const strongKinds = strong.length;
  const weakKinds = kinds.length - strongKinds;
  const level = nearProof || strongKinds >= 2 ? 'high' : strongKinds === 1 || weakKinds >= 3 ? 'medium' : 'low';

  const lower = (k) => k.label.toLowerCase();
  let headline;
  if (nearProof) headline = `${kinds[0].reasons[0].short}: close to proof on its own.`;
  else if (strongKinds >= 2) headline = `Strong evidence of ${strongKinds} different kinds: ${listWords(strong.map(lower))}.`;
  else if (strongKinds === 1) headline = `Strong evidence of one kind (${lower(strong[0])}). High needs a second, independent kind.`;
  else if (weakKinds >= 3) headline = `Weak signs of ${weakKinds} different kinds: ${listWords(kinds.map(lower))}.`;
  else if (weakKinds) headline = `Only weak signs (${listWords(kinds.map(lower))}).`;
  else headline = 'Nothing here counts toward the level.';

  return {
    level,
    nearProof,
    strongKinds,
    weakKinds,
    kinds,
    summary: kinds.slice(0, 2).map((k) => k.reasons[0].short).join(' · '),
    headline,
  };
}

/** Queue order within the pending cases: level, near-proof, strong kinds, weak kinds. */
export function compareRisk(a, b) {
  return (
    RISK_LEVELS[a.level].rank - RISK_LEVELS[b.level].rank ||
    Number(b.nearProof) - Number(a.nearProof) ||
    b.strongKinds - a.strongKinds ||
    b.weakKinds - a.weakKinds
  );
}
