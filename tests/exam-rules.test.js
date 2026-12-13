import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HEARTBEAT_QUIET_MS, attemptOnOpen, autoSubmitRetryDelay, readSubmitResult,
  remainingSeconds, secondsUntil, shouldSendHeartbeat,
} from '../src/services/examRules.js';

describe('exam rules (the code ExamAttempt.jsx runs)', () => {
  it('heartbeats pause while submitting and in the last 3 seconds', () => {
    const expiresAt = 100_000;
    assert.equal(shouldSendHeartbeat({ expiresAt, now: 50_000 }), true);
    assert.equal(shouldSendHeartbeat({ expiresAt, now: expiresAt - HEARTBEAT_QUIET_MS - 1 }), true);
    assert.equal(shouldSendHeartbeat({ expiresAt, now: expiresAt - HEARTBEAT_QUIET_MS }), false);
    assert.equal(shouldSendHeartbeat({ expiresAt, now: expiresAt + 5000 }), false);
    assert.equal(shouldSendHeartbeat({ finishing: true, expiresAt, now: 0 }), false);
    assert.equal(shouldSendHeartbeat({ expiresAt: null, now: 1 }), true);
  });

  it('auto-submit retries at 4, 8, 16, then 20 seconds', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 50].map(autoSubmitRetryDelay), [4000, 8000, 16000, 20000, 20000, 20000]);
    assert.equal(autoSubmitRetryDelay(undefined), 4000);
  });

  it('a refused submit keeps the answers and says how the exam ended', () => {
    assert.deepEqual(readSubmitResult({ success: false, error: 'EXAM_EXPIRED' }), { refused: true, closedStatus: 'expired', score: null });
    assert.deepEqual(readSubmitResult({ success: false, error: 'ATTEMPT_CLOSED', status: 'terminated', score: 9 }), { refused: true, closedStatus: 'terminated', score: null });
    assert.deepEqual(readSubmitResult({ success: true, score: 7 }), { refused: false, closedStatus: null, score: 7 });
    assert.deepEqual(readSubmitResult({ success: true }), { refused: false, closedStatus: null, score: null });
  });

  it('time left is counted on the given (server) clock', () => {
    assert.equal(secondsUntil(10_500, 0), 10);
    assert.equal(secondsUntil(0, 5000), 0);
    assert.equal(remainingSeconds(0, 3600, 900_000), 2700);
    assert.equal(remainingSeconds(0, 60, 999_999), 0);
  });

  it('opening the page: resume, done or (admins / testers / retakes) fresh', () => {
    const now = 10_000_000;
    assert.equal(attemptOnOpen({ status: 'interrupted', startMs: now - 600_000, durationSeconds: 3600, now }).action, 'resume');
    assert.deepEqual(attemptOnOpen({ status: 'in_progress', startMs: 0, durationSeconds: 3600, now }), { action: 'done', attemptStatus: 'expired' });
    assert.deepEqual(attemptOnOpen({ status: 'terminated', startMs: now, durationSeconds: 3600, now }), { action: 'done', attemptStatus: 'terminated' });
    assert.deepEqual(attemptOnOpen({ status: 'in_progress', startMs: 0, durationSeconds: 3600, now, mayStartAgain: true }), { action: 'fresh', remaining: 3600 });
  });
});
