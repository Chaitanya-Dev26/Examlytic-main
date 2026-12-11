import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detailFields, filterLogEntries, formatOffset, humanize, mapAttemptLogs } from '../src/admin-v2/data/mappers/attemptLogs.js';

const T = (s) => new Date(Date.parse('2026-12-04T17:01:25Z') + s * 1000).toISOString();
const RAW = {
  attempt: { id: 'a1', exam_title: 'Physics 2', status: 'completed', started_at: T(0), submitted_at: T(151) },
  questions: [{ id: 'q1', index: 0 }, { id: 'q2', index: 1 }],
  logs: [
    { id: 1, at: T(17), type: 'TAB_SWITCH', details: { kind: 'window', exam_id: 'x', message: 'left' } },
    { id: 2, at: T(29), type: 'WINDOW_FOCUS', details: { away_ms: 12532 } },
    { id: 3, at: T(99), type: 'KEYBOARD_SHORTCUT', details: { key: 'c', metaKey: true } },
    { id: 4, at: T(151), type: 'EXAM_SUBMITTED', details: { score: 20, reason: 'last_question_button' } },
  ],
  flags: [{ id: 9, at: T(24), type: 'SUSPICIOUS_OBJECT_DETECTED', details: { objects: [{ class: 'cell phone', score: 0.63 }] } }],
  telemetry: [
    { id: 20, at: T(0), kind: 'snapshot', seq: 0, session: 's1', ip: '223.181.62.184', payload: { device_id: 'ecf57181-aaaa', user_agent: 'Mozilla/5.0 (Macintosh) Chrome/158.0 Safari', screen: { width: 1710, height: 1112, is_extended: false }, timezone: 'Asia/Calcutta', languages: ['en-IN'] } },
    { id: 21, at: T(15), kind: 'tick', seq: 1, session: 's1', ip: '223.181.62.184', payload: { focused: true, fullscreen: true, tamper: { patched: [] }, answers: [{ q: 'q2', kind: 'choose', value: 'B', ago_ms: 4000 }] } },
    { id: 22, at: T(30), kind: 'tick', seq: 2, session: 's1', ip: '10.9.8.7', payload: { focused: false, tamper: { patched: ['fetch'] } } },
  ],
  consents: [{ at: T(-3), version: '2026-12-04.2', ip: '223.181.62.184' }],
  messages: [{ id: 5, at: T(60), kind: 'warning', body: 'Eyes on screen', by: 'Admin' }],
  review: { status: 'suspicious', note: 'phone', decided_at: T(400), by: 'Admin' },
  result: { marks_obtained: 2, marks_total: 10, score_pct: 20, grading_status: 'ai_graded', graded_at: T(146) },
  code_misses: [{ at: T(-60), code: 'PHY-XXXX' }],
};

describe('attempt logs mapper', () => {
  const m = mapAttemptLogs(RAW);

  it('identity: public IPs, private IP not available, browser id, device', () => {
    const row = (l) => m.identity.find((r) => r.label === l);
    assert.equal(row('Public IPs').value, '223.181.62.184, 10.9.8.7');
    assert.equal(row('Private IP').value, 'Not available');
    assert.match(row('Private IP').note, /never reveal/);
    assert.equal(row('Browser ID').value, 'ecf57181-aaaa');
    assert.equal(row('Browser').value, 'Google Chrome 158');
    assert.equal(row('Screen').value, '1710 × 1112 · one screen');
  });

  it('every record becomes one entry, oldest first, with offsets from the start', () => {
    assert.equal(m.entries.length, 4 + 1 + 3 + 1 + 1 + 1 + 1 + 1 + 1); // logs, flag, telemetry, answer, consent, message, review, result, code miss
    const titles = m.entries.map((e) => `${formatOffset(e.offset)} ${e.title}`);
    assert.equal(titles[0], '−01:00 Wrong exam code typed');
    assert.ok(titles.includes('+00:11 Picked B on Q2'), 'answer time = tick time - ago');
    assert.ok(titles.includes('+00:24 Phone or book detected'));
    assert.ok(titles.includes('+06:40 Review: suspicious by Admin'));
  });

  it('plain summaries', () => {
    const by = (t) => m.entries.find((e) => e.type === t);
    assert.equal(by('TAB_SWITCH').summary, 'Left the exam window (another app or window).');
    assert.equal(by('WINDOW_FOCUS').summary, 'Came back after 12.5 s.');
    assert.equal(by('WINDOW_FOCUS').title, 'Back on the exam');
    assert.equal(by('KEYBOARD_SHORTCUT').summary, 'Pressed Cmd + c.');
    assert.equal(by('SUSPICIOUS_OBJECT_DETECTED').summary, 'Seen: cell phone (63%).');
    assert.equal(by('SUSPICIOUS_OBJECT_DETECTED').severity, 'danger');
    assert.equal(by('EXAM_SUBMITTED').summary, 'Score 20% · reason: last question button');
    assert.match(by('RESULT').summary, /2 \/ 10 marks/);
  });

  it('15 s checks: replaced functions are red, IP shown', () => {
    const ticks = m.entries.filter((e) => e.category === 'checks');
    assert.equal(ticks.length, 2);
    assert.equal(ticks[1].severity, 'danger');
    assert.match(ticks[1].summary, /not focused.*replaced functions: fetch.*IP 10\.9\.8\.7/);
  });

  it('categories with counts; filtering and search', () => {
    const count = Object.fromEntries(m.categories.map((c) => [c.key, c.count]));
    assert.deepEqual(count, { exam: 1, browser: 3, webcam: 1, answers: 1, proctor: 2, device: 1, checks: 2, system: 3 });
    assert.equal(filterLogEntries(m.entries, new Set(['webcam'])).length, 1);
    assert.equal(filterLogEntries(m.entries, null, '10.9.8.7').length, 1);
    assert.equal(filterLogEntries(m.entries, null, 'cell phone').length, 1);
  });

  it('hidden noise fields, helpers, empty input', () => {
    assert.deepEqual(detailFields({ exam_id: 'x', away_ms: 5, nested: { a: 1 }, ok: true }), [
      { label: 'Away ms', value: '5' },
      { label: 'Nested', value: '{"a":1}' },
      { label: 'Ok', value: 'Yes' },
    ]);
    assert.equal(humanize('tab_switch'), 'Tab switch');
    assert.equal(formatOffset(3725), '+1:02:05');
    const empty = mapAttemptLogs(null);
    assert.deepEqual(empty.entries, []);
    assert.equal(empty.identity.find((r) => r.label === 'Public IP').value, '—');
  });
});
