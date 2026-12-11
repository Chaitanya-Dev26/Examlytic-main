import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { browserLabel, formatSpan, mapAttemptInsights, mapConnections, mapPastes, osLabel } from '../src/admin-v2/data/mappers/insights.js';

const SUMMARY = {
  counts: { TAB_SWITCH: 3, COPY_CUT_PASTE: 1 },
  episodes: { 'LOOKING_AWAY:Left': { count: 2, total_seconds: 4.2 } },
  away_seconds: 75,
  pastes: 1,
  typing: { bursts: 1, dumps_after_pause: 0, paste_attempts: 1, robotic_questions: ['w1'] },
  tamper: {
    ticks: 30,
    page_loads: 2,
    patched: ['fetch'],
    worker_mismatch: ['tz'],
    gaps: [
      { from: '2026-12-04T10:00:00Z', to: '2026-12-04T10:04:00Z', seconds: 240, alive_during: true },
      { from: '2026-12-04T10:20:00Z', to: '2026-12-04T10:21:30Z', seconds: 90, alive_during: false },
    ],
    blocked_gaps: 1,
  },
  device: {
    device_ids: ['aaaaaaaa-1111', 'bbbbbbbb-2222'],
    ips: ['203.0.113.7'],
    device_changed: true,
    latest: {
      user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      client_hints: { platform: 'macOS', platformVersion: '15.1.0', fullVersionList: [{ brand: 'Not A(Brand', version: '8' }, { brand: 'Chromium', version: '131.0' }, { brand: 'Google Chrome', version: '131.0.6778' }] },
      screen: { width: 1512, height: 982, is_extended: true },
      gpu: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
      cpu_cores: 8,
      memory_gb: 8,
      timezone: 'Asia/Kolkata',
      languages: ['en-IN'],
    },
    media_devices: [
      { kind: 'videoinput', label: 'FaceTime HD Camera' },
      { kind: 'videoinput', label: 'FaceTime HD Camera' },
      { kind: 'audioinput', label: 'MacBook Air Microphone' },
    ],
  },
  shared_devices: [
    { student_id: 's2', user_name: 'Rahul S', attempt_id: 'a2', same_exam: true, same_time: true, from: '2026-12-04T10:10:00Z', to: '2026-12-04T10:20:00Z' },
  ],
  shared_devices_total: 1,
  network: { exam_students: 3, ips: [{ ip: '203.0.113.7', others: 2, students: [{ student_id: 's3', user_name: 'Asha K' }, { student_id: 's2', user_name: 'Rahul S' }] }] },
  consent: { version: '2026-12-04', accepted_at: '2026-12-04T09:58:00Z', ip: '203.0.113.7' },
};

describe('attempt insights mapper', () => {
  const m = mapAttemptInsights(SUMMARY, [
    { id: 1, created_at: '2026-12-04T10:05:00Z', event_details: { type: 'paste', pasted_length: 312, pasted_text: 'Newton said' } },
    { id: 2, created_at: '2026-12-04T10:06:00Z', event_details: { type: 'copy' } },
  ]);

  it('five headline numbers with tones', () => {
    const by = Object.fromEntries(m.stats.map((s) => [s.key, s]));
    assert.deepEqual(by.away, { key: 'away', label: 'Time away', value: '1 min 15 s', hint: '3 tab switches', tone: 'danger' });
    assert.equal(by.webcam.value, '4.2 s');
    assert.equal(by.webcam.tone, 'warning');
    assert.equal(by.paste.value, '1');
    assert.equal(by.typing.value, '2');
    assert.equal(by.typing.tone, 'danger');
    assert.equal(by.blocked.value, '1');
    assert.equal(by.blocked.hint, 'Longest 4 min');
  });

  it('signals: serious first, connection drops and reloads last', () => {
    const titles = m.signals.map((s) => `${s.severity}: ${s.title}`);
    assert.deepEqual(titles.slice(0, 4), [
      'danger: Browser functions were replaced',
      'danger: Checks went silent for 4 min',
      'danger: Same browser at the same time as Rahul S',
      'danger: Machine-like typing',
    ]);
    assert.ok(!titles.some((t) => /network/i.test(t)), 'a shared network is never a signal');
    assert.ok(titles.includes('danger: Away from the exam for 1 min 15 s'));
    assert.equal(m.signals.find((s) => s.title === 'Webcam flags for 4.2 s').detail, 'Looking away (left) ×2.');
    assert.ok(titles.includes('warning: Changed device mid-exam'));
    assert.ok(titles.includes('warning: Second screen connected'));
    assert.ok(m.signals.find((s) => s.title === 'Browser hides its real settings').detail.includes('timezone'));
    assert.deepEqual(titles.slice(-2), ['neutral: Connection dropped 1 time', 'neutral: Page opened 2 times']);
    assert.equal(m.concerns, m.signals.length - 2);
  });

  it('device & network rows: red only for the same browser at the same time', () => {
    assert.deepEqual(
      m.links.map((l) => [l.severity, l.title]),
      [
        ['danger', 'Same browser at the same time as Rahul S'],
        ['neutral', 'Same network as Asha K and Rahul S'],
      ],
    );
    assert.equal(m.flaggedLinks, 1);
  });

  it('device rows, cameras and mics, consent', () => {
    const row = (label) => m.device.rows.find((r) => r.label === label);
    assert.equal(row('Browser').value, 'Google Chrome 131');
    assert.equal(row('System').value, 'macOS 15');
    assert.equal(row('Screen').value, '1512 × 982 · more than one screen');
    assert.equal(row('Screen').tone, 'warning');
    assert.equal(row('Graphics').value, 'Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version');
    assert.equal(row('Device ID').value, 'aaaaaaaa, bbbbbbbb');
    assert.deepEqual(m.device.cameras, ['FaceTime HD Camera']);
    assert.deepEqual(m.device.mics, ['MacBook Air Microphone']);
    assert.deepEqual(m.consent, { version: '2026-12-04', at: '2026-12-04T09:58:00Z' });
  });

  it('only pastes (not copy / cut) are listed, with their text', () => {
    assert.deepEqual(m.pastes, [{ id: 1, at: '2026-12-04T10:05:00Z', length: 312, text: 'Newton said' }]);
  });

  it('a clean attempt: all clear, no signals', () => {
    const clean = mapAttemptInsights({ tamper: { ticks: 40, page_loads: 1, gaps: [] }, device: { latest: { user_agent: 'x' } } });
    assert.equal(clean.available, true);
    assert.equal(clean.concerns, 0);
    assert.deepEqual(clean.signals, []);
    assert.ok(clean.stats.every((s) => s.tone === 'success'));
  });

  it('an attempt from before Phase 6 is "not available"; null input does not throw', () => {
    assert.equal(mapAttemptInsights({ tamper: { ticks: 0 }, device: {} }).available, false);
    assert.equal(mapAttemptInsights(null).available, false);
    assert.deepEqual(mapPastes(null), []);
  });
});

describe('labels', () => {
  it('browser and system from the user agent when there are no client hints', () => {
    const edge = { user_agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36 Edg/131.0' };
    assert.equal(browserLabel(edge), 'Microsoft Edge 131');
    assert.equal(osLabel(edge), 'Windows');
    assert.equal(osLabel({ client_hints: { platform: 'Windows', platformVersion: '15.0.0' } }), 'Windows 11');
    assert.equal(browserLabel({}), '—');
  });

  it('a tab switch without a measured return is "Not timed"', () => {
    const m = mapAttemptInsights({ counts: { TAB_SWITCH: 1 }, tamper: { ticks: 3 } });
    assert.equal(m.stats[0].value, 'Not timed');
    assert.equal(m.signals[0].title, 'Left the exam tab');
  });

  it('formatSpan', () => {
    assert.deepEqual([formatSpan(0), formatSpan(12.54), formatSpan(60), formatSpan(95), formatSpan(3720)], ['0 s', '12.5 s', '1 min', '1 min 35 s', '1 h 2 min']);
  });
});

describe('fairness in college conditions (rule 6)', () => {
  const base = { tamper: { ticks: 40, page_loads: 1, gaps: [] }, device: { latest: { user_agent: 'x' } } };

  it('a whole class on campus Wi-Fi: one grey line, no concern, no names', () => {
    const m = mapAttemptInsights({
      ...base,
      network: { exam_students: 84, ips: [{ ip: '10.1.1.1', others: 83, students: [{ student_id: 'a', user_name: 'A' }] }] },
      shared_devices: [],
    });
    assert.equal(m.concerns, 0);
    assert.equal(m.flaggedLinks, 0);
    assert.deepEqual(m.links.map((l) => [l.severity, l.title]), [['neutral', 'Shared network with 83 other students in this exam']]);
  });

  it('a lab computer used by another student at another time is grey', () => {
    const m = mapAttemptInsights({
      ...base,
      shared_devices: [{ student_id: 's3', user_name: 'Asha K', same_exam: true, same_time: false, from: '2026-12-04T10:30:00Z', to: '2026-12-04T11:00:00Z' }],
      shared_devices_total: 1,
      network: { ips: [] },
    });
    assert.equal(m.concerns, 0);
    assert.equal(m.links[0].severity, 'neutral');
    assert.equal(m.links[0].title, 'Same browser as Asha K, at another time');
  });

  it('the same browser in another exam is grey, even at the same time', () => {
    const rows = mapConnections({
      shared_devices: [{ student_id: 's4', user_name: 'Dev', same_exam: false, same_time: true, exam_title: 'Chemistry quiz' }],
      shared_devices_total: 3,
    });
    assert.deepEqual(rows.map((r) => r.severity), ['neutral', 'neutral']);
    assert.match(rows[0].detail, /Chemistry quiz/);
    assert.equal(rows[1].title, '2 more students used this browser');
  });

  it('two accounts in one browser during the same exam is red and counted', () => {
    const m = mapAttemptInsights({
      ...base,
      shared_devices: [
        { student_id: 's2', user_name: 'Rahul S', same_exam: true, same_time: false },
        { student_id: 's2', user_name: 'Rahul S', same_exam: true, same_time: true },
      ],
    });
    assert.equal(m.concerns, 1);
    assert.equal(m.flaggedLinks, 1);
    assert.equal(m.links.length, 1, 'one row per student');
    assert.equal(m.signals[0].title, 'Same browser at the same time as Rahul S');
  });

  it('a hotspot (few students) is named, still grey', () => {
    const rows = mapConnections({ network: { ips: [{ ip: '1.2.3.4', others: 2, students: [{ user_name: 'Priya' }, { user_name: 'Rahul' }] }] } });
    assert.deepEqual(rows.map((r) => [r.severity, r.title]), [['neutral', 'Same network as Priya and Rahul']]);
  });

  it('an older summary (links, no times) never turns red', () => {
    const m = mapAttemptInsights({
      ...base,
      links: [
        { student_id: 's2', user_name: 'Rahul S', same_exam: true, via: 'device' },
        { student_id: 's3', user_name: 'Asha K', same_exam: true, via: 'ip' },
      ],
    });
    assert.equal(m.concerns, 0);
    assert.ok(m.links.every((l) => l.severity === 'neutral'));
  });
});
