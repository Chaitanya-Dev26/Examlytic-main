/**
 * Answer saving for the exam page: "save on the computer first, then send to
 * the server reliably" (agreed with the user on 2026-12-13).
 *
 * 1. Every change is written to localStorage at once (survives a refresh, a
 *    crash, a closed tab, a power cut on the same computer).
 * 2. The server save follows a moment later: 0.3 s after a click, 1.5 s after
 *    typing stops. One save at a time, always the newest version, so an older
 *    copy can never overwrite a newer one.
 * 3. A failed save retries after 2, 5, 10, then every 30 s, and at once when
 *    the internet comes back (online()).
 * 4. Background saves stop shortly before the deadline: the server marks the
 *    attempt expired if a save arrives after it, while the final submit has a
 *    1-minute grace and carries every answer anyway.
 *
 * Pure: storage, timers, clock and the save call are passed in, so
 * tests/answer-sync.test.js runs it with fakes. Never throws.
 */

export const QUICK_MS = 300;        // after choosing an option
export const TYPING_MS = 1500;      // after typing stops
export const RETRY_MS = [2000, 5000, 10000, 30000];
export const STALE_MS = 120000;     // "not saved for 2 min"
export const DEADLINE_MARGIN_MS = 10000;

export const storageKey = (attemptId) => `examlytic_answers_${attemptId}`;

/** The copy kept on this computer, or null. */
export function readLocal(storage, attemptId) {
  if (!storage || !attemptId) return null;
  try {
    const v = JSON.parse(storage.getItem(storageKey(attemptId)) || 'null');
    if (!v || typeof v !== 'object' || !v.answers || typeof v.answers !== 'object') return null;
    return {
      answers: v.answers,
      version: Number(v.version) || 0,
      syncedVersion: Number(v.syncedVersion) || 0,
      updatedAt: Number(v.updatedAt) || 0,
    };
  } catch {
    return null;
  }
}

function writeLocal(storage, attemptId, data) {
  if (!storage || !attemptId) return;
  try {
    storage.setItem(storageKey(attemptId), JSON.stringify(data));
  } catch {
    // storage full or blocked: the server save still runs
  }
}

/**
 * After a refresh: the server's answers plus anything this computer has that
 * the server never got. Returns { answers, restored } where restored is how
 * many answers came from this computer (0 = nothing to restore).
 */
export function restoreAnswers(serverAnswers, local) {
  const server = serverAnswers && typeof serverAnswers === 'object' ? serverAnswers : {};
  if (!local || local.version <= local.syncedVersion) return { answers: { ...server }, restored: 0 };
  let restored = 0;
  for (const [k, v] of Object.entries(local.answers)) {
    // Count real answers only: blank entries for unanswered questions aren't "restored".
    const blank = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    if (!blank && server[k] !== v) restored += 1;
  }
  return { answers: { ...server, ...local.answers }, restored };
}

/**
 * The saver for one attempt.
 * deps: { attemptId, save(answers) -> Promise<{ ok, fatal? }>, storage,
 *         now(), setTimer(fn, ms), clearTimer(id), deadlineAt() -> ms|null,
 *         onStatus(status) }
 * status: { state: 'saved'|'saving'|'retrying'|'stale'|'deadline'|'closed', pending, lastSavedAt }
 */
export function createAnswerSync(deps) {
  const {
    attemptId,
    save,
    storage = null,
    now = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
    deadlineAt = () => null,
    onStatus = () => {},
  } = deps;

  const local = readLocal(storage, attemptId);
  let answers = local ? { ...local.answers } : {};
  let version = local ? local.version : 0;
  let syncedVersion = local ? local.syncedVersion : 0;
  let inFlight = false;
  let timer = null;
  let failures = 0;
  let failingSince = null;
  let lastSavedAt = null;
  let stopped = false;
  let closed = false;
  let lastState = null;

  const persist = () => writeLocal(storage, attemptId, { answers, version, syncedVersion, updatedAt: now() });

  const pastDeadline = () => {
    const d = deadlineAt();
    return d != null && now() >= d - DEADLINE_MARGIN_MS;
  };

  function report() {
    const pending = version > syncedVersion;
    let state = 'saved';
    if (closed) state = 'closed';
    else if (pending && pastDeadline()) state = 'deadline';
    else if (pending && failingSince != null && now() - failingSince >= STALE_MS) state = 'stale';
    else if (pending && failures > 0) state = 'retrying';
    else if (pending || inFlight) state = 'saving';
    const key = `${state}|${pending}|${lastSavedAt}`;
    if (key === lastState) return;
    lastState = key;
    onStatus({ state, pending, lastSavedAt });
  }

  function schedule(ms) {
    if (stopped || closed) return;
    if (timer != null) clearTimer(timer);
    timer = setTimer(() => { timer = null; void send(); }, ms);
  }

  async function send() {
    if (stopped || closed || inFlight) return;
    if (version <= syncedVersion) { report(); return; }
    if (pastDeadline()) { report(); return; }
    inFlight = true;
    const sending = version;
    report();
    let result;
    try {
      result = await save({ ...answers });
    } catch {
      result = { ok: false };
    }
    inFlight = false;
    if (result?.ok) {
      syncedVersion = Math.max(syncedVersion, sending);
      failures = 0;
      failingSince = null;
      lastSavedAt = now();
      persist();
      if (version > syncedVersion) schedule(0); // changed while saving: send the newest
    } else if (result?.fatal) {
      closed = true; // attempt closed or not ours: retrying can't help
    } else {
      if (failingSince == null) failingSince = now();
      const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
      failures += 1;
      schedule(wait);
    }
    report();
  }

  return {
    /** All answers as this saver knows them. */
    get answers() { return { ...answers }; },
    /** A change: kept on this computer now, sent to the server soon. typing: the 1.5 s wait. */
    change(next, { typing = false } = {}) {
      if (stopped || closed) return;
      answers = { ...next };
      version += 1;
      persist();
      schedule(typing ? TYPING_MS : QUICK_MS);
      report();
    },
    /** Send now if anything is waiting (leaving the page, back online). */
    flush() {
      if (timer != null) { clearTimer(timer); timer = null; }
      return send();
    },
    /** The internet is back: retry at once. */
    online() {
      if (version > syncedVersion) { failures = 0; schedule(0); }
    },
    /** Re-evaluate the status (call every few seconds for "stale" and "deadline"). */
    tick() { report(); },
    /** Submitting: no more background saves (the submit carries the answers). */
    stop() {
      stopped = true;
      if (timer != null) { clearTimer(timer); timer = null; }
    },
    /** Submit failed: background saves resume. */
    resume() {
      stopped = false;
      if (version > syncedVersion) schedule(0);
    },
    /** Submitted: delete the copy on this computer. */
    clear() {
      stopped = true;
      if (timer != null) { clearTimer(timer); timer = null; }
      try { storage?.removeItem(storageKey(attemptId)); } catch { /* ignore */ }
    },
    /** True when this computer has changes the server hasn't confirmed. */
    get pending() { return version > syncedVersion; },
  };
}

/** Rough work (notes, drawing) is kept on this computer only and never marked. */
export const roughKey = (attemptId, kind) => `examlytic_${kind}_${attemptId}`;

/**
 * What the save status says, from the saver's status and whether the browser
 * is online. tone: 'ok' | 'busy' | 'warn' | 'bad'.
 */
export function saveStatusText(status, online = true) {
  // short: the one-word label for narrow windows (the full text is its title).
  const state = status?.state || 'saved';
  if (state === 'closed') return { tone: 'bad', text: 'Answers can no longer be saved', short: 'Not saving' };
  if (state === 'deadline') return { tone: 'warn', text: 'Time is nearly up: your answers go in with the submit', short: 'Saving' };
  if (state === 'stale') return { tone: 'bad', text: "Not saved for 2 min. Don't close this page", short: 'Not saved' };
  if (state === 'retrying' || (!online && status?.pending)) {
    return online ? { tone: 'warn', text: 'Trying to save…', short: 'Retrying' } : { tone: 'warn', text: 'Offline · will save when back', short: 'Offline' };
  }
  if (state === 'saving') return { tone: 'busy', text: 'Saving…', short: 'Saving' };
  return { tone: 'ok', text: 'All answers saved', short: 'Saved' };
}
