import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALERT_TYPES } from '../src/admin-v2/utils/alerts.js';
import {
  EVENT_KIND,
  KINDS,
  NOT_COUNTED,
  THRESHOLDS,
  compareRisk,
  listNames,
  mapSignals,
  scoreRisk,
  similarityByAttempt,
} from '../src/admin-v2/data/mappers/risk.js';

let n = 0;
const ev = (type, duration = null, extra = {}) => ({ id: `e${(n += 1)}`, type, offset_seconds: 0, duration_seconds: duration, ...extra });
const many = (count, type, duration = null) => Array.from({ length: count }, () => ev(type, duration));
const sig = (over = {}) => mapSignals({ available: true, ...over });
const level = (input) => scoreRisk(input).level;
const strength = (events, signals = null) => scoreRisk({ events, signals }).kinds[0].strength;

describe('Risk score: every flag counts toward one kind', () => {
  it('each alert type has a kind, and one flag of it gives one reason', () => {
    for (const type of Object.keys(ALERT_TYPES)) {
      assert.ok(KINDS.some((k) => k.key === EVENT_KIND[type]), `${type} has no kind`);
      const r = scoreRisk({ events: [ev(type, 5)] });
      assert.equal(r.kinds.length, 1, type);
      assert.equal(r.kinds[0].key, EVENT_KIND[type], type);
    }
  });
});

describe('Risk score: levels (agreed 5 Dec 2026)', () => {
  it('four 2-second "no face" glimpses are Low (the old count made them High)', () => {
    assert.equal(level({ events: many(4, 'NO_FACE_DETECTED', 2) }), 'low');
  });

  it('an auto-typing tool alone is Medium; with a phone seen 41 s it is High', () => {
    assert.equal(level({ signals: sig({ typing: { robotic: 2 } }) }), 'medium');
    const r = scoreRisk({ events: [ev('SUSPICIOUS_OBJECT_DETECTED', 41)], signals: sig({ typing: { robotic: 2 } }) });
    assert.equal(r.level, 'high');
    assert.equal(r.summary, 'Phone or book seen 41 s · Machine-like typing in 2 answers');
    assert.equal(r.headline, 'Strong evidence of 2 different kinds: webcam and typing.');
  });

  it('two strong signs of the same kind are still one kind: Medium, and it says why', () => {
    const r = scoreRisk({ events: [ev('SUSPICIOUS_OBJECT_DETECTED', 30), ev('MULTIPLE_FACES_DETECTED', 20)] });
    assert.equal(r.level, 'medium');
    assert.equal(r.strongKinds, 1);
    assert.equal(r.headline, 'Strong evidence of one kind (webcam). High needs a second, independent kind.');
  });

  it('near-proof is High on its own: one browser, two accounts, same time; a red Similar answers pair', () => {
    const shared = scoreRisk({ signals: sig({ shared: { same_time: 1, names: ['Asha Rao'] } }) });
    assert.equal(shared.level, 'high');
    assert.equal(shared.nearProof, true);
    assert.equal(shared.kinds[0].reasons[0].short, 'Same browser as Asha Rao at the same time');
    assert.equal(shared.headline, 'Same browser as Asha Rao at the same time: close to proof on its own.');
    assert.equal(level({ similarity: { level: 'red', partners: [{ name: 'Ravi' }] } }), 'high');
    const yellow = scoreRisk({ similarity: { level: 'yellow', partners: [{ name: 'Ravi' }, { name: 'Meena' }] } });
    assert.equal(yellow.level, 'medium');
    assert.equal(yellow.kinds[0].reasons[0].short, 'Similar answers with Ravi and Meena');
  });

  it('weak signs of 3 different kinds are Medium; of 2 kinds Low', () => {
    assert.equal(level({ events: [ev('TAB_SWITCH', 5), ev('COPY_CUT_PASTE')] }), 'low');
    assert.equal(level({ events: [ev('TAB_SWITCH', 5), ev('COPY_CUT_PASTE'), ev('LOOKING_AWAY', 10)] }), 'medium');
    assert.equal(level({ events: [ev('TAB_SWITCH', 5), ev('FULLSCREEN_EXIT'), ev('SCREEN_SHARE_PAUSED')] }), 'low', 'one kind (screen), however many signs');
  });

  it('a face mismatch is a hint: Low once, Medium twice, never High alone', () => {
    assert.equal(level({ events: [ev('IDENTITY_MISMATCH')] }), 'low');
    assert.equal(level({ events: many(2, 'IDENTITY_MISMATCH') }), 'medium');
    assert.equal(level({ events: many(9, 'IDENTITY_MISMATCH') }), 'medium');
  });

  it('a report by a person is strong, with who reported it and the note', () => {
    const r = scoreRisk({ events: [ev('PROCTOR_FLAGGED', null, { note: 'Phone under the desk at 12:40', reported_by: 'Admin' })] });
    assert.equal(r.level, 'medium');
    assert.equal(r.kinds[0].reasons[0].short, 'Reported for review');
    assert.equal(r.kinds[0].reasons[0].detail, 'By Admin. “Phone under the desk at 12:40”');
    assert.equal(level({ events: [ev('PROCTOR_WARNING')] }), 'low');
  });

  it('nothing at all: Low, with nothing counted', () => {
    const r = scoreRisk({});
    assert.equal(r.level, 'low');
    assert.deepEqual(r.kinds, []);
    assert.equal(r.summary, '');
    assert.equal(r.headline, 'Nothing here counts toward the level.');
  });
});

describe('Risk score: thresholds', () => {
  it('phone or another person: 10 s in total or 3 times', () => {
    assert.equal(strength([ev('SUSPICIOUS_OBJECT_DETECTED', 9)]), 'weak');
    assert.equal(strength([ev('SUSPICIOUS_OBJECT_DETECTED', THRESHOLDS.objectSeconds)]), 'strong');
    assert.equal(strength(many(3, 'MULTIPLE_FACES_DETECTED', 1)), 'strong');
    assert.match(scoreRisk({ events: [ev('SUSPICIOUS_OBJECT_DETECTED', 9)] }).kinds[0].reasons[0].detail, /Strong from 10 s in total or 3 times/);
  });

  it('no face 1 min in total; looking away 2 min; away from the exam 1 min', () => {
    assert.equal(strength([ev('NO_FACE_DETECTED', 59)]), 'weak');
    assert.equal(strength([ev('NO_FACE_DETECTED', 30), ev('NO_FACE_DETECTED', 30)]), 'strong');
    assert.equal(strength([ev('LOOKING_AWAY', 119)]), 'weak');
    assert.equal(strength([ev('LOOKING_AWAY', 120)]), 'strong');
    assert.equal(strength([ev('TAB_SWITCH', 59)]), 'weak');
    assert.equal(strength([ev('TAB_SWITCH', 20)], sig({ away_seconds: 75 })), 'strong', 'the logs’ total time away counts');
    assert.equal(scoreRisk({ events: [ev('TAB_SWITCH', 20)], signals: sig({ away_seconds: 75 }) }).kinds[0].reasons[0].short, 'Away from the exam 1 min 15 s');
  });

  it('flags from before Phase 2 have no duration: their number decides', () => {
    assert.equal(strength(many(4, 'NO_FACE_DETECTED')), 'weak');
    assert.equal(strength(many(5, 'NO_FACE_DETECTED')), 'strong');
    assert.equal(scoreRisk({ events: [ev('NO_FACE_DETECTED')] }).kinds[0].reasons[0].short, 'No face (1 flag)');
    assert.equal(strength(many(10, 'LOOKING_AWAY')), 'strong');
  });
});

describe('Risk score: Attempt insights facts (admin_review_cases_v2)', () => {
  it('tampering is strong; hidden settings and "never reported" are weak', () => {
    assert.equal(level({ signals: sig({ tamper: { patched: ['fetch', 'setInterval'] } }) }), 'medium');
    const silent = scoreRisk({ signals: sig({ tamper: { blocked_gaps: 2, longest_blocked_seconds: 190 } }) });
    assert.equal(silent.kinds[0].reasons[0].short, 'Checks went silent for 3 min 10 s');
    assert.equal(level({ signals: sig({ no_telemetry: true }) }), 'low');
    assert.equal(level({ signals: sig({ tamper: { worker_mismatch: ['tz'] }, device_changed: true, second_screen: true }) }), 'medium', 'three weak kinds');
  });

  it('typing: paste attempts, bursts and long answers after a pause are weak', () => {
    const r = scoreRisk({ signals: sig({ pastes: 2, typing: { paste_attempts: 3, bursts: 1, dumps_after_pause: 2 } }) });
    assert.equal(r.level, 'low');
    assert.deepEqual(r.kinds[0].reasons.map((x) => x.short), ['Tried to paste 3 times', '1 fast typing burst', '2 long answers right after a long pause']);
  });

  it('an older database (no facts) scores from the events alone', () => {
    assert.equal(level({ events: [ev('SUSPICIOUS_OBJECT_DETECTED', 41), ev('DEVTOOLS_OPEN')], signals: null }), 'high');
  });

  it('mapSignals takes anything and keeps only sane values', () => {
    assert.equal(mapSignals(null), null);
    assert.equal(mapSignals('x'), null);
    assert.equal(mapSignals([]), null);
    const m = mapSignals({ typing: 'x', tamper: { patched: ['fetch', 3, null, ''], blocked_gaps: -4 }, shared: { same_time: '2', names: 'Asha' }, away_seconds: 'NaN' });
    assert.deepEqual(m.tamper.patched, ['fetch']);
    assert.equal(m.tamper.blockedGaps, 0);
    assert.equal(m.shared.sameTime, 2);
    assert.deepEqual(m.shared.names, []);
    assert.equal(m.awaySeconds, 0);
    assert.equal(m.typing.robotic, 0);
  });
});

describe('Risk score: queue order, Similar answers, wording', () => {
  it('level first, then near-proof, then strong kinds, then weak kinds', () => {
    const nearProof = scoreRisk({ signals: sig({ shared: { same_time: 1, names: ['X'] } }) });
    const twoStrong = scoreRisk({ events: [ev('SUSPICIOUS_OBJECT_DETECTED', 41)], signals: sig({ typing: { robotic: 1 } }) });
    const strongAndWeak = scoreRisk({ events: [ev('SUSPICIOUS_OBJECT_DETECTED', 41), ev('TAB_SWITCH', 5)] });
    const oneStrong = scoreRisk({ events: [ev('SUSPICIOUS_OBJECT_DETECTED', 41)] });
    const weak = scoreRisk({ events: [ev('TAB_SWITCH', 5)] });
    assert.deepEqual([weak, oneStrong, strongAndWeak, twoStrong, nearProof].sort(compareRisk), [nearProof, twoStrong, strongAndWeak, oneStrong, weak]);
  });

  it('Similar answers fold per attempt, both ways; red wins; "not enough data" gives nothing', () => {
    const m = similarityByAttempt({
      status: 'ok',
      pairs: [
        { level: 'yellow', a: { attempt_id: 'a1', name: 'Asha' }, b: { attempt_id: 'a2', name: 'Ravi' } },
        { level: 'red', a: { attempt_id: 'a3', name: 'Meena' }, b: { attempt_id: 'a1', name: 'Asha' } },
      ],
    });
    assert.equal(m.get('a1').level, 'red');
    assert.deepEqual(m.get('a1').partners.map((p) => p.name), ['Meena', 'Ravi']);
    assert.equal(m.get('a2').level, 'yellow');
    assert.equal(m.get('a3').partners[0].attempt_id, 'a1');
    assert.equal(similarityByAttempt({ status: 'not_enough', pairs: [] }).size, 0);
    assert.equal(similarityByAttempt(null).size, 0);
  });

  it('names: two shown, the rest counted', () => {
    assert.equal(listNames(['Asha']), 'Asha');
    assert.equal(listNames(['Asha', 'Ravi']), 'Asha and Ravi');
    assert.equal(listNames(['Asha', 'Ravi', 'Meena'], 4), 'Asha, Ravi and 2 others');
    assert.equal(listNames([], 2), '2 other students');
  });

  it('the explanation names what is never counted (fairness rule 6)', () => {
    for (const word of ['shared network', 'lab computer', 'correct answers', 'unclear face checks', 'connection drops', 'page reloads']) {
      assert.ok(NOT_COUNTED.includes(word), word);
    }
  });
});
