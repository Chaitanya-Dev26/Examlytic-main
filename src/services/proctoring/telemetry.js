/**
 * Exam telemetry (build plan Phase 6): what is collected for the reviewer,
 * besides the camera and the browser events.
 *
 *   - deviceSnapshot()      once at the start: browser, screens, GPU, CPU /
 *                           memory hints, timezone, languages, media devices,
 *                           permissions, a persistent device id
 *   - createTypingTracker() per question: keys, inserted / deleted chars, time
 *                           on the question, fast bursts, machine-like typing
 *   - describeSelection()   what a blocked copy would have taken (Phase 7)
 *   - createAnswerTimeline() when each answer was picked or changed (Phase 7)
 *   - tamperSignals()       browser functions the exam relies on that were
 *                           replaced (an extension or a console script turning
 *                           the checks off)
 *
 * Sent with every heartbeat tick (record_attempt_telemetry_v1, migration
 * 20261208000100). If the ticks stop while the page still sends other events,
 * the reviewer sees a "checks blocked" gap.
 *
 * The pure parts take plain values so tests/proctoring-telemetry.test.js runs
 * them in Node. Nothing here may throw into the exam page.
 */

/** Shown on the intro page; saved with the consent. Bump when the list changes. */
export const CONSENT_VERSION = '2026-12-04.3';
export const CONSENT_ITEMS = [
  'Your camera, microphone and screen are watched and recorded during the exam.',
  'Your device is checked: browser, screens, camera and microphone names, and your IP address.',
  'How you answer is recorded: when you pick or change each answer, typing speed and pauses, text you try to copy or paste, and time per question.',
  'Leaving the exam (other tabs, apps, DevTools) and attempts to switch these checks off are recorded.',
  'A proctor reviews this information; nothing is decided automatically.',
];

const DEVICE_ID_KEY = 'examlytic.deviceId.v1';

/** A random id kept in this browser, so the same device is recognised across accounts. */
export function getDeviceId(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try {
    const existing = storage?.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    storage?.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return null;
  }
}

/** Short stable hash (FNV-1a, hex). */
export function hashText(text) {
  let h = 0x811c9dc5;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/* ---------------------------------------------------------------- typing */

/**
 * 2 (4 Dec 2026): a pause is time ON the question with no typing (from
 * arriving at it, so staring at a new question for minutes counts, but
 * skipping one and coming back later does not); a held-down key is not fast
 * or machine-like typing; peak_5s and the details of each dump are kept.
 */
export const TYPING_VERSION = 2;
const BURST_WINDOW_MS = 5000;
const BURST_CHARS = 40; // > 8 characters a second for 5 s: faster than composing
const ROBOTIC_MIN_INTERVALS = 30;
const ROBOTIC_MAX_CV = 0.15; // people type unevenly (CV ~0.5+); auto-typers don't
const PAUSE_MS = 60000;
const DUMP_WINDOW_MS = 30000;
const DUMP_AFTER_PAUSE_CHARS = 150; // a long pause, then a lot of text at once
const MAX_DUMPS_KEPT = 5;

/**
 * Per-question typing statistics.
 *   question(id, now)   the student moved to a question (time on question;
 *                       the pause clock starts)
 *   input({ questionId, inputType, length, at, repeat })   one InputEvent;
 *                       repeat = auto-repeat of a held-down key
 *   summary(now)  -> { [questionId]: { v, keys, inserted, deleted,
 *                     pasted_blocked, time_ms, longest_pause_ms, bursts,
 *                     peak_5s, dumps_after_pause, dumps: [{ pause_ms, chars }],
 *                     robotic } }
 */
export function createTypingTracker() {
  const qs = new Map();
  let current = null; // { id, since }

  const get = (id) => {
    if (!qs.has(id)) {
      qs.set(id, {
        keys: 0,
        inserted: 0,
        deleted: 0,
        pasted_blocked: 0,
        time_ms: 0,
        longest_pause_ms: 0,
        bursts: 0,
        peak_5s: 0,
        dumps_after_pause: 0,
        robotic: false,
        // internal
        idleFrom: null, // start of the current stretch on this question with no typing
        lastAt: null, // last input in this visit (gaps between keys)
        recent: [], // [at, chars] inside BURST_WINDOW_MS
        inBurst: false,
        intervals: [],
        dump: null, // { at, pause_ms, chars, counted } during the 30 s after a long pause
        dumps: [], // the dumps counted
      });
    }
    return qs.get(id);
  };

  const totals = (q, timeMs) => ({
    v: TYPING_VERSION,
    keys: q.keys,
    inserted: q.inserted,
    deleted: q.deleted,
    pasted_blocked: q.pasted_blocked,
    time_ms: timeMs,
    longest_pause_ms: q.longest_pause_ms,
    bursts: q.bursts,
    peak_5s: q.peak_5s,
    dumps_after_pause: q.dumps_after_pause,
    dumps: q.dumps.map((d) => ({ pause_ms: Math.round(d.pause_ms), chars: d.chars })),
    robotic: q.robotic,
  });

  return {
    question(id, now) {
      if (current && current.id !== id) get(current.id).time_ms += Math.max(0, now - current.since);
      if (!current || current.id !== id) {
        current = { id, since: now };
        // A new visit: the pause clock starts now, and the time since the
        // last visit is not a gap between keys.
        const q = get(id);
        q.idleFrom = now;
        q.lastAt = null;
      }
    },

    input({ questionId, inputType = 'insertText', length = 0, at, repeat = false }) {
      if (!questionId) return;
      const q = get(questionId);
      const isDelete = /^delete/.test(inputType);
      q.keys += 1;
      if (inputType === 'insertFromPaste' || inputType === 'insertFromDrop') {
        q.pasted_blocked += 1;
        return;
      }
      if (isDelete) q.deleted += Math.max(1, length);
      else q.inserted += length;

      // Pause: time on this question with no typing.
      if (q.idleFrom !== null) {
        const idle = at - q.idleFrom;
        if (idle > q.longest_pause_ms) q.longest_pause_ms = idle;
        if (idle >= PAUSE_MS) q.dump = { at, pause_ms: idle, chars: 0, counted: false };
      }
      q.idleFrom = at;

      // Gaps between real key presses in this visit.
      if (q.lastAt !== null && !isDelete && !repeat) {
        const gap = at - q.lastAt;
        if (gap > 0 && gap < 2000) {
          q.intervals.push(gap);
          if (q.intervals.length > 200) q.intervals.shift();
        }
      }
      q.lastAt = at;

      if (!isDelete && !repeat) {
        // Fast bursts: chars in the last 5 s.
        q.recent.push([at, length]);
        while (q.recent.length && at - q.recent[0][0] > BURST_WINDOW_MS) q.recent.shift();
        const inWindow = q.recent.reduce((n, [, c]) => n + c, 0);
        if (inWindow > q.peak_5s) q.peak_5s = inWindow;
        if (inWindow >= BURST_CHARS && !q.inBurst) {
          q.inBurst = true;
          q.bursts += 1;
        } else if (inWindow < BURST_CHARS / 2) {
          q.inBurst = false;
        }
        // A lot of text in the 30 s after a long pause.
        if (q.dump && at - q.dump.at <= DUMP_WINDOW_MS) {
          q.dump.chars += length;
          if (q.dump.chars >= DUMP_AFTER_PAUSE_CHARS && !q.dump.counted) {
            q.dump.counted = true;
            q.dumps_after_pause += 1;
            if (q.dumps.length < MAX_DUMPS_KEPT) q.dumps.push(q.dump); // keeps counting to the end of its 30 s
          }
        }
      }

      // Machine-like: very even gaps between keys.
      if (q.intervals.length >= ROBOTIC_MIN_INTERVALS) {
        const xs = q.intervals.slice(-ROBOTIC_MIN_INTERVALS);
        const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
        const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
        if (mean > 0 && sd / mean < ROBOTIC_MAX_CV) q.robotic = true;
      }
    },

    summary(now) {
      const out = {};
      for (const [id, q] of qs) {
        out[id] = totals(q, q.time_ms + (current?.id === id ? Math.max(0, now - current.since) : 0));
      }
      return out;
    },
  };
}

/**
 * What a blocked copy / cut would have taken (Phase 7 step 5): the selected
 * text and where it was. 'answer' = the student's answer box, 'field' = another
 * box they type in (notes), 'page' = the exam's own text (question, options).
 * Plain values in, so it runs in Node.
 */
export function describeSelection(active, pageSelection = '') {
  let from = 'page';
  let text = String(pageSelection || '');
  if (active && typeof active.selectionStart === 'number' && typeof active.value === 'string') {
    from = active.dataset?.answerBox ? 'answer' : 'field';
    text = active.value.slice(active.selectionStart, active.selectionEnd ?? active.selectionStart);
  }
  return { selected_from: from, selected_length: text.length, selected_text: text.slice(0, 500) };
}

/* ------------------------------------------------------- answer timing */

const WRITE_SPELL_GAP_MS = 30000; // typing again after 30 s quiet = a new spell
const MAX_PENDING = 400;

/**
 * When each answer was picked or changed (build plan Phase 7, step 2), for
 * the group-cheating check: two students answering the same questions within
 * seconds of each other, again and again, even though their question orders
 * differ.
 *
 *   choose(questionId, value, at)   an MCQ option was picked (the option's own
 *                                   letter, so shuffling doesn't matter)
 *   write(questionId, length, at)   a written answer changed; only the start of
 *                                   each typing spell is kept (no text)
 *   pending(now) -> { upTo, events: [{ q, kind, value?, length?, ago_ms }] }
 *   ack(upTo)    the tick with these events was saved; drop them
 *
 * Events stay until a tick carrying them is saved, so a failed tick resends
 * them with the next one. ago_ms is measured on this computer at send time;
 * the server turns it into a time with the tick's received_at, so a wrong
 * clock on the student's computer doesn't matter.
 */
export function createAnswerTimeline() {
  let events = []; // { id, q, kind, value?, length?, at }
  let nextId = 1;
  const lastWrite = new Map(); // questionId -> at

  const push = (e) => {
    events.push({ id: nextId++, ...e });
    if (events.length > MAX_PENDING) events = events.slice(-MAX_PENDING);
  };

  return {
    choose(questionId, value, at) {
      if (!questionId) return;
      push({ q: String(questionId), kind: 'choose', value: value == null ? null : String(value).slice(0, 8), at });
    },

    write(questionId, length, at) {
      if (!questionId) return;
      const last = lastWrite.get(questionId);
      lastWrite.set(questionId, at);
      if (last !== undefined && at - last < WRITE_SPELL_GAP_MS) return;
      push({ q: String(questionId), kind: 'write', length: Math.max(0, Number(length) || 0), at });
    },

    pending(now) {
      return {
        upTo: events.length ? events[events.length - 1].id : 0,
        events: events.map(({ q, kind, value, length, at }) => ({
          q,
          kind,
          ...(kind === 'choose' ? { value } : { length }),
          ago_ms: Math.max(0, Math.round(now - at)),
        })),
      };
    },

    ack(upTo) {
      if (upTo > 0) events = events.filter((e) => e.id > upTo);
    },
  };
}

/* ---------------------------------------------------------------- tamper */

const isNative = (fn, toString) => {
  try {
    return typeof fn === 'function' && /\{\s*\[native code\]\s*\}\s*$/.test(toString.call(fn));
  } catch {
    return false;
  }
};

/**
 * Browser functions the exam's checks rely on that are no longer the
 * browser's own (replaced by an extension or a console script).
 * `win` is window (or a test double). -> { patched: [names], checked: n }
 */
export function tamperSignals(win) {
  const patched = [];
  if (!win) return { patched, checked: 0 };
  const fnToString = win.Function?.prototype?.toString;
  if (!fnToString) return { patched: ['Function.prototype.toString'], checked: 1 };
  // toString itself must be native, or every other answer can be faked.
  if (!isNative(fnToString, fnToString)) patched.push('Function.prototype.toString');

  const proto = (ctor) => win[ctor]?.prototype;
  const getter = (obj, prop) => {
    try {
      return Object.getOwnPropertyDescriptor(obj, prop)?.get;
    } catch {
      return undefined;
    }
  };
  const checks = [
    ['Date.now', win.Date?.now],
    ['performance.now', win.performance && Object.getPrototypeOf(win.performance)?.now],
    ['setTimeout', win.setTimeout],
    ['setInterval', win.setInterval],
    ['requestAnimationFrame', win.requestAnimationFrame],
    ['fetch', win.fetch],
    ['XMLHttpRequest.send', proto('XMLHttpRequest')?.send],
    ['EventTarget.addEventListener', proto('EventTarget')?.addEventListener],
    ['Document.hasFocus', proto('Document')?.hasFocus],
    ['Document.hidden', getter(proto('Document'), 'hidden')],
    ['Document.visibilityState', getter(proto('Document'), 'visibilityState')],
    ['Document.fullscreenElement', getter(proto('Document'), 'fullscreenElement')],
    ['MediaDevices.getUserMedia', proto('MediaDevices')?.getUserMedia],
    ['MediaDevices.getDisplayMedia', proto('MediaDevices')?.getDisplayMedia],
    ['MediaDevices.enumerateDevices', proto('MediaDevices')?.enumerateDevices],
    ['Navigator.webdriver', getter(proto('Navigator'), 'webdriver')],
  ];
  let checked = 1;
  for (const [name, fn] of checks) {
    if (fn === undefined) continue; // not in this browser
    checked += 1;
    if (!isNative(fn, fnToString)) patched.push(name);
  }
  // Values set directly on the object hide the real getters.
  const doc = win.document;
  if (doc) {
    for (const prop of ['hidden', 'visibilityState', 'hasFocus']) {
      checked += 1;
      if (Object.prototype.hasOwnProperty.call(doc, prop)) patched.push(`document.${prop} (own)`);
    }
  }
  return { patched, checked };
}

/* -------------------------------------------------------------- snapshot */

async function safe(fn, fallback = null) {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/** The same values read inside a Web Worker: spoofing extensions usually patch only the page. */
function workerValues(timeoutMs = 1500) {
  return new Promise((resolve) => {
    let worker = null;
    let url = null;
    const done = (v) => {
      try {
        worker?.terminate();
        if (url) URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
      resolve(v);
    };
    try {
      const src = `postMessage({ua: navigator.userAgent, cores: navigator.hardwareConcurrency, lang: navigator.language, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, platform: navigator.platform})`;
      url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = (e) => done(e.data);
      worker.onerror = () => done(null);
      setTimeout(() => done(null), timeoutMs);
    } catch {
      done(null);
    }
  });
}

/** Page vs worker values -> the names that differ. */
export function workerMismatch(page, worker) {
  if (!page || !worker) return [];
  return ['ua', 'cores', 'lang', 'tz', 'platform'].filter((k) => worker[k] !== undefined && page[k] !== worker[k]);
}

/** Everything about the device, once at the start. Browser only; never throws. */
export async function deviceSnapshot({ webglRenderer } = {}) {
  const nav = navigator;
  const scr = window.screen || {};
  const tz = safe(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const hints = await safe(
    () => nav.userAgentData?.getHighEntropyValues?.(['platform', 'platformVersion', 'architecture', 'model', 'fullVersionList', 'bitness']),
  );
  const devices = await safe(async () =>
    ((await nav.mediaDevices?.enumerateDevices?.()) || []).map((d) => ({
      kind: d.kind,
      label: String(d.label || '').slice(0, 120),
      id: d.deviceId ? hashText(d.deviceId) : null,
    })),
  [],
  );
  const permission = async (name) => safe(async () => (await nav.permissions.query({ name })).state);
  const page = {
    ua: nav.userAgent,
    cores: nav.hardwareConcurrency,
    lang: nav.language,
    tz: await tz,
    platform: nav.platform,
  };
  const worker = await workerValues();

  return {
    device_id: getDeviceId(),
    user_agent: nav.userAgent,
    client_hints: hints,
    platform: nav.platform,
    languages: nav.languages ? [...nav.languages] : [nav.language],
    timezone: page.tz,
    tz_offset_min: new Date().getTimezoneOffset(),
    cpu_cores: nav.hardwareConcurrency ?? null,
    memory_gb: nav.deviceMemory ?? null,
    touch_points: nav.maxTouchPoints ?? 0,
    screen: {
      width: scr.width, height: scr.height, avail_width: scr.availWidth, avail_height: scr.availHeight,
      color_depth: scr.colorDepth, pixel_ratio: window.devicePixelRatio, is_extended: typeof scr.isExtended === 'boolean' ? scr.isExtended : null,
    },
    window: { inner: [window.innerWidth, window.innerHeight], outer: [window.outerWidth, window.outerHeight] },
    gpu: webglRenderer ? String(webglRenderer()).slice(0, 200) : null,
    connection: nav.connection ? { type: nav.connection.effectiveType, downlink: nav.connection.downlink, rtt: nav.connection.rtt } : null,
    media_devices: devices,
    permissions: {
      camera: await permission('camera'),
      microphone: await permission('microphone'),
      notifications: await permission('notifications'),
    },
    cookies: nav.cookieEnabled,
    do_not_track: nav.doNotTrack ?? null,
    worker_mismatch: workerMismatch(page, worker),
    collector: hashText(tamperSignals.toString() + createTypingTracker.toString()),
  };
}
