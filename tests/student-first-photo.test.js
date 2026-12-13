import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { enrollOutcome, gateDecision, idCardRegistered, photoOkKey } from '../src/student/pages/firstPhotoRules.js';

describe('first photo: when to ask', () => {
  it('only students, only with the face service, only once known to be missing', () => {
    assert.equal(gateDecision({ role: 'admin', configured: true }), 'pass');
    assert.equal(gateDecision({ role: 'student', configured: false }), 'pass');
    assert.equal(gateDecision({ role: 'student', configured: true, cachedOk: true }), 'pass');
    assert.equal(gateDecision({ role: 'student', configured: true }), 'check');
    assert.equal(gateDecision({ role: 'student', configured: true, status: 'needed' }), 'ask');
    assert.equal(gateDecision({ role: 'student', configured: true, status: 'not_needed' }), 'pass');
  });
  it('a service that can\'t answer never stops the student', () => {
    assert.equal(gateDecision({ role: 'student', configured: true, status: 'error' }), 'pass');
  });
  it('key per student', () => {
    assert.equal(photoOkKey('u1'), 'examlytic-photo-ok-u1');
  });
});

describe('the exam\'s identity check: ID card step only with a registered card', () => {
  it('card registered with the first photo', () => {
    assert.equal(idCardRegistered({ needed: false, id_card: true }), true);
  });
  it('no card, no photo yet, an old face service, or no answer', () => {
    assert.equal(idCardRegistered({ needed: false, id_card: false }), false);
    assert.equal(idCardRegistered({ needed: true, id_card: true }), false);
    assert.equal(idCardRegistered({ needed: false }), false);
    assert.equal(idCardRegistered(null), false);
  });
});

describe('first photo: after sending it', () => {
  it('saved, or already saved', () => {
    assert.equal(enrollOutcome({ status: 'enrolled' }).next, 'done');
    assert.equal(enrollOutcome(null, { code: 'ALREADY_ENROLLED' }).next, 'done');
  });
  it('a bad photo is taken again; a failed head turn is done again', () => {
    assert.deepEqual(enrollOutcome({ status: 'retry', reason: 'MULTIPLE_FACES_DETECTED', message: 'Only you.' }), { next: 'photo', message: 'Only you.' });
    assert.equal(enrollOutcome({ status: 'retry', reason: 'NOT_SAME_PERSON', message: 'x' }).next, 'photo');
    assert.equal(enrollOutcome({ status: 'retry', reason: 'LIVENESS_FAILED', message: 'Turn more.' }).next, 'turn');
    assert.equal(enrollOutcome(null, { code: 'CHALLENGE_EXPIRED' }).next, 'turn');
  });
  it('service down: carry on; too many tries: wait', () => {
    assert.equal(enrollOutcome(null, { code: 'UNAVAILABLE' }).next, 'down');
    assert.equal(enrollOutcome(null, { code: 'HTTP_502' }).next, 'down');
    assert.equal(enrollOutcome(null, { code: 'TOO_MANY_TRIES' }).next, 'error');
  });
});
