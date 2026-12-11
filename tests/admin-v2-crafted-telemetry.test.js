// A student's browser writes telemetry snapshots, exam_logs details and
// exam_flags metadata, so a cheater can send any shape. The admin mappers must
// never throw on them, and everything they hand to the page must be plain text
// or a number: an object rendered by React would blank the admin's screen.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mapAttemptInsights } from '../src/admin-v2/data/mappers/insights.js';
import { mapAttemptLogs } from '../src/admin-v2/data/mappers/attemptLogs.js';

const odd = [{}, { a: 1 }, [], [{}], null, true, 7, 'text'];

/** A snapshot whose every field has the given odd value. */
const snapshot = (v) => ({
  device_id: v, user_agent: v, platform: v, gpu: v, timezone: v, languages: v, cpu_cores: v, memory_gb: v,
  screen: v, connection: v, permissions: v,
  client_hints: { platform: v, platformVersion: v, fullVersionList: [{ brand: v, version: v }, v] },
  media_devices: [{ kind: 'videoinput', label: v }, { kind: 'audioinput', label: v }, v],
});

/** Every value the page shows from a mapped result. */
function shown(value, path = '', out = []) {
  if (Array.isArray(value)) value.forEach((v, i) => shown(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) {
    if (k !== 'raw') shown(v, `${path}.${k}`, out);
  }
  else out.push([path, value]);
  return out;
}
const renderable = (v) => v === null || v === undefined || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

describe('Crafted browser data never breaks the admin panels', () => {
  for (const v of odd) {
    it(`Attempt insights with ${JSON.stringify(v)} in every snapshot field`, () => {
      const out = mapAttemptInsights({
        device: { latest: snapshot(v), media_devices: snapshot(v).media_devices, device_ids: ['x'], ips: [] },
        tamper: { worker_mismatch: ['__proto__', 'constructor', 'tz'], patched: [], gaps: [] },
        typing: {}, counts: {}, episodes: {},
      });
      for (const [path, value] of shown(out)) assert.ok(renderable(value), `${path} is ${typeof value}`);
      assert.match(out.signals.find((s) => s.title === 'Browser hides its real settings').detail, /different __proto__, constructor, timezone than/);
    });

    it(`Attempt logs with ${JSON.stringify(v)} in details and snapshots`, () => {
      const details = { message: v, objects: [v, { class: v, label: v }], details: { objects: [v] }, kind: v, reason: v, direction: v, type: v };
      const out = mapAttemptLogs({
        attempt: { started_at: '2026-12-05T10:00:00Z' },
        logs: ['TAB_SWITCH', 'WINDOW_BLUR', 'PROCTOR_EPISODE_ENDED', 'SUSPICIOUS_OBJECT_DETECTED', 'LOOKING_AWAY', 'EXAM_ENDED', 'ENVIRONMENT_CHECKED']
          .map((type, i) => ({ id: i, at: '2026-12-05T10:01:00Z', type, details })),
        flags: [{ id: 1, at: '2026-12-05T10:02:00Z', type: 'SUSPICIOUS_OBJECT_DETECTED', details }],
        telemetry: [
          { id: 1, at: '2026-12-05T10:00:05Z', kind: 'snapshot', session: 's', seq: 1, payload: snapshot(v) },
          { id: 2, at: '2026-12-05T10:00:20Z', kind: 'tick', session: 's', seq: 2, payload: { answers: [v, { q: v, ago_ms: 5, value: v }], tamper: { patched: v } } },
        ],
      });
      for (const [path, value] of shown(out)) assert.ok(renderable(value), `${path} is ${typeof value}`);
    });
  }
});
