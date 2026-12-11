/**
 * admin_attempt_logs_v1 JSON (migration 20261211000100) -> the "Logs" drawer:
 *
 *   { attempt, identity: rows[], categories: [{ key, label, count }],
 *     entries: [{ id, at, offset, category, severity, title, summary,
 *                 fields: [{ label, value }], raw }] }
 *
 * Every record kept for the attempt becomes one entry, oldest first: browser
 * events, webcam flags, device snapshots, 15 s checks, answer times, proctor
 * messages, consent, wrong exam codes, review and grading.
 *
 * Pure (no React, no Supabase): tests/admin-v2-attempt-logs.test.js.
 */
import { alertInfo } from '../../utils/alerts.js';
import { browserLabel, formatSpan, osLabel, text } from './insights.js';

export const LOG_CATEGORIES = [
  { key: 'exam', label: 'Exam' },
  { key: 'browser', label: 'Browser' },
  { key: 'webcam', label: 'Webcam' },
  { key: 'answers', label: 'Answers' },
  { key: 'proctor', label: 'Proctor' },
  { key: 'device', label: 'Device' },
  { key: 'checks', label: '15 s checks' },
  { key: 'system', label: 'Other' },
];

const EXAM_TYPES = /^(EXAM_|RECORDING_|SCREEN_SHARE_STARTED|SCREEN_SHARE_RESUMED|ENVIRONMENT_|BACK_NAVIGATION)/;
const WEBCAM_TYPES = /^(PROCTOR_EPISODE_ENDED|DETECTION_STALLED|NO_FACE|MULTIPLE_FACES|SUSPICIOUS_OBJECT|LOOKING_AWAY|FACE_)/;
const PROCTOR_TYPES = /^(PROCTOR_(?!EPISODE)|ADMIN_|INCIDENT)/;
const HIDDEN_FIELDS = new Set(['exam_id', 'user_agent', 'client_timestamp', 'message']);

const time = (iso) => {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
};

/** "TAB_SWITCH" / "tab_switch" -> "Tab switch". */
export function humanize(type) {
  const words = String(type || '').toLowerCase().replace(/[_:]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Event';
}

/** 0 -> "+00:00", 133 -> "+02:13", 3725 -> "+1:02:05", -5 -> "−00:05" (before the start). */
export function formatOffset(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '';
  const sign = seconds < 0 ? '−' : '+';
  const s = Math.round(Math.abs(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${sign}${h}:${String(m).padStart(2, '0')}:${ss}` : `${sign}${String(m).padStart(2, '0')}:${ss}`;
}

const fieldLabel = (key) => humanize(key);

function fieldValue(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** An event_details / metadata object -> [{ label, value }], first level only. */
export function detailFields(details) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return [];
  return Object.entries(details)
    .filter(([k]) => !HIDDEN_FIELDS.has(k))
    .map(([k, v]) => ({ label: fieldLabel(k), value: fieldValue(v) }));
}

const keysOf = (d) =>
  [d.ctrlKey && 'Ctrl', d.metaKey && 'Cmd', d.altKey && 'Alt', d.shiftKey && 'Shift', d.key && !/^(Control|Meta|Alt|Shift)$/.test(d.key) ? d.key : null]
    .filter(Boolean)
    .join(' + ') || d.key || '';

const objectsOf = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((o) => o && typeof o === 'object')
    .map((o) => `${text(o.class) || text(o.label) || 'object'}${Number.isFinite(o.score) ? ` (${Math.round(o.score * 100)}%)` : ''}`)
    .join(', ');

/** One short sentence for the common event types; '' when the title says it all. */
function summaryOf(type, d, qName) {
  const t = String(type || '').toUpperCase();
  switch (t) {
    case 'TAB_SWITCH':
    case 'WINDOW_BLUR':
      return d.kind === 'window' ? 'Left the exam window (another app or window).' : d.kind === 'tab' ? 'Switched to another browser tab.' : text(d.message);
    case 'WINDOW_FOCUS':
      return Number.isFinite(Number(d.away_ms)) ? `Came back after ${formatSpan(Number(d.away_ms) / 1000)}.` : 'Came back to the exam.';
    case 'KEYBOARD_SHORTCUT':
      return keysOf(d) ? `Pressed ${keysOf(d)}.` : '';
    case 'COPY_CUT_PASTE':
      return `${humanize(d.type || 'copy / paste')}${d.pasted_length ? ` of ${d.pasted_length} characters` : ''}${d.pasted_text ? `: “${String(d.pasted_text).slice(0, 120)}${String(d.pasted_text).length > 120 ? '…' : ''}”` : ''}.`;
    case 'PROCTOR_EPISODE_ENDED': {
      const ms = Number(d.duration_ms);
      return `${humanize(d.flag_type || 'flag')}${Number.isFinite(ms) ? ` lasted ${formatSpan(ms / 1000)}` : ' ended'}${d.details?.objects ? ` · ${objectsOf(d.details.objects)}` : ''}.`;
    }
    case 'SUSPICIOUS_OBJECT_DETECTED':
      return d.objects ? `Seen: ${objectsOf(d.objects)}.` : '';
    case 'LOOKING_AWAY':
      return [d.direction && `Direction: ${String(d.direction).toLowerCase()}`, d.source && `from ${d.source}`].filter(Boolean).join(', ');
    case 'EXAM_SUBMITTED':
      return [Number.isFinite(Number(d.score)) ? `Score ${d.score}%` : null, d.reason ? `reason: ${humanize(d.reason).toLowerCase()}` : null].filter(Boolean).join(' · ');
    case 'EXAM_ENDED':
      return d.reason ? `Reason: ${humanize(d.reason).toLowerCase()}.` : '';
    case 'SCREEN_SHARE_STARTED':
      return d.display_surface ? `Sharing: ${d.display_surface === 'monitor' ? 'whole screen' : d.display_surface}${d.width ? ` (${d.width} × ${d.height})` : ''}.` : '';
    case 'ENVIRONMENT_CHECKED': {
      const checks = d.checks && typeof d.checks === 'object' ? Object.entries(d.checks) : [];
      const bad = checks.filter(([, c]) => c?.status && c.status !== 'pass').map(([k, c]) => `${humanize(k).toLowerCase()} (${c.status})`);
      return checks.length ? (bad.length ? `Problems: ${bad.join(', ')}.` : `All ${checks.length} checks passed.`) : '';
    }
    case 'EXTENSION_ACTIVITY':
      return d.kind ? `${humanize(d.kind)}${d.tag ? ` <${d.tag}>` : ''}.` : '';
    default:
      if (d.q && qName) return qName(d.q);
      return typeof d.message === 'string' ? d.message : '';
  }
}

function categoryOf(type, fromFlags) {
  const t = String(type || '').toUpperCase();
  if (fromFlags) return t === 'PROCTOR_FLAGGED' ? 'proctor' : 'webcam';
  if (WEBCAM_TYPES.test(t)) return 'webcam';
  if (PROCTOR_TYPES.test(t)) return 'proctor';
  if (EXAM_TYPES.test(t)) return 'exam';
  return 'browser';
}

function severityOf(type) {
  const t = String(type || '').toUpperCase();
  const known = alertInfo(t);
  if (known.label !== t) return known.severity;
  if (t === 'WINDOW_BLUR' || t === 'KEYBOARD_SHORTCUT' || t === 'RIGHT_CLICK' || t === 'MOUSE_LEAVE') return 'neutral';
  return 'neutral';
}

const TITLES = { PROCTOR_EPISODE_ENDED: 'Webcam flag ended', WINDOW_FOCUS: 'Back on the exam', WINDOW_BLUR: 'Left the exam window' };

function titleOf(type) {
  const t = String(type || '').toUpperCase();
  if (TITLES[t]) return TITLES[t];
  const known = alertInfo(t);
  return known.label !== t ? known.label : humanize(t);
}

const uniq = (xs) => [...new Set(xs.filter((x) => x !== null && x !== undefined && x !== ''))];

/** Identity & network card: public IP, private IP (never available), browser, device… */
function identityRows(data, snapshots) {
  const latest = snapshots.length ? snapshots[snapshots.length - 1].payload || {} : {};
  const ips = uniq([...(data.telemetry || []).map((t) => t.ip), ...(data.consents || []).map((c) => c.ip)]);
  const deviceIds = uniq(snapshots.map((s) => s.payload?.device_id));
  const scr = latest.screen && typeof latest.screen === 'object' ? latest.screen : {};
  const media = Array.isArray(latest.media_devices) ? latest.media_devices : [];
  const names = (kind) => uniq(media.filter((m) => m?.kind === kind).map((m) => text(m.label))).join(', ');
  const perms = latest.permissions && typeof latest.permissions === 'object'
    ? Object.entries(latest.permissions).map(([k, v]) => `${k}: ${v ?? '—'}`).join(' · ')
    : '';
  const conn = latest.connection && typeof latest.connection === 'object' ? [latest.connection.type, latest.connection.downlink && `${latest.connection.downlink} Mbps`, latest.connection.rtt && `${latest.connection.rtt} ms`].filter(Boolean).join(' · ') : '';
  const has = snapshots.length > 0;
  return [
    { label: ips.length > 1 ? 'Public IPs' : 'Public IP', value: ips.join(', ') || '—', mono: true, note: ips.length > 1 ? 'More than one: the network changed during the exam (e.g. Wi-Fi → hotspot).' : 'The address the internet sees. Shared by everyone on the same Wi-Fi or hotspot.' },
    { label: 'Private IP', value: 'Not available', note: 'Browsers never reveal the local network address (like 192.168.x.x), so no website can record it.' },
    { label: deviceIds.length > 1 ? 'Browser IDs' : 'Browser ID', value: deviceIds.join(', ') || '—', mono: true, note: 'A random id kept in this browser; tells computers apart on the same Wi-Fi.' },
    { label: 'Browser', value: has ? browserLabel(latest) : '—' },
    { label: 'System', value: has ? osLabel(latest) : '—' },
    { label: 'Screen', value: [scr.width && scr.height ? `${scr.width} × ${scr.height}` : null, scr.pixel_ratio ? `${scr.pixel_ratio}x` : null, scr.is_extended === true ? 'more than one screen' : scr.is_extended === false ? 'one screen' : null].filter(Boolean).join(' · ') || '—' },
    { label: 'Graphics', value: latest.gpu ? String(latest.gpu).replace(/^ANGLE \((.*)\)$/, '$1') : '—' },
    { label: 'Hardware', value: [latest.cpu_cores && `${latest.cpu_cores} CPU cores`, latest.memory_gb && `${latest.memory_gb} GB+ memory`, latest.touch_points ? `touch (${latest.touch_points})` : null].filter(Boolean).join(' · ') || '—' },
    { label: 'Time zone & language', value: [text(latest.timezone), Array.isArray(latest.languages) ? latest.languages.map(text).filter(Boolean).join(', ') : text(latest.languages)].filter(Boolean).join(' · ') || '—' },
    { label: 'Connection', value: conn || '—' },
    { label: 'Cameras', value: names('videoinput') || '—' },
    { label: 'Microphones', value: names('audioinput') || '—' },
    { label: 'Permissions', value: perms || '—' },
    { label: 'User agent', value: text(latest.user_agent) || text((data.telemetry || []).find((t) => t?.user_agent)?.user_agent) || '—', mono: true },
  ];
}

export function mapAttemptLogs(data) {
  const d = data || {};
  const a = d.attempt || {};
  const start = time(a.started_at) ?? time(a.created_at);
  const qIndex = new Map((Array.isArray(d.questions) ? d.questions : []).map((q) => [String(q.id), q.index]));
  const qName = (id) => (qIndex.has(String(id)) ? `Q${qIndex.get(String(id)) + 1}` : String(id));
  const entries = [];
  const push = (e) => {
    const at = time(e.at);
    entries.push({ ...e, atMs: at, offset: at !== null && start !== null ? (at - start) / 1000 : null });
  };

  for (const l of Array.isArray(d.logs) ? d.logs : []) {
    const details = l.details && typeof l.details === 'object' ? l.details : {};
    push({
      id: `log-${l.id}`, at: l.at, category: categoryOf(l.type), severity: severityOf(l.type),
      title: titleOf(l.type), type: l.type, summary: summaryOf(l.type, details, qName), fields: detailFields(details), raw: l,
    });
  }
  for (const f of Array.isArray(d.flags) ? d.flags : []) {
    const details = f.details && typeof f.details === 'object' ? f.details : {};
    push({
      id: `flag-${f.id}`, at: f.at, category: categoryOf(f.type, true), severity: alertInfo(f.type).severity || 'warning',
      title: titleOf(f.type), type: f.type, summary: summaryOf(f.type, details, qName), fields: detailFields(details), raw: f,
    });
  }

  const telemetry = Array.isArray(d.telemetry) ? d.telemetry : [];
  const snapshots = telemetry.filter((t) => t.kind === 'snapshot');
  for (const t of telemetry) {
    const p = t.payload && typeof t.payload === 'object' ? t.payload : {};
    if (t.kind === 'snapshot') {
      push({
        id: `tel-${t.id}`, at: t.at, category: 'device', severity: 'neutral', title: 'Page opened: device check', type: 'DEVICE_SNAPSHOT',
        summary: [browserLabel(p), osLabel(p), t.ip ? `public IP ${t.ip}` : null, p.device_id ? `browser ID ${String(p.device_id).slice(0, 8)}` : null].filter(Boolean).join(' · '),
        fields: [
          { label: 'Public IP', value: t.ip || '—' },
          { label: 'Page load', value: t.session || '—' },
          ...detailFields({ ...p, media_devices: undefined, client_hints: undefined }).filter((x) => x.value !== '—'),
        ],
        raw: t,
      });
      continue;
    }
    const patched = Array.isArray(p.tamper?.patched) ? p.tamper.patched : [];
    const blockers = Array.isArray(p.blockers) ? p.blockers : [];
    const state = [p.focused === false ? 'not focused' : 'focused', p.hidden ? 'tab hidden' : null, p.fullscreen === false ? 'not fullscreen' : p.fullscreen ? 'fullscreen' : null].filter(Boolean);
    push({
      id: `tel-${t.id}`, at: t.at, category: 'checks', severity: patched.length ? 'danger' : blockers.length ? 'warning' : 'neutral',
      title: `Check #${t.seq}`, type: 'TICK',
      summary: [state.join(', '), blockers.length ? `locked: ${blockers.join(', ')}` : null, patched.length ? `replaced functions: ${patched.join(', ')}` : null, t.ip ? `IP ${t.ip}` : null].filter(Boolean).join(' · '),
      fields: [
        { label: 'Public IP', value: t.ip || '—' },
        { label: 'Page load', value: t.session || '—' },
        { label: 'Sent by the computer at', value: t.client_at || '—' },
        { label: 'Typing (questions)', value: p.typing && typeof p.typing === 'object' ? String(Object.keys(p.typing).length) : '0' },
      ],
      raw: t,
    });
    const received = time(t.at);
    for (const [i, e] of (Array.isArray(p.answers) ? p.answers : []).entries()) {
      const ago = Number(e?.ago_ms);
      if (received === null || !Number.isFinite(ago)) continue;
      push({
        id: `ans-${t.id}-${i}`, at: new Date(received - ago).toISOString(), category: 'answers', severity: 'neutral',
        title: e.kind === 'write' ? `Started writing ${qName(e.q)}` : `Picked ${e.value ?? '—'} on ${qName(e.q)}`, type: 'ANSWER',
        summary: e.kind === 'write' && Number.isFinite(Number(e.length)) ? `${e.length} ${Number(e.length) === 1 ? 'character' : 'characters'} at that moment.` : '',
        fields: [{ label: 'Question id', value: String(e.q) }], raw: e,
      });
    }
  }

  for (const m of Array.isArray(d.messages) ? d.messages : []) {
    push({
      id: `msg-${m.id}`, at: m.at, category: 'proctor', severity: m.kind === 'end' || m.kind === 'terminate' ? 'danger' : 'warning',
      title: `Proctor ${humanize(m.kind || 'message').toLowerCase()}${m.by ? ` from ${m.by}` : ''}`, type: 'PROCTOR_MESSAGE',
      summary: m.body || '', fields: [{ label: 'Read by student', value: m.read_at || 'Not read' }], raw: m,
    });
  }
  for (const [i, c] of (Array.isArray(d.consents) ? d.consents : []).entries()) {
    push({
      id: `consent-${i}`, at: c.at, category: 'system', severity: 'neutral', title: `Consent accepted (version ${c.version})`, type: 'CONSENT',
      summary: c.ip ? `From public IP ${c.ip}.` : '', fields: [{ label: 'Public IP', value: c.ip || '—' }, { label: 'User agent', value: c.user_agent || '—' }], raw: c,
    });
  }
  for (const [i, c] of (Array.isArray(d.code_misses) ? d.code_misses : []).entries()) {
    push({ id: `code-${i}`, at: c.at, category: 'system', severity: 'warning', title: 'Wrong exam code typed', type: 'CODE_MISS', summary: `Typed “${c.code}”.`, fields: [], raw: c });
  }
  if (d.result) {
    const r = d.result;
    push({
      id: 'result', at: r.graded_at || r.updated_at || r.created_at, category: 'system', severity: 'neutral', title: 'Marks recorded', type: 'RESULT',
      summary: [r.marks_total !== null && r.marks_total !== undefined ? `${r.marks_obtained ?? 0} / ${r.marks_total} marks` : null, r.score_pct !== null && r.score_pct !== undefined ? `${r.score_pct}%` : null, r.grading_status ? humanize(r.grading_status).toLowerCase() : null].filter(Boolean).join(' · '),
      fields: detailFields(r), raw: r,
    });
  }
  if (d.review) {
    const r = d.review;
    push({
      id: 'review', at: r.decided_at || r.updated_at, category: 'proctor', severity: r.status === 'cheating' ? 'danger' : r.status === 'suspicious' ? 'warning' : 'neutral',
      title: `Review: ${humanize(r.status).toLowerCase()}${r.by ? ` by ${r.by}` : ''}`, type: 'REVIEW', summary: r.note || '', fields: detailFields(r), raw: r,
    });
  }

  entries.sort((x, y) => (x.atMs ?? Infinity) - (y.atMs ?? Infinity) || String(x.id).localeCompare(String(y.id)));
  const counts = new Map();
  for (const e of entries) counts.set(e.category, (counts.get(e.category) || 0) + 1);

  return {
    attempt: a,
    identity: identityRows(d, snapshots),
    categories: LOG_CATEGORIES.map((c) => ({ ...c, count: counts.get(c.key) || 0 })),
    entries,
  };
}

/** Filter entries by categories (Set of keys) and a search text over title / summary / fields. */
export function filterLogEntries(entries, categories, search = '') {
  const q = String(search || '').trim().toLowerCase();
  return (Array.isArray(entries) ? entries : []).filter((e) => {
    if (categories && !categories.has(e.category)) return false;
    if (!q) return true;
    return [e.title, e.summary, e.type, ...e.fields.map((f) => `${f.label} ${f.value}`)].join(' ').toLowerCase().includes(q);
  });
}
