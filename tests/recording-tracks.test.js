import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSwitchableTrack, switchableTracksSupported } from '../src/services/proctoring/recordingTracks.js';

// A fake source track whose frames we push by hand.
function fakeTrack(name) {
  const track = {
    name,
    readyState: 'live',
    clones: [],
    clone() {
      const c = { name: `${name}-copy`, readyState: 'live', queue: [], waiters: [], stopped: false,
        stop() { this.readyState = 'ended'; this.stopped = true; this.waiters.splice(0).forEach((w) => w({ done: true })); } };
      track.clones.push(c);
      return c;
    },
    push(frame) {
      track.clones.filter((c) => c.readyState === 'live').forEach((c) => {
        const w = c.waiters.shift();
        if (w) w({ done: false, value: frame }); else c.queue.push(frame);
      });
    },
  };
  return track;
}

function fakeEnv() {
  const written = [];
  class Generator {
    constructor({ kind }) { this.kind = kind; this.readyState = 'live';
      this.writable = { getWriter: () => ({ write: async (f) => { written.push(f.id); }, close: async () => {} }) }; }
    stop() { this.readyState = 'ended'; }
  }
  class Processor {
    constructor({ track }) {
      this.readable = { getReader: () => ({
        read: () => (track.queue.length ? Promise.resolve({ done: false, value: track.queue.shift() })
          : track.readyState !== 'live' ? Promise.resolve({ done: true }) : new Promise((r) => track.waiters.push(r))),
        cancel: async () => { track.waiters.splice(0).forEach((w) => w({ done: true })); },
      }) };
    }
  }
  return { env: { Processor, Generator }, written };
}

const frame = (id) => ({ id, closed: false, close() { this.closed = true; } });
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('switchable recording track', () => {
  it('is off when the browser lacks the APIs', () => {
    assert.equal(switchableTracksSupported({}), false);
    assert.equal(createSwitchableTrack('video', {}), null);
  });

  it('records the first share, then the new share after a switch', async () => {
    const { env, written } = fakeEnv();
    const sw = createSwitchableTrack('video', env);
    const a = fakeTrack('a');
    const b = fakeTrack('b');
    assert.equal(sw.setSource(a), true);
    a.push(frame('a1')); await tick();
    assert.equal(sw.setSource(b), true);
    assert.equal(a.clones[0].stopped, true, 'our copy of the old share is stopped');
    a.push(frame('a2')); b.push(frame('b1')); await tick();
    assert.deepEqual(written, ['a1', 'b1']);
    sw.stop();
    assert.equal(sw.track.readyState, 'ended');
    assert.equal(b.clones[0].stopped, true);
  });

  it('holds still when the share ended, and refuses an ended track', async () => {
    const { env } = fakeEnv();
    const sw = createSwitchableTrack('video', env);
    const a = fakeTrack('a');
    sw.setSource(a);
    a.clones[0].stop();
    assert.equal(sw.hasSource(), false);
    assert.equal(sw.setSource({ readyState: 'ended', clone() { throw new Error('no'); } }), false);
    assert.equal(sw.setSource(null), false);
  });
});
