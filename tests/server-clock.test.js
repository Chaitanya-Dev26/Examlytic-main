import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { isServerClockSynced, noteServerTime, resetServerClock, serverOffset } from '../src/services/serverClock.js';

describe('server clock', () => {
  beforeEach(() => resetServerClock());

  it('starts at the computer clock, unsynced', () => {
    assert.equal(serverOffset(), 0);
    assert.equal(isServerClockSynced(), false);
  });

  it('a laptop 2 minutes slow: the server is 120 s ahead', () => {
    const sent = 1_000_000;
    const got = sent + 200; // 200 ms round trip, server answered at the midpoint
    assert.equal(noteServerTime(new Date(sent + 100 + 120_000).toISOString(), sent, got), true);
    assert.equal(serverOffset(), 120_000);
    assert.equal(isServerClockSynced(), true);
  });

  it('ignores slow replies and bad values', () => {
    assert.equal(noteServerTime(new Date(5_000_000).toISOString(), 0, 6000), false);
    assert.equal(noteServerTime('not a date', 0, 100), false);
    assert.equal(noteServerTime(null, 0, 100), false);
    assert.equal(isServerClockSynced(), false);
  });

  it('keeps steady through small jitter, follows a real change', () => {
    noteServerTime(10_000 + 50, 0, 100); // offset 10 000
    noteServerTime(20_000 + 10_400, 20_000, 20_100); // 10 350: under 1 s, ignored
    assert.equal(serverOffset(), 10_000);
    noteServerTime(40_000 + 50 - 60_000, 40_000, 40_100); // laptop clock fixed by the OS
    assert.equal(serverOffset(), -60_000);
  });
});
