/**
 * admin_attempt_summary_v1 JSON (migration 20261208000100) + the attempt's
 * paste logs -> what the "Attempt insights" panel shows:
 *
 *   { available, stats[5], signals[], pastes[], device: { rows[], cameras[],
 *     mics[] }, links[], flaggedLinks, consent }
 *
 * Pure (no React, no Supabase) so tests/admin-v2-insights-mappers.test.js can
 * run it in Node. Severity words match utils/alerts: danger | warning | neutral.
 */

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/**
 * The snapshot fields come from the student's browser and can have any shape.
 * Only text and numbers are shown; anything else is left out, so a crafted
 * value can never break the panel.
 */
export const text = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const RANK = { danger: 0, warning: 1, neutral: 2 };

/** 12.5 -> "12.5 s", 95 -> "1 min 35 s", 3720 -> "1 h 2 min". */
export function formatSpan(seconds) {
  const s = num(seconds);
  if (s <= 0) return '0 s';
  if (s < 60) return `${Math.round(s * 10) / 10} s`;
  const r = Math.round(s);
  if (r < 3600) return r % 60 ? `${Math.floor(r / 60)} min ${r % 60} s` : `${r / 60} min`;
  return `${Math.floor(r / 3600)} h ${Math.floor((r % 3600) / 60)} min`;
}

const clockTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "LOOKING_AWAY:Left" -> "Looking away (left)", "CELL_PHONE" -> "Cell phone". */
export function flagName(type) {
  const [base, dir] = String(type || '').split(':');
  const words = base.toLowerCase().replace(/_/g, ' ');
  const name = words.charAt(0).toUpperCase() + words.slice(1);
  return dir ? `${name} (${dir.toLowerCase()})` : name;
}

/** "Google Chrome 131" from client hints, else from the user agent. */
export function browserLabel(snapshot) {
  const brands = snapshot?.client_hints?.fullVersionList;
  if (Array.isArray(brands)) {
    const real = brands.find((b) => text(b?.brand) && !/not.?a.?brand|chromium/i.test(text(b.brand)))
      || brands.find((b) => /chromium/i.test(text(b?.brand)));
    if (real) return `${text(real.brand)} ${text(real.version).split('.')[0]}`.trim();
  }
  const ua = text(snapshot?.user_agent);
  const m = ua.match(/Edg\/(\d+)/) ? ['Microsoft Edge', ua.match(/Edg\/(\d+)/)[1]]
    : ua.match(/OPR\/(\d+)/) ? ['Opera', ua.match(/OPR\/(\d+)/)[1]]
    : ua.match(/Firefox\/(\d+)/) ? ['Firefox', ua.match(/Firefox\/(\d+)/)[1]]
    : ua.match(/Chrome\/(\d+)/) ? ['Google Chrome', ua.match(/Chrome\/(\d+)/)[1]]
    : ua.match(/Version\/(\d+).*Safari/) ? ['Safari', ua.match(/Version\/(\d+).*Safari/)[1]]
    : null;
  return m ? `${m[0]} ${m[1]}` : ua ? 'Unknown browser' : '—';
}

/** "Windows 11", "macOS 15", "Linux" from client hints, else from the user agent. */
export function osLabel(snapshot) {
  const platform = text(snapshot?.client_hints?.platform);
  if (platform) {
    const major = num(text(snapshot.client_hints.platformVersion).split('.')[0]);
    if (/windows/i.test(platform)) return major >= 13 ? 'Windows 11' : major > 0 ? 'Windows 10' : 'Windows';
    if (/mac/i.test(platform)) return major > 0 ? `macOS ${major}` : 'macOS';
    return platform;
  }
  const ua = text(snapshot?.user_agent);
  if (/Windows/.test(ua)) return 'Windows';
  if (/Mac OS X/.test(ua)) return 'macOS';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Android/.test(ua)) return 'Android';
  if (/Linux/.test(ua)) return 'Linux';
  return text(snapshot?.platform) || '—';
}

const WORKER_FIELD = { ua: 'browser name', cores: 'CPU cores', lang: 'language', tz: 'timezone', platform: 'platform' };

function deviceRows(snap, device) {
  if (!snap) return [];
  const scr = isObject(snap.screen) ? snap.screen : {};
  const screens = scr.is_extended === true ? 'more than one screen' : scr.is_extended === false ? 'one screen' : null;
  const ips = Array.isArray(device?.ips) ? device.ips : [];
  const ids = Array.isArray(device?.device_ids) ? device.device_ids : [];
  const hw = [num(snap.cpu_cores) ? `${num(snap.cpu_cores)} cores` : null, num(snap.memory_gb) ? `${num(snap.memory_gb)} GB+ memory` : null]
    .filter(Boolean)
    .join(' · ');
  return [
    { label: 'Browser', value: browserLabel(snap) },
    { label: 'System', value: osLabel(snap) },
    {
      label: 'Screen',
      value: [num(scr.width) && num(scr.height) ? `${num(scr.width)} × ${num(scr.height)}` : null, screens].filter(Boolean).join(' · ') || '—',
      tone: scr.is_extended === true ? 'warning' : undefined,
    },
    { label: 'Graphics', value: text(snap.gpu).replace(/^ANGLE \((.*)\)$/, '$1') || '—' },
    { label: 'Hardware', value: hw || '—' },
    { label: 'Time zone', value: [text(snap.timezone), Array.isArray(snap.languages) ? text(snap.languages[0]) : ''].filter(Boolean).join(' · ') || '—' },
    { label: ips.length > 1 ? 'IP addresses' : 'IP address', value: ips.join(', ') || '—', mono: true },
    {
      label: 'Device ID',
      value: ids.map((id) => String(id).slice(0, 8)).join(', ') || '—',
      mono: true,
      tone: ids.length > 1 ? 'warning' : undefined,
    },
  ];
}

/** Up to this many students on one IP are named (a hotspot); more is a campus network. */
export const SMALL_NETWORK = 5;

const listNames = (names) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * Other students on the same browser or network, by the fairness rule
 * (docs/proctoring/ANTI-CHEATING-PLAN.md, rule 6):
 *   - same browser, same exam, at the same time  -> danger (two accounts
 *     used from one browser during the exam)
 *   - same browser at another time, or in another exam (a shared lab
 *     computer)                                   -> neutral context
 *   - same network (campus Wi-Fi, a hotspot)      -> always neutral context
 * Neutral rows never count as a concern.
 *
 * Reads shared_devices / network (migration 20261209000100). An older summary
 * only has `links` without times, so its device links stay neutral too.
 * -> [{ key, severity, title, detail, student_id? }], danger first.
 */
export function mapConnections(summary) {
  const s = summary || {};
  const rows = [];

  if (Array.isArray(s.shared_devices) || s.network) {
    const byStudent = new Map();
    for (const d of Array.isArray(s.shared_devices) ? s.shared_devices : []) {
      if (!d?.student_id) continue;
      const cur = byStudent.get(d.student_id) || { name: d.user_name || 'Student', live: false, sameExam: null, other: null };
      if (d.same_exam && d.same_time) cur.live = true;
      else if (d.same_exam) cur.sameExam = cur.sameExam || d;
      else cur.other = cur.other || d;
      byStudent.set(d.student_id, cur);
    }
    for (const [id, c] of byStudent) {
      if (c.live) {
        rows.push({
          key: `dev-${id}`, student_id: id, severity: 'danger',
          title: `Same browser at the same time as ${c.name}`,
          detail: 'Both accounts were used in this browser during this exam.',
        });
      } else if (c.sameExam) {
        const when = [clockTime(c.sameExam.from), clockTime(c.sameExam.to)].filter(Boolean).join('–');
        rows.push({
          key: `dev-${id}`, student_id: id, severity: 'neutral',
          title: `Same browser as ${c.name}, at another time`,
          detail: `${c.name} used it in this exam${when ? ` (${when})` : ''}, not at the same time. Usually a shared or lab computer.`,
        });
      } else if (c.other) {
        rows.push({
          key: `dev-${id}`, student_id: id, severity: 'neutral',
          title: `Same browser as ${c.name}`,
          detail: `Used in ${c.other.exam_title ? `“${c.other.exam_title}”` : 'another exam'}. Usually a shared or lab computer.`,
        });
      }
    }
    const extra = num(s.shared_devices_total) - byStudent.size;
    if (extra > 0) {
      rows.push({ key: 'dev-more', severity: 'neutral', title: `${plural(extra, 'more student')} used this browser`, detail: 'In other exams or at other times.' });
    }

    for (const n of Array.isArray(s.network?.ips) ? s.network.ips : []) {
      const others = num(n?.others);
      if (!others) continue;
      const names = (Array.isArray(n.students) ? n.students : []).map((x) => x?.user_name || 'Student');
      rows.push({
        key: `ip-${n.ip}`, severity: 'neutral',
        title: others <= SMALL_NETWORK && names.length
          ? `Same network as ${listNames(names)}`
          : `Shared network with ${plural(others, 'other student')} in this exam`,
        detail: 'Campus Wi-Fi and hotspots are shared, so this is not a concern on its own.',
      });
    }
  } else {
    // Older summary (before migration 20261209000100): no times, so nothing is red.
    const byStudent = new Map();
    for (const l of Array.isArray(s.links) ? s.links : []) {
      if (!l?.student_id) continue;
      const cur = byStudent.get(l.student_id) || { name: l.user_name || 'Student', device: false, ip: false, same_exam: false };
      if (l.via === 'device') cur.device = true;
      if (l.via === 'ip') cur.ip = true;
      if (l.same_exam) cur.same_exam = true;
      byStudent.set(l.student_id, cur);
    }
    for (const [id, c] of byStudent) {
      rows.push({
        key: `old-${id}`, student_id: id, severity: 'neutral',
        title: c.device ? `Same browser as ${c.name}` : `Same network as ${c.name}`,
        detail: c.device
          ? `In ${c.same_exam ? 'this exam' : 'another exam'}; times weren't recorded.`
          : 'Campus Wi-Fi and hotspots are shared, so this is not a concern on its own.',
      });
    }
  }
  return rows.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}

/** Paste logs (exam_logs rows) -> [{ id, at, length, text }]. */
export function mapPastes(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => (r?.event_details?.type || 'paste') === 'paste')
    .map((r) => ({
      id: r.id,
      at: r.created_at,
      length: num(r.event_details?.pasted_length),
      text: typeof r.event_details?.pasted_text === 'string' ? r.event_details.pasted_text : '',
    }));
}

export function mapAttemptInsights(summary, pasteRows = []) {
  const s = summary || {};
  const tamper = s.tamper || {};
  const typing = s.typing || {};
  const device = s.device || {};
  const snap = device.latest || null;
  const counts = s.counts || {};
  const gaps = Array.isArray(tamper.gaps) ? tamper.gaps : [];
  const blocked = gaps.filter((g) => g?.alive_during);
  const lost = gaps.filter((g) => !g?.alive_during);
  const patched = Array.isArray(tamper.patched) ? tamper.patched : [];
  const mismatch = Array.isArray(tamper.worker_mismatch) ? tamper.worker_mismatch : [];
  const robotic = Array.isArray(typing.robotic_questions) ? typing.robotic_questions : [];
  const pastes = mapPastes(pasteRows);
  const links = mapConnections(s);

  const episodes = Object.values(s.episodes || {});
  const webcamSeconds = episodes.reduce((n, e) => n + num(e?.total_seconds), 0);
  const webcamCount = episodes.reduce((n, e) => n + num(e?.count), 0);
  const away = num(s.away_seconds);
  const switches = num(counts.TAB_SWITCH);
  const pasteCount = Math.max(num(s.pastes), num(typing.paste_attempts), pastes.length);
  const typingFlags = num(typing.bursts) + num(typing.dumps_after_pause) + robotic.length;
  const longestBlocked = blocked.reduce((m, g) => Math.max(m, num(g.seconds)), 0);

  const stats = [
    {
      key: 'away',
      label: 'Time away',
      // A switch without a measured return (closed laptop, crash): not timed.
      value: away > 0 ? formatSpan(away) : switches ? 'Not timed' : 'None',
      hint: switches ? plural(switches, 'tab switch', 'tab switches') : 'Stayed on the exam',
      tone: away >= 60 ? 'danger' : away > 0 || switches ? 'warning' : 'success',
    },
    {
      key: 'webcam',
      label: 'Webcam flags',
      value: webcamSeconds > 0 ? formatSpan(webcamSeconds) : 'None',
      hint: webcamCount ? plural(webcamCount, 'episode') : 'Nothing seen',
      tone: webcamSeconds >= 30 ? 'danger' : webcamCount ? 'warning' : 'success',
    },
    {
      key: 'paste',
      label: 'Paste attempts',
      value: String(pasteCount),
      hint: pasteCount ? 'Blocked, text kept' : 'None',
      tone: pasteCount ? 'warning' : 'success',
    },
    {
      key: 'typing',
      label: 'Typing flags',
      value: String(typingFlags),
      hint: robotic.length ? 'Machine-like typing' : typingFlags ? 'Bursts or text dumps' : 'Natural typing',
      tone: robotic.length ? 'danger' : typingFlags ? 'warning' : 'success',
    },
    {
      key: 'blocked',
      label: 'Checks blocked',
      value: String(blocked.length),
      hint: blocked.length ? `Longest ${formatSpan(longestBlocked)}` : 'Checks ran throughout',
      tone: blocked.length ? 'danger' : 'success',
    },
  ];

  const signals = [];
  const add = (severity, title, detail) => signals.push({ id: `${signals.length}`, severity, title, detail });
  if (patched.length) {
    add('danger', 'Browser functions were replaced', `Something changed ${patched.slice(0, 4).join(', ')}${patched.length > 4 ? ` and ${patched.length - 4} more` : ''}. Usually an extension or a console script switching the checks off.`);
  }
  for (const g of blocked) {
    add('danger', `Checks went silent for ${formatSpan(g.seconds)}`, `From ${clockTime(g.from)}: the page kept sending events, but the integrity checks stopped.`);
  }
  for (const l of links.filter((x) => x.severity === 'danger')) {
    add('danger', l.title, `${l.detail} One person may be taking the exam for two accounts.`);
  }
  if (robotic.length) {
    add('danger', 'Machine-like typing', `Evenly timed keystrokes in ${plural(robotic.length, 'answer')}, typical of auto-typing tools.`);
  }
  if (webcamCount) {
    const top = Object.entries(s.episodes || {})
      .sort((a, b) => num(b[1]?.total_seconds) - num(a[1]?.total_seconds))
      .slice(0, 3)
      .map(([type, e]) => `${flagName(type)} ×${num(e?.count)}`);
    add(webcamSeconds >= 30 ? 'danger' : 'warning', `Webcam flags for ${formatSpan(webcamSeconds)}`, `${top.join(', ')}${Object.keys(s.episodes || {}).length > 3 ? ', …' : ''}.`);
  }
  if (away > 0 || switches) {
    add(away >= 60 ? 'danger' : 'warning', away > 0 ? `Away from the exam for ${formatSpan(away)}` : 'Left the exam tab',
      `${plural(switches, 'tab or window switch', 'tab or window switches')}.`);
  }
  if (device.device_changed) add('warning', 'Changed device mid-exam', 'The exam was reopened in a different browser or computer.');
  if (mismatch.length) {
    add('warning', 'Browser hides its real settings', `A background check saw a different ${mismatch.map((k) => (Object.hasOwn(WORKER_FIELD, k) ? WORKER_FIELD[k] : text(k))).filter(Boolean).join(', ')} than the page.`);
  }
  if (num(typing.dumps_after_pause)) {
    add('warning', 'Long answer right after a long pause', `${plural(num(typing.dumps_after_pause), 'time')}: a minute or more of nothing, then 150+ characters within 30 s.`);
  }
  if (num(typing.bursts)) {
    add('warning', 'Very fast typing bursts', `${plural(num(typing.bursts), 'burst')} of 8+ characters a second for 5 s.`);
  }
  if (snap?.screen?.is_extended === true) add('warning', 'Second screen connected', 'The computer reported more than one screen at the start.');
  if (lost.length) {
    add('neutral', `Connection dropped ${plural(lost.length, 'time')}`, `Nothing arrived for ${lost.map((g) => formatSpan(g.seconds)).join(', ')}, likely the network.`);
  }
  if (num(tamper.page_loads) > 1) add('neutral', `Page opened ${num(tamper.page_loads)} times`, 'The student refreshed or reopened the exam.');
  signals.sort((a, b) => RANK[a.severity] - RANK[b.severity]);

  const devices = Array.isArray(device.media_devices) ? device.media_devices : [];
  const names = (kind) => [...new Set(devices.filter((d) => d?.kind === kind).map((d) => text(d.label)).filter(Boolean))];

  return {
    available: Boolean(snap) || num(tamper.ticks) > 0,
    stats,
    signals,
    concerns: signals.filter((x) => x.severity !== 'neutral').length,
    pastes,
    device: { rows: deviceRows(snap, device), cameras: names('videoinput'), mics: names('audioinput') },
    links,
    flaggedLinks: links.filter((l) => l.severity === 'danger').length,
    consent: s.consent?.version ? { version: s.consent.version, at: s.consent.accepted_at } : null,
  };
}
