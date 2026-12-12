/**
 * Device check page (Phase 2c): turns what the page measured into the rows
 * the student sees and whether Continue is allowed. Pure; tested in
 * tests/student-device-check.test.js.
 *
 * Row status: 'idle' (waiting for the student) | 'checking' | 'pass' | 'warn'
 * (allowed, noted for the teacher) | 'fail' (must be fixed).
 *
 * The checks the teacher sets (second screen, virtual camera, automation,
 * virtual machine) still run and still decide Continue, but the student only
 * sees one when it fails and the exam requires it (owner's decision,
 * 11 Dec 2026). Noted-only results go to the teacher, not on this page.
 */
import { DEVICE_CHECKS, evaluateChecks } from '../../services/proctoring/checks.js';

export const SLOW_MS = 1500;

const PASS_TEXT = {
  second_monitor: 'One screen found',
  virtual_camera: 'Real camera and microphone',
  automation: 'No automation tools found',
  virtual_machine: 'Running on a real computer',
};

const TEACHER_KEYS = ['second_monitor', 'virtual_camera', 'automation', 'virtual_machine'];

function modeOf(policy, key) {
  return policy?.[key] === 'block' ? 'required' : 'noted';
}

function fromEvaluation(status, key, passText) {
  if (status === 'pass') return { status: 'pass', detail: passText };
  if (status === 'block') return { status: 'fail', detail: DEVICE_CHECKS[key].fix };
  return { status: 'warn', detail: `You can continue; your teacher will see a note. ${DEVICE_CHECKS[key].fix}` };
}

function cameraRow(camera) {
  if (camera.status === 'pass') {
    const size = camera.width && camera.height ? ` · ${camera.width} × ${camera.height}` : '';
    return { status: 'pass', detail: `${camera.label || 'Camera'}${size}`, metric: camera.height ? `${camera.height}p` : '' };
  }
  if (camera.status === 'fail') {
    return {
      status: 'fail',
      detail: 'Camera access is blocked. Click the camera icon in the address bar, choose Allow, then Check again.',
    };
  }
  return { status: 'checking', detail: 'Asking for permission…' };
}

function micRow(mic) {
  if (mic.status === 'pass') {
    return {
      status: 'pass',
      detail: `${mic.label || 'Microphone'} · ${mic.heard ? 'we can hear you' : 'say something to test it'}`,
      metric: mic.heard ? 'Hearing you' : '',
    };
  }
  if (mic.status === 'fail') {
    return {
      status: 'fail',
      detail: 'Microphone access is blocked. Click the camera icon in the address bar, allow the microphone, then Check again.',
    };
  }
  return { status: 'checking', detail: 'Checking…' };
}

function screenRow(screen, shareEval) {
  if (screen.status === 'checking') return { status: 'checking', detail: 'Waiting for you to pick a screen…' };
  if (screen.status === 'cancelled') {
    return { status: 'fail', detail: 'Screen sharing was cancelled or not allowed. Click Share screen to try again.' };
  }
  if (screen.status === 'shared') {
    if (shareEval.status === 'pass') {
      return { status: 'pass', detail: screen.whole ? 'Entire screen shared' : 'Screen sharing works' };
    }
    if (shareEval.status === 'block') {
      return { status: 'fail', detail: 'You shared a window or a tab. This exam needs your entire screen: click Share again and pick "Entire screen".' };
    }
    return { status: 'warn', detail: 'Only part of your screen was shared. You can continue; your teacher will see a note.' };
  }
  return { status: 'idle', detail: 'Click Share screen, pick "Entire screen", then Share.' };
}

function connectionRow(connection) {
  if (connection.status === 'ok') {
    return { status: 'pass', detail: `Connected · the server replied in ${connection.ms} ms`, metric: `${connection.ms} ms` };
  }
  if (connection.status === 'slow') {
    return { status: 'warn', detail: `Slow connection (${connection.ms} ms). The exam still works; your answers save as you go.` };
  }
  if (connection.status === 'offline') {
    return { status: 'warn', detail: "We couldn't reach the server. Check your internet connection, then Check again." };
  }
  return { status: 'checking', detail: 'Measuring…' };
}

/** "Chrome 131" from a user agent string ('' when not Chrome or Edge). */
export function browserVersion(ua = '') {
  const s = String(ua);
  const edge = /Edg\/(\d+)/.exec(s); // Edge also says "Chrome/", so check it first
  if (edge) return `Edge ${edge[1]}`;
  const chrome = /Chrome\/(\d+)/.exec(s);
  return chrome ? `Chrome ${chrome[1]}` : '';
}

/**
 * Average brightness of the camera picture (0-255) -> the "Lighting" reading.
 * Only a hint for the student: it never blocks and is not saved.
 */
export function lightingFrom(avg) {
  const v = Number(avg);
  if (!Number.isFinite(v)) return null;
  const level = Math.max(0.05, Math.min(1, v / 200));
  if (v < 55) return { label: 'Too dark', tone: 'warning', level, tip: 'Turn on a light in front of you.' };
  if (v > 215) return { label: 'Very bright', tone: 'warning', level: 1, tip: 'Move away from bright light behind or beside you.' };
  return { label: 'Good', tone: 'success', level, tip: '' };
}

/**
 * -> { rows, hiddenRows, canContinue, reason, done, total }
 * rows: what the student sees (the 5 basic checks, plus any required teacher
 * check that failed); hiddenRows: the other teacher checks, still counted for Continue.
 * camera: { status, label, width, height }   mic: { status, label, heard }
 * screen: { status: 'idle'|'checking'|'shared'|'cancelled', whole }
 * connection: { status: 'checking'|'ok'|'slow'|'offline', ms }
 * env: runEnvironmentChecks() result, or null while running
 * ua: navigator.userAgent, for the browser tile's "Chrome 131"
 */
export function buildDeviceRows({ camera, mic, screen, connection, env, policy, ua = '' }) {
  const envDone = env !== null && env !== undefined;
  const evaluation = evaluateChecks(
    { ...(env || {}), share_surface: { ok: screen.status === 'shared' ? screen.whole : null } },
    policy
  );
  const browserName = env?.browser?.detail?.name || 'Your browser';

  const basic = [
    {
      key: 'browser',
      title: 'Browser',
      mode: modeOf(policy, 'browser'),
      ...(envDone
        ? { ...fromEvaluation(evaluation.checks.browser.status, 'browser', `${browserName} on a computer`), metric: browserVersion(ua) || (env?.browser?.detail?.name ?? '') }
        : { status: 'checking', detail: 'Checking…' }),
    },
    { key: 'connection', title: 'Connection', mode: 'info', ...connectionRow(connection) },
    { key: 'camera', title: 'Camera', mode: 'required', ...cameraRow(camera) },
    { key: 'mic', title: 'Microphone', mode: 'required', ...micRow(mic) },
    { key: 'screen', title: 'Screen sharing', mode: 'required', wide: true, ...screenRow(screen, evaluation.checks.share_surface) },
  ];

  const teacher = TEACHER_KEYS.map((key) => ({
    key,
    title: DEVICE_CHECKS[key].label,
    mode: modeOf(policy, key),
    wide: true,
    ...(envDone
      ? fromEvaluation(evaluation.checks[key].status, key, PASS_TEXT[key])
      : { status: 'checking', detail: 'Checking…' }),
  }));
  const shownTeacher = teacher.filter((r) => r.status === 'fail');
  const rows = [...basic, ...shownTeacher];
  const hiddenRows = teacher.filter((r) => r.status !== 'fail');

  const all = [...rows, ...hiddenRows];
  const pending = all.filter((r) => r.status === 'checking' || r.status === 'idle');
  const failed = all.filter((r) => r.status === 'fail');
  const canContinue = pending.length === 0 && failed.length === 0;

  let reason = 'Everything looks good. You can continue.';
  if (failed.length) reason = `Fix "${failed[0].title}" to continue.`;
  else if (pending.some((r) => r.key === 'screen' && r.status === 'idle')) reason = 'Share your screen to finish the check.';
  else if (pending.length) reason = 'Running checks…';
  else if (rows.some((r) => r.status === 'warn')) reason = 'You can continue. Anything marked in yellow is noted for your teacher.';

  // The ring and bar count what the student can see.
  const done = rows.filter((r) => r.status !== 'checking' && r.status !== 'idle').length;
  const passed = rows.filter((r) => r.status === 'pass' || r.status === 'warn').length;
  return { rows, hiddenRows, canContinue, reason, done, passed, total: rows.length };
}
