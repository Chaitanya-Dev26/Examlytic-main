import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSimilarity, formatChance, groupPairs, MIN_STUDENTS, tailProbability } from '../src/admin-v2/data/mappers/similarity.js';

/* ------------------------------------------------------------ fake class */

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffle = (xs, r) => {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const START = Date.parse('2026-12-04T10:00:00Z');
const LETTERS = ['A', 'B', 'C', 'D'];

/**
 * An honest class: each MCQ has a key and one popular trap. Students of
 * ability 0.2-0.95 answer right with a chance set by ability and difficulty;
 * wrong answers go to the trap 60% of the time. Everyone gets their own
 * question order and pace (Phase 5 shuffle), all start together, one campus IP.
 */
function honestClass({ seed = 1, students = 40, mcq = 30, timing = true, shuffled = true } = {}) {
  const r = rng(seed);
  const questions = Array.from({ length: mcq }, (_, i) => {
    const key = LETTERS[Math.floor(r() * 4)];
    const wrong = LETTERS.filter((l) => l !== key);
    return { id: `m${i}`, index: i, type: 'mcq', text: `Question ${i}`, key, trap: wrong[Math.floor(r() * 3)], wrong, difficulty: 0.2 + r() * 0.6 };
  });
  const attempts = Array.from({ length: students }, (_, s) => {
    const ability = 0.2 + r() * 0.75;
    const answers = {};
    const results = [];
    const events = [];
    let t = START + 20_000 + r() * 30_000;
    for (const q of shuffled ? shuffle(questions, r) : questions) {
      const pRight = Math.min(0.97, Math.max(0.03, ability + 0.5 - q.difficulty));
      const right = r() < pRight;
      const value = right ? q.key : r() < 0.6 ? q.trap : q.wrong[Math.floor(r() * 3)];
      answers[q.id] = value;
      results.push({ id: q.id, correct: right, answered: true });
      t += 15_000 + r() * 60_000;
      if (timing) events.push({ q: q.id, kind: 'choose', value, at: new Date(t).toISOString() });
    }
    return {
      attempt_id: `a${s}`,
      student_id: `s${s}`,
      user_name: `Student ${String(s).padStart(2, '0')}`,
      answers,
      results,
      events,
      loads: [{ device_id: `dev-${s}`, ip: '10.0.0.1', from: new Date(START).toISOString(), to: new Date(START + 3_600_000).toISOString() }],
    };
  });
  return { exam: { id: 'ex', title: 'Fake' }, questions, attempts };
}

/** `copier` copies `source` on `count` questions (wrong ones included), `lag` ms after them. */
function copy(data, source, copier, { count = 20, lagMs = () => 5000, timing = true } = {}) {
  const src = data.attempts[source];
  const dst = data.attempts[copier];
  const byQ = new Map(src.events.map((e) => [e.q, e]));
  const qs = data.questions.slice(0, count);
  for (const q of qs) {
    dst.answers[q.id] = src.answers[q.id];
    dst.results = dst.results.map((r) => (r.id === q.id ? { ...r, correct: src.results.find((x) => x.id === q.id).correct } : r));
    dst.events = dst.events.filter((e) => e.q !== q.id);
    if (timing && byQ.has(q.id)) {
      const at = Date.parse(byQ.get(q.id).at) + lagMs();
      dst.events.push({ q: q.id, kind: 'choose', value: src.answers[q.id], at: new Date(at).toISOString() });
    }
  }
  if (!timing) dst.events = [];
  return data;
}

const levelOf = (res, x, y) => {
  const p = res.pairs.find((pp) => [pp.a.attempt_id, pp.b.attempt_id].sort().join() === [x, y].sort().join());
  return p ? p.level : null;
};

/* ------------------------------------------------------------- the math */

describe('chance helpers', () => {
  it('tail probability of independent matches', () => {
    assert.equal(tailProbability([0.5, 0.5], 0), 1);
    assert.equal(tailProbability([0.5, 0.5], 3), 0);
    assert.ok(Math.abs(tailProbability([0.5, 0.5], 1) - 0.75) < 1e-12);
    assert.ok(Math.abs(tailProbability([0.1, 0.1, 0.1], 3) - 0.001) < 1e-12);
  });

  it('plain-language chances', () => {
    assert.equal(formatChance(0.0004), 'about 1 in 2,500');
    assert.equal(formatChance(0.02), 'about 1 in 50');
    assert.equal(formatChance(1e-9), 'less than 1 in a million');
    assert.equal(formatChance(0.7), 'likely');
  });
});

/* ----------------------------------------------- no false alarms (Layer 4) */

describe('honest classes are never flagged (false-alarm test)', () => {
  it('10 different honest classes of 40 students: zero pairs', () => {
    let flagged = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const res = analyzeSimilarity(honestClass({ seed }));
      assert.equal(res.status, 'ok');
      flagged += res.pairs.length;
    }
    assert.equal(flagged, 0, 'an honest class must produce no flags');
  });

  it('an old exam without shuffling (same order, similar pace): zero pairs', () => {
    let flagged = 0;
    for (let seed = 1; seed <= 10; seed++) flagged += analyzeSimilarity(honestClass({ seed, shuffled: false })).pairs.length;
    assert.equal(flagged, 0);
  });

  it('an unshuffled exam is detected from the answering order', () => {
    const base = honestClass({ seed: 12, shuffled: false });
    assert.equal(analyzeSimilarity(base).fixedOrder, true);
    assert.equal(analyzeSimilarity(honestClass({ seed: 12 })).fixedOrder, false);
  });

  it('a whole class on one campus IP is not a clue', () => {
    const res = analyzeSimilarity(honestClass({ seed: 3 }));
    assert.equal(res.pairs.length, 0);
  });

  it('study partners with the same 2 misconceptions: nothing', () => {
    const data = honestClass({ seed: 4 });
    const [a, b] = [data.attempts[0], data.attempts[1]];
    for (const q of data.questions.slice(0, 2)) {
      const wrong = q.wrong.find((l) => l !== q.trap);
      for (const s of [a, b]) {
        s.answers[q.id] = wrong;
        s.results = s.results.map((r) => (r.id === q.id ? { ...r, correct: false } : r));
      }
    }
    assert.equal(levelOf(analyzeSimilarity(data), 'a0', 'a1'), null);
  });

  it('weak students falling for the same traps: nothing', () => {
    const data = honestClass({ seed: 5 });
    for (const s of data.attempts.slice(0, 6)) {
      for (const q of data.questions) {
        if (s.results.find((r) => r.id === q.id).correct) continue;
        s.answers[q.id] = q.trap; // everyone who misses falls for the trap
      }
    }
    for (const s of data.attempts.slice(6)) {
      for (const q of data.questions) if (!s.results.find((r) => r.id === q.id).correct) s.answers[q.id] = q.trap;
    }
    assert.equal(analyzeSimilarity(data).pairs.length, 0);
  });
});

/* ----------------------------------------------- catching cheaters (Layer 4) */

describe('planted cheaters are caught (fake-cheater test)', () => {
  it('WhatsApp copying (answers + timing) is red, and the source is named', () => {
    let caught = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const data = copy(honestClass({ seed }), 2, 7, { count: 20, lagMs: () => 3000 + Math.random() * 4000 });
      const res = analyzeSimilarity(data);
      if (levelOf(res, 'a2', 'a7') === 'red') caught += 1;
      const pair = res.pairs.find((p) => p.id.includes('a2') && p.id.includes('a7'));
      if (pair) assert.equal(pair.leader, data.attempts[2].user_name);
      assert.equal(res.pairs.filter((p) => !(p.id.includes('a2') && p.id.includes('a7'))).length, 0, 'nobody else flagged');
    }
    assert.equal(caught, 10, `caught ${caught}/10`);
  });

  it('copying from a weak student before answer timing existed: yellow from shared wrong answers alone', () => {
    let flagged = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const base = honestClass({ seed, timing: false });
      const wrongs = (s) => s.results.filter((r) => !r.correct).length;
      const source = base.attempts.indexOf([...base.attempts].sort((x, y) => wrongs(y) - wrongs(x))[0]);
      const copier = source === 7 ? 8 : 7;
      const data = copy(base, source, copier, { count: 25, timing: false });
      const level = levelOf(analyzeSimilarity(data), `a${source}`, `a${copier}`);
      if (level) {
        flagged += 1;
        assert.equal(level, 'yellow', 'one kind of clue is never red');
      }
    }
    assert.ok(flagged >= 7, `flagged ${flagged}/10`);
  });

  it('copying a topper without timing data gets through (accepted limit)', () => {
    const base = honestClass({ seed: 2, timing: false });
    const wrongs = (s) => s.results.filter((r) => !r.correct).length;
    const topper = base.attempts.indexOf([...base.attempts].sort((x, y) => wrongs(x) - wrongs(y))[0]);
    const copier = topper === 7 ? 8 : 7;
    const data = copy(base, topper, copier, { count: 25, timing: false });
    assert.notEqual(levelOf(analyzeSimilarity(data), `a${topper}`, `a${copier}`), 'red');
  });

  it('copying only 2 answers gets through (accepted limit)', () => {
    const data = copy(honestClass({ seed: 6 }), 2, 7, { count: 2 });
    assert.equal(levelOf(analyzeSimilarity(data), 'a2', 'a7'), null);
  });

  it('a WhatsApp group of 4 is one group', () => {
    const data = honestClass({ seed: 8 });
    for (const c of [5, 9, 12]) copy(data, 3, c, { count: 22, lagMs: () => 2000 + Math.random() * 5000 });
    const res = analyzeSimilarity(data);
    assert.equal(res.groups.length, 1);
    assert.deepEqual(res.groups[0].members.map((m) => m.attempt_id).sort(), ['a12', 'a3', 'a5', 'a9']);
  });

  it('two accounts in one browser at the same time is red on its own', () => {
    const data = honestClass({ seed: 9 });
    data.attempts[4].loads = [{ device_id: 'dev-1', ip: '10.0.0.1', from: new Date(START + 600_000).toISOString(), to: new Date(START + 900_000).toISOString() }];
    const pair = analyzeSimilarity(data).pairs.find((p) => p.id === 'a1:a4');
    assert.equal(pair.level, 'red');
    assert.equal(pair.clues[0].kind, 'browser');
  });

  it('a lab computer handed over later is not a clue', () => {
    const data = honestClass({ seed: 9 });
    data.attempts[1].loads = [{ device_id: 'lab', ip: '10.0.0.1', from: new Date(START).toISOString(), to: new Date(START + 600_000).toISOString() }];
    data.attempts[4].loads = [{ device_id: 'lab', ip: '10.0.0.1', from: new Date(START + 700_000).toISOString(), to: new Date(START + 900_000).toISOString() }];
    assert.equal(levelOf(analyzeSimilarity(data), 'a1', 'a4'), null);
  });
});

/* ------------------------------------------------------------ written answers */

describe('written answers', () => {
  const MODEL = 'JavaScript runs on a single thread and uses an event loop.';
  function writtenClass() {
    const data = honestClass({ seed: 11, mcq: 10 });
    data.questions.push({ id: 'w1', index: 10, type: 'written', text: 'Explain how JavaScript runs code.', key: MODEL });
    const phrasings = [
      'It has one thread and an event loop that picks tasks from a queue',
      'The engine executes code on one thread while callbacks wait in the task queue',
      'Code runs line by line and async work comes back later through callbacks',
      'Single threaded so long tasks block, timers and network go through the loop',
      'There is a call stack and when it is empty the loop takes the next message',
    ];
    data.attempts.forEach((s, i) => {
      s.answers.w1 = `${phrasings[i % phrasings.length]} (${i}).`;
      s.results.push({ id: 'w1', correct: false, answered: true });
    });
    return data;
  }

  it('a copied paragraph nobody else wrote is flagged', () => {
    const data = writtenClass();
    const copied = 'honestly the browser keeps a little notebook of jobs and my teacher calls it the microtask diary which empties before paint happens every frame';
    data.attempts[2].answers.w1 = copied;
    data.attempts[7].answers.w1 = `${copied} I think.`;
    const pair = analyzeSimilarity(data).pairs.find((p) => p.id === 'a2:a7');
    assert.equal(pair?.level, 'yellow');
    assert.equal(pair.clues[0].kind, 'wording');
    assert.ok(pair.compare.some((row) => row.q.id === 'w1'));
  });

  it('phrases from the model answer or the question never count', () => {
    const data = writtenClass();
    data.attempts[2].answers.w1 = MODEL;
    data.attempts[7].answers.w1 = `${MODEL} That is all.`;
    assert.equal(levelOf(analyzeSimilarity(data), 'a2', 'a7'), null);
  });

  it('a phrase many students used is not rare', () => {
    assert.equal(analyzeSimilarity(writtenClass()).pairs.length, 0);
  });
});

/* -------------------------------------------------------------- edge cases */

describe('edge cases', () => {
  it(`fewer than ${MIN_STUDENTS} students: not enough data`, () => {
    const data = honestClass({ students: 4 });
    const res = analyzeSimilarity(data);
    assert.equal(res.status, 'not_enough');
    assert.match(res.message, /at least 5/);
  });

  it('empty or broken input does not throw', () => {
    assert.equal(analyzeSimilarity(null).status, 'not_enough');
    assert.equal(analyzeSimilarity({ questions: 'x', attempts: [{}, {}, {}, {}, {}] }).pairs.length, 0);
  });

  it('groupPairs joins chains', () => {
    const s = (id) => ({ attempt_id: id, name: id });
    const groups = groupPairs([
      { id: 'x', level: 'yellow', a: s('1'), b: s('2') },
      { id: 'y', level: 'red', a: s('2'), b: s('3') },
      { id: 'z', level: 'yellow', a: s('8'), b: s('9') },
    ]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].level, 'red');
    assert.deepEqual(groups[0].members.map((m) => m.attempt_id), ['1', '2', '3']);
  });
});
