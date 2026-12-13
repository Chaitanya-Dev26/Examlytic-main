import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createAnswerSync, readLocal, restoreAnswers, saveStatusText, storageKey,
  QUICK_MS, TYPING_MS, RETRY_MS, STALE_MS, DEADLINE_MARGIN_MS,
} from '../src/services/answerSync.js';

// ---- fakes: clock + timers, storage, a controllable server ----
function harness({ deadline = null, local = null } = {}) {
  let t = 1_000_000;
  let timers = [];
  let seq = 0;
  const store = new Map();
  if (local) store.set(storageKey('A1'), JSON.stringify(local));
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  const calls = [];      // what the server was sent, in order
  let replies = [];      // queued replies: 'ok' | 'fail' | 'fatal' | a pending promise
  const statuses = [];
  const save = (answers) => {
    calls.push(answers);
    const r = replies.length ? replies.shift() : 'ok';
    if (r instanceof Promise) return r;
    return Promise.resolve(r === 'ok' ? { ok: true } : r === 'fatal' ? { ok: false, fatal: true } : { ok: false });
  };
  const sync = createAnswerSync({
    attemptId: 'A1',
    save,
    storage,
    now: () => t,
    setTimer: (fn, ms) => { const id = ++seq; timers.push({ id, fn, at: t + ms }); return id; },
    clearTimer: (id) => { timers = timers.filter((x) => x.id !== id); },
    deadlineAt: () => deadline,
    onStatus: (s) => statuses.push(s.state),
  });
  const settle = () => new Promise((r) => setImmediate(r));
  async function advance(ms) {
    const end = t + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers.shift();
      t = next.at;
      next.fn();
      await settle();
    }
    t = end;
    await settle();
  }
  return {
    sync, calls, statuses, storage, advance, settle,
    reply: (...r) => { replies.push(...r); },
    local: () => readLocal(storage, 'A1'),
    setNow: (v) => { t = v; },
    get now() { return t; },
  };
}

describe('answer saving: on this computer first', () => {
  it('a change is stored locally at once, before any server call', () => {
    const h = harness();
    h.sync.change({ q1: 'B' });
    assert.deepEqual(h.local().answers, { q1: 'B' });
    assert.equal(h.calls.length, 0);
    assert.equal(h.sync.pending, true);
  });

  it('an option choice saves after 0.3 s; typing waits for 1.5 s of quiet', async () => {
    const h = harness();
    h.sync.change({ q1: 'B' });
    await h.advance(QUICK_MS - 1);
    assert.equal(h.calls.length, 0);
    await h.advance(1);
    assert.equal(h.calls.length, 1);

    h.sync.change({ q1: 'B', q2: 'h' }, { typing: true });
    await h.advance(1000);
    h.sync.change({ q1: 'B', q2: 'he' }, { typing: true });
    await h.advance(1000);
    h.sync.change({ q1: 'B', q2: 'hel' }, { typing: true });
    await h.advance(TYPING_MS);
    assert.equal(h.calls.length, 2, 'one save for the whole burst of typing, not one per key');
    assert.deepEqual(h.calls[1], { q1: 'B', q2: 'hel' });
    assert.equal(h.sync.pending, false);
    assert.equal(h.local().syncedVersion, h.local().version);
  });
});

describe('answer saving: order', () => {
  it('one save at a time; a change during a save is sent after it, newest last', async () => {
    const h = harness();
    let release;
    h.reply(new Promise((r) => { release = () => r({ ok: true }); }));
    h.sync.change({ q1: 'A' });
    await h.advance(QUICK_MS);
    assert.equal(h.calls.length, 1);
    h.sync.change({ q1: 'C' });
    await h.advance(QUICK_MS);
    assert.equal(h.calls.length, 1, 'no second save while the first is still running');
    release();
    await h.advance(0);
    await h.advance(0);
    assert.equal(h.calls.length, 2);
    assert.deepEqual(h.calls.at(-1), { q1: 'C' }, 'the last thing sent is the newest answer');
    assert.equal(h.sync.pending, false);
  });
});

describe('answer saving: Wi-Fi drops', () => {
  it('retries after 2, 5, 10, then 30 s; status says retrying, then stale after 2 min', async () => {
    const h = harness();
    h.reply('fail', 'fail', 'fail', 'fail', 'fail', 'fail', 'fail');
    h.sync.change({ q1: 'A' });
    await h.advance(QUICK_MS);
    const at = [];
    for (const wait of [RETRY_MS[0], RETRY_MS[1], RETRY_MS[2], RETRY_MS[3], RETRY_MS[3]]) {
      const before = h.calls.length;
      await h.advance(wait - 1);
      assert.equal(h.calls.length, before, `not before ${wait} ms`);
      await h.advance(1);
      at.push(h.calls.length);
    }
    assert.deepEqual(at, [2, 3, 4, 5, 6]);
    assert.ok(h.statuses.includes('retrying'));
    await h.advance(STALE_MS);
    h.sync.tick();
    assert.ok(h.statuses.includes('stale'));
    assert.equal(h.local().answers.q1, 'A', 'still safe on this computer');
  });

  it('back online: saves at once instead of waiting for the next retry', async () => {
    const h = harness();
    h.reply('fail');
    h.sync.change({ q1: 'A' });
    await h.advance(QUICK_MS);
    assert.equal(h.calls.length, 1);
    h.sync.online();
    await h.advance(0);
    assert.equal(h.calls.length, 2);
    assert.equal(h.sync.pending, false);
    assert.equal(h.statuses.at(-1), 'saved');
  });
});

describe('answer saving: deadline and closed attempts', () => {
  it('no background save in the last 10 s (the server would mark the attempt expired)', async () => {
    // Clock starts at 1_000_000 in the harness; the deadline is 10.1 s away,
    // so by the time the 0.3 s save timer fires we're inside the last 10 s.
    const h = harness({ deadline: 1_000_000 + DEADLINE_MARGIN_MS + 100 });
    h.sync.change({ q1: 'A' });
    await h.advance(QUICK_MS);
    assert.equal(h.calls.length, 0);
    assert.equal(h.statuses.at(-1), 'deadline');
    assert.equal(h.local().answers.q1, 'A', 'kept on this computer for the submit');
  });

  it('a closed attempt (fatal error) stops retrying', async () => {
    const h = harness();
    h.reply('fatal');
    h.sync.change({ q1: 'A' });
    await h.advance(QUICK_MS);
    await h.advance(60000);
    assert.equal(h.calls.length, 1);
    assert.equal(h.statuses.at(-1), 'closed');
  });

  it('stop() during submit, resume() if it failed, clear() after success', async () => {
    const h = harness();
    h.sync.change({ q1: 'A' });
    h.sync.stop();
    await h.advance(5000);
    assert.equal(h.calls.length, 0, 'no background save while submitting');
    h.sync.resume();
    await h.advance(0);
    assert.equal(h.calls.length, 1);
    h.sync.clear();
    assert.equal(h.local(), null, 'copy on this computer deleted after submit');
  });
});

describe('answer saving: after a refresh', () => {
  it('nothing unsent on this computer: the server answers are used', () => {
    const r = restoreAnswers({ q1: 'A' }, { answers: { q1: 'A' }, version: 3, syncedVersion: 3 });
    assert.deepEqual(r, { answers: { q1: 'A' }, restored: 0 });
  });

  it('answers the server never got are put back and counted', () => {
    const r = restoreAnswers({ q1: 'A', q2: 'B' }, { answers: { q1: 'A', q2: 'C', q3: 'D' }, version: 5, syncedVersion: 3 });
    assert.deepEqual(r.answers, { q1: 'A', q2: 'C', q3: 'D' });
    assert.equal(r.restored, 2);
  });

  it('no copy, or a broken one, is ignored', () => {
    assert.deepEqual(restoreAnswers({ q1: 'A' }, null), { answers: { q1: 'A' }, restored: 0 });
    const store = { getItem: () => '{not json' };
    assert.equal(readLocal(store, 'A1'), null);
    assert.equal(readLocal(null, 'A1'), null);
  });

  it('a new saver picks up the unsent copy and sends it', async () => {
    const h = harness({ local: { answers: { q1: 'D' }, version: 4, syncedVersion: 2, updatedAt: 1 } });
    assert.equal(h.sync.pending, true);
    h.sync.online();
    await h.advance(0);
    assert.deepEqual(h.calls[0], { q1: 'D' });
    assert.equal(h.sync.pending, false);
  });
});


describe('answer saving: what the status says', () => {
  it('tells the truth for every state', () => {
    assert.equal(saveStatusText(null).text, 'All answers saved');
    assert.equal(saveStatusText({ state: 'saving', pending: true }).text, 'Saving…');
    assert.equal(saveStatusText({ state: 'retrying', pending: true }, true).text, 'Trying to save…');
    assert.equal(saveStatusText({ state: 'retrying', pending: true }, false).text, 'Offline · will save when back');
    assert.equal(saveStatusText({ state: 'saving', pending: true }, false).text, 'Offline · will save when back');
    assert.match(saveStatusText({ state: 'stale', pending: true }).text, /^Not saved for 2 min/);
    assert.match(saveStatusText({ state: 'deadline', pending: true }).text, /go in with the submit/);
    assert.equal(saveStatusText({ state: 'closed' }).tone, 'bad');
  });
});
