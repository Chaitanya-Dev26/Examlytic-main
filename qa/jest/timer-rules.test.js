import { describe, test, expect } from '@jest/globals';
import { secondsUntil, remainingSeconds, shouldSendHeartbeat, autoSubmitRetryDelay, readSubmitResult, attemptOnOpen, HEARTBEAT_QUIET_MS } from '../../src/services/examRules.js';

describe('exam timer and submit rules', () => {
  test('secondsUntil floors and never goes negative', () => {
    expect(secondsUntil(10999, 0)).toBe(10);
    expect(secondsUntil(0, 5000)).toBe(0);
  });
  test('remainingSeconds counts down from started_at', () => {
    expect(remainingSeconds(0, 3600, 60000)).toBe(3540);
  });
  test('remainingSeconds boundary: exactly at deadline = 0, after = 0, clock skew before start = full duration', () => {
    expect(remainingSeconds(0, 60, 60000)).toBe(0);
    expect(remainingSeconds(0, 60, 99999)).toBe(0);
    expect(remainingSeconds(10000, 60, 0)).toBe(60);
  });
  test('heartbeat is paused while finishing and in the final quiet window', () => {
    expect(shouldSendHeartbeat({ finishing: true, now: 0 })).toBe(false);
    expect(shouldSendHeartbeat({ expiresAt: 10000, now: 10000 - HEARTBEAT_QUIET_MS })).toBe(false);
    expect(shouldSendHeartbeat({ expiresAt: 10000, now: 10000 - HEARTBEAT_QUIET_MS - 1 })).toBe(true);
    expect(shouldSendHeartbeat({ now: 5 })).toBe(true);
  });
  test('auto-submit retry backs off 4s, 8s, 16s then caps at 20s', () => {
    expect([0, 1, 2, 3, 99].map(autoSubmitRetryDelay)).toEqual([4000, 8000, 16000, 20000, 20000]);
  });
  test('autoSubmitRetryDelay tolerates junk input', () => {
    expect(autoSubmitRetryDelay(-3)).toBe(4000);
    expect(autoSubmitRetryDelay('x')).toBe(4000);
  });
  test('readSubmitResult: refusal keeps answers local and maps status', () => {
    expect(readSubmitResult({ success: false, error: 'EXAM_EXPIRED' })).toEqual({ refused: true, closedStatus: 'expired', score: null });
    expect(readSubmitResult({ success: false, status: 'terminated' }).closedStatus).toBe('terminated');
  });
  test('readSubmitResult: success passes score through, null stays null (no fake 0)', () => {
    expect(readSubmitResult({ success: true, score: 80 }).score).toBe(80);
    expect(readSubmitResult({ success: true }).score).toBeNull();
    expect(readSubmitResult(null).refused).toBe(false);
  });
  test('attemptOnOpen resumes an in-progress attempt with time left (refresh)', () => {
    expect(attemptOnOpen({ status: 'in_progress', startMs: 0, durationSeconds: 600, now: 100000 })).toEqual({ action: 'resume', remaining: 500 });
  });
  test('attemptOnOpen blocks a second attempt unless a retake is allowed', () => {
    expect(attemptOnOpen({ status: 'expired', startMs: 0, durationSeconds: 60, now: 999999 })).toEqual({ action: 'done', attemptStatus: 'expired' });
    expect(attemptOnOpen({ status: 'terminated', startMs: 0, durationSeconds: 60, now: 999999 }).attemptStatus).toBe('terminated');
    expect(attemptOnOpen({ status: 'expired', startMs: 0, durationSeconds: 60, now: 999999, mayStartAgain: true })).toEqual({ action: 'fresh', remaining: 60 });
  });
});
