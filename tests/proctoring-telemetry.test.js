import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TYPING_VERSION, createAnswerTimeline, createTypingTracker, describeSelection, getDeviceId, hashText, tamperSignals, workerMismatch } from '../src/services/proctoring/telemetry.js';

// Type `text` into a question, one char every `gapMs` (with optional jitter).
function type(t, questionId, chars, start, gapMs, jitter = () => 0) {
  let at = start;
  for (let i = 0; i < chars; i++) {
    t.input({ questionId, inputType: 'insertText', length: 1, at });
    at += gapMs + jitter(i);
  }
  return at;
}
const human = (i) => [90, -60, 140, -30, 220, -80, 10, 300][i % 8];
const quick = (i) => [10, -10, 20, -15, 5, -5, 15, -20][i % 8]; // fast but still uneven

describe('typing tracker', () => {
  it('normal typing: counts, no bursts, not robotic', () => {
    const t = createTypingTracker();
    t.question('w1', 0);
    const end = type(t, 'w1', 60, 1000, 250, human);
    t.input({ questionId: 'w1', inputType: 'deleteContentBackward', length: 1, at: end });
    const s = t.summary(end + 1000).w1;
    assert.deepEqual([s.keys, s.inserted, s.deleted, s.bursts, s.robotic], [61, 60, 1, 0, false]);
    assert.equal(s.time_ms, end + 1000);
  });

  it('a fast burst (copying from somewhere) is counted once per burst', () => {
    const t = createTypingTracker();
    let at = type(t, 'w1', 60, 0, 80, quick); // ~12 chars/s
    at = type(t, 'w1', 10, at + 20000, 400, human); // slow again
    type(t, 'w1', 60, at + 20000, 70, quick); // another burst
    assert.equal(t.summary(0).w1.bursts, 2);
  });

  it('machine-like even typing is flagged robotic; uneven human typing is not', () => {
    const bot = createTypingTracker();
    type(bot, 'w1', 40, 0, 120, (i) => (i % 2 ? 3 : -3));
    assert.equal(bot.summary(0).w1.robotic, true);
    const person = createTypingTracker();
    type(person, 'w1', 40, 0, 200, human);
    assert.equal(person.summary(0).w1.robotic, false);
  });

  it('a lot of text right after a long pause is a "dump after pause"', () => {
    const t = createTypingTracker();
    const at = type(t, 'w1', 5, 0, 300, human);
    type(t, 'w1', 160, at + 90000, 120, quick); // 90 s pause, then 160 chars in ~19 s
    const s = t.summary(0).w1;
    assert.equal(s.dumps_after_pause, 1);
    assert.ok(s.longest_pause_ms >= 90000);
  });

  it('paste attempts are counted, not as typed text; time per question adds up', () => {
    const t = createTypingTracker();
    t.question('q1', 0);
    t.question('q2', 5000);
    t.input({ questionId: 'q2', inputType: 'insertFromPaste', length: 300, at: 6000 });
    t.question('q1', 9000);
    const s = t.summary(10000);
    assert.equal(s.q2.pasted_blocked, 1);
    assert.equal(s.q2.inserted, 0);
    assert.deepEqual([s.q1.time_ms, s.q2.time_ms], [6000, 4000]);
  });

  it('staring at a new question, then typing it out fast, is a dump (version 2: the first keystroke counts)', () => {
    const t = createTypingTracker();
    t.question('w1', 0);
    type(t, 'w1', 170, 120000, 120, quick); // 2 min of nothing on the question, then ~8 chars/s
    const s = t.summary(150000).w1;
    assert.equal(s.v, TYPING_VERSION);
    assert.equal(s.dumps_after_pause, 1);
    assert.equal(s.dumps.length, 1);
    assert.equal(s.dumps[0].pause_ms, 120000);
    assert.ok(s.dumps[0].chars >= 150 && s.dumps[0].chars <= 170, 'chars typed in the 30 s after the pause');
  });

  it('skipping a question and coming back later is not a pause', () => {
    const t = createTypingTracker();
    t.question('w1', 0);
    let at = type(t, 'w1', 20, 2000, 300, human);
    t.question('w2', at);
    t.question('w1', at + 300000); // 5 min on another question
    at = type(t, 'w1', 170, at + 302000, 120, quick); // types fast 2 s after coming back
    const s = t.summary(at).w1;
    assert.equal(s.dumps_after_pause, 0);
    assert.ok(s.longest_pause_ms < 60000, `longest pause ${s.longest_pause_ms}`);
  });

  it('a held-down key is not a fast burst or machine-like typing', () => {
    const t = createTypingTracker();
    t.question('w1', 0);
    let at = 1000;
    t.input({ questionId: 'w1', inputType: 'insertText', length: 1, at });
    for (let i = 0; i < 80; i++) {
      at += 33; // key repeat, perfectly even
      t.input({ questionId: 'w1', inputType: 'insertText', length: 1, at, repeat: true });
    }
    const s = t.summary(at).w1;
    assert.deepEqual([s.inserted, s.bursts, s.peak_5s, s.robotic], [81, 0, 1, false]);
  });

  it('peak_5s is the most characters typed within 5 seconds', () => {
    const t = createTypingTracker();
    type(t, 'w1', 30, 0, 100); // 30 chars in 3 s
    assert.equal(t.summary(0).w1.peak_5s, 30);
  });
});

describe('describeSelection (what a blocked copy would have taken)', () => {
  const box = (value, start, end, answer) => ({ value, selectionStart: start, selectionEnd: end, dataset: answer ? { answerBox: 'true' } : {} });

  it('text selected in the answer box is their own answer', () => {
    assert.deepEqual(describeSelection(box('TCP is reliable', 0, 3, true), 'ignored'), { selected_from: 'answer', selected_length: 3, selected_text: 'TCP' });
  });

  it('another text box (notes) is "field"; the page selection is the exam text', () => {
    assert.equal(describeSelection(box('my notes', 0, 2, false)).selected_from, 'field');
    assert.deepEqual(describeSelection({ tagName: 'BUTTON' }, 'What is TCP?'), { selected_from: 'page', selected_length: 12, selected_text: 'What is TCP?' });
    assert.deepEqual(describeSelection(null, ''), { selected_from: 'page', selected_length: 0, selected_text: '' });
  });

  it('keeps at most 500 characters', () => {
    const r = describeSelection(null, 'x'.repeat(900));
    assert.deepEqual([r.selected_length, r.selected_text.length], [900, 500]);
  });
});

describe('tamper signals', () => {
  // A fake window whose functions "look native" unless replaced.
  function fakeWin(overrides = {}) {
    const native = () => {};
    const nativeToString = function toString() {
      return this.__fake ? 'function () { return 1 }' : 'function x() { [native code] }';
    };
    const fn = () => native;
    const mk = (extra = {}) => ({ prototype: { ...extra } });
    const win = {
      Function: { prototype: { toString: nativeToString } },
      Date: { now: fn() },
      setTimeout: fn(),
      setInterval: fn(),
      fetch: fn(),
      XMLHttpRequest: mk({ send: fn() }),
      EventTarget: mk({ addEventListener: fn() }),
      Document: mk({ hasFocus: fn() }),
      MediaDevices: mk({ getUserMedia: fn() }),
      Navigator: mk(),
      document: {},
      ...overrides,
    };
    return win;
  }
  const patchedFn = Object.assign(() => 1, { __fake: true });

  it('nothing replaced -> nothing reported', () => {
    const r = tamperSignals(fakeWin());
    assert.deepEqual(r.patched, []);
    assert.ok(r.checked > 5);
  });

  it('a replaced function or an own "hidden" on document is reported', () => {
    const r = tamperSignals(fakeWin({ fetch: patchedFn, document: { hidden: false } }));
    assert.deepEqual(r.patched, ['fetch', 'document.hidden (own)']);
  });

  it('a faked Function.prototype.toString is reported first', () => {
    const fake = Object.assign(function toString() { return 'function x() { [native code] }'; }, { __fake: true });
    const win = fakeWin();
    win.Function.prototype.toString = fake;
    // the fake answers "native" for itself via call(); our check uses call on the fake too,
    // so make the fake fail its own check like a real JS function would
    fake.call = () => 'function toString() { return "native" }';
    assert.equal(tamperSignals(win).patched[0], 'Function.prototype.toString');
  });
});

describe('small helpers', () => {
  it('hashText is stable and short', () => {
    assert.equal(hashText('abc'), hashText('abc'));
    assert.notEqual(hashText('abc'), hashText('abd'));
    assert.match(hashText('x'), /^[0-9a-f]{8}$/);
  });

  it('worker vs page: differences are listed', () => {
    assert.deepEqual(workerMismatch({ ua: 'A', tz: 'Asia/Kolkata', cores: 8 }, { ua: 'B', tz: 'Asia/Kolkata', cores: 8 }), ['ua']);
    assert.deepEqual(workerMismatch({ ua: 'A' }, null), []);
  });

  it('device id is created once and then reused', () => {
    const store = new Map();
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    const a = getDeviceId(storage);
    assert.ok(a);
    assert.equal(getDeviceId(storage), a);
  });
});

describe('answer timeline (Phase 7 step 2)', () => {
  it('keeps picks with the option letter and how long ago they happened', () => {
    const t = createAnswerTimeline();
    t.choose('q1', 'B', 1000);
    t.choose('q1', 'C', 4000);
    const p = t.pending(10000);
    assert.deepEqual(p.events, [
      { q: 'q1', kind: 'choose', value: 'B', ago_ms: 9000 },
      { q: 'q1', kind: 'choose', value: 'C', ago_ms: 6000 },
    ]);
  });

  it('written answers: one event per typing spell, no text', () => {
    const t = createAnswerTimeline();
    t.write('w1', 1, 0);
    t.write('w1', 40, 10000); // same spell
    t.write('w1', 41, 25000); // still the same spell (quiet < 30 s)
    t.write('w1', 90, 70000); // came back after 45 s: a new spell
    t.write('w2', 3, 71000);
    assert.deepEqual(t.pending(80000).events.map((e) => [e.q, e.kind, e.length]), [
      ['w1', 'write', 1],
      ['w1', 'write', 90],
      ['w2', 'write', 3],
    ]);
  });

  it('events stay until a saved tick acknowledges them', () => {
    const t = createAnswerTimeline();
    t.choose('q1', 'A', 0);
    const first = t.pending(100);
    t.choose('q2', 'D', 150); // arrives while the tick is on its way
    t.ack(first.upTo);
    assert.deepEqual(t.pending(200).events.map((e) => e.q), ['q2']);
    // A failed tick is not acknowledged: the next one resends it.
    const failed = t.pending(300);
    assert.equal(t.pending(15300).events.length, failed.events.length);
    assert.equal(t.pending(15300).events[0].ago_ms, 15150);
  });

  it('caps what waits to be sent; nothing on an empty timeline', () => {
    const t = createAnswerTimeline();
    assert.deepEqual(t.pending(0), { upTo: 0, events: [] });
    for (let i = 0; i < 450; i++) t.choose(`q${i}`, 'A', i);
    const p = t.pending(1000);
    assert.equal(p.events.length, 400);
    assert.equal(p.events[0].q, 'q50', 'the oldest are dropped first');
    t.choose(null, 'A', 1); // ignored
    t.write('', 3, 1);
    assert.equal(t.pending(1000).events.length, 400);
  });
});
