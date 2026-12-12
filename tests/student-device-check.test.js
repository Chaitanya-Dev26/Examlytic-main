import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserVersion, buildDeviceRows, lightingFrom } from '../src/student/pages/deviceCheckRows.js';
import { resolveDeviceChecks } from '../src/services/proctoring/checks.js';

const policy = resolveDeviceChecks(null); // defaults: browser flag, monitor/share/virtual cam block, automation/vm flag
const goodEnv = {
  browser: { ok: true, detail: { name: 'Chrome', mobile: false } },
  second_monitor: { ok: true },
  virtual_camera: { ok: true },
  automation: { ok: true },
  virtual_machine: { ok: true },
};
const base = {
  camera: { status: 'pass', label: 'FaceTime HD Camera', width: 1280, height: 720 },
  mic: { status: 'pass', label: 'MacBook Microphone', heard: true },
  screen: { status: 'shared', whole: true },
  connection: { status: 'ok', ms: 84 },
  env: goodEnv,
  policy,
};
const row = (out, key) => [...out.rows, ...out.hiddenRows].find((r) => r.key === key);
const shown = (out, key) => out.rows.some((r) => r.key === key);

test('everything good: continue allowed, every row passes', () => {
  const out = buildDeviceRows(base);
  assert.equal(out.canContinue, true);
  assert.equal(out.done, out.total);
  assert.equal(row(out, 'camera').detail, 'FaceTime HD Camera · 1280 × 720');
  assert.match(out.reason, /Everything looks good/);
});

test('waits for the screen share before continuing', () => {
  const out = buildDeviceRows({ ...base, screen: { status: 'idle', whole: null } });
  assert.equal(out.canContinue, false);
  assert.equal(row(out, 'screen').status, 'idle');
  assert.match(out.reason, /Share your screen/);
});

test('a blocked camera must be fixed', () => {
  const out = buildDeviceRows({ ...base, camera: { status: 'fail' } });
  assert.equal(out.canContinue, false);
  assert.match(out.reason, /Fix "Camera"/);
});

test('sharing a window blocks or is noted, as the exam is set', () => {
  const windowShare = { status: 'shared', whole: false };
  const blocked = buildDeviceRows({ ...base, screen: windowShare });
  assert.equal(row(blocked, 'screen').status, 'fail');
  assert.equal(blocked.canContinue, false);
  const noted = buildDeviceRows({ ...base, screen: windowShare, policy: { ...policy, share_surface: 'flag' } });
  assert.equal(row(noted, 'screen').status, 'warn');
  assert.equal(noted.canContinue, true);
});

test('flagged checks warn but allow continuing; blocked ones stop', () => {
  const vm = buildDeviceRows({ ...base, env: { ...goodEnv, virtual_machine: { ok: false } } });
  assert.equal(row(vm, 'virtual_machine').status, 'warn');
  assert.equal(vm.canContinue, true);
  assert.equal(shown(vm, 'virtual_machine'), false); // noted for the teacher, not shown
  assert.match(vm.reason, /Everything looks good/);
  const monitor = buildDeviceRows({ ...base, env: { ...goodEnv, second_monitor: { ok: false } } });
  assert.equal(row(monitor, 'second_monitor').status, 'fail');
  assert.equal(shown(monitor, 'second_monitor'), true); // a required check that fails is shown
  assert.equal(monitor.canContinue, false);
});

test('env still running: rows are checking and continue waits', () => {
  const out = buildDeviceRows({ ...base, env: null });
  assert.equal(row(out, 'browser').status, 'checking');
  assert.equal(row(out, 'automation').status, 'checking');
  assert.equal(out.canContinue, false);
});

test('a slow or unreachable server warns but does not block', () => {
  const slow = buildDeviceRows({ ...base, connection: { status: 'slow', ms: 2300 } });
  assert.equal(row(slow, 'connection').status, 'warn');
  assert.equal(slow.canContinue, true);
  const offline = buildDeviceRows({ ...base, connection: { status: 'offline' } });
  assert.equal(offline.canContinue, true);
});

test('only the five basic checks show when the teacher checks pass', () => {
  const out = buildDeviceRows({ ...base, ua: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36' });
  assert.deepEqual(out.rows.map((r) => r.key), ['browser', 'connection', 'camera', 'mic', 'screen']);
  assert.equal(out.total, 5);
  assert.equal(out.passed, 5);
  assert.equal(row(out, 'browser').metric, 'Chrome 131');
  assert.equal(row(out, 'connection').metric, '84 ms');
  assert.equal(row(out, 'camera').metric, '720p');
  assert.equal(row(out, 'mic').metric, 'Hearing you');
});

test('browserVersion and lightingFrom', () => {
  assert.equal(browserVersion('Mozilla/5.0 Chrome/131.0 Edg/131.0.2903'), 'Edge 131');
  assert.equal(browserVersion('Mozilla/5.0 Firefox/133.0'), '');
  assert.equal(lightingFrom(30).label, 'Too dark');
  assert.equal(lightingFrom(120).label, 'Good');
  assert.equal(lightingFrom(240).label, 'Very bright');
  assert.equal(lightingFrom(NaN), null);
});
