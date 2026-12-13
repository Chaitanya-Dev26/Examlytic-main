import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PASS_MAX_AGE_MS, hasPass, markStep, mayOpenAttempt, passKey } from '../src/student/pages/checkInPass.js';

describe('check-in pass', () => {
  const t = 5_000_000;
  it('needs the device check, then the agreement', () => {
    const checked = markStep(null, 'checked', t);
    assert.equal(hasPass(checked, t + 10), false);
    const both = markStep(checked, 'agreed', t + 1000);
    assert.equal(hasPass(both, t + 2000), true);
    assert.equal(hasPass(markStep(null, 'agreed', t), t), false);
  });
  it('an agreement from before the device check does not count', () => {
    const v = JSON.stringify({ checked: t + 5000, agreed: t });
    assert.equal(hasPass(v, t + 6000), false);
  });
  it('an old device check expires', () => {
    const v = markStep(markStep(null, 'checked', t), 'agreed', t + 1);
    assert.equal(hasPass(v, t + PASS_MAX_AGE_MS + 10), false);
  });
  it('broken or unknown values', () => {
    assert.equal(hasPass('nope', t), false);
    assert.equal(hasPass(null, t), false);
    assert.equal(markStep(null, 'other', t), null);
    assert.equal(passKey('abc'), 'examlytic-checkin-abc');
  });
  it('resuming and admins / testers never need it', () => {
    assert.equal(mayOpenAttempt({ resumable: true }), true);
    assert.equal(mayOpenAttempt({ exempt: true }), true);
    assert.equal(mayOpenAttempt({}), false);
    const ok = markStep(markStep(null, 'checked', t), 'agreed', t + 1);
    assert.equal(mayOpenAttempt({ raw: ok, now: t + 2 }), true);
  });
});
