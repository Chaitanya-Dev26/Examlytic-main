import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { RECORDING_BITS, SCREEN_VIDEO, hasScreenShare, isLiveShare, limitScreenShare, keepScreenShare, releaseScreenShare, takeScreenShare, takeScreenShareWithReason } from '../src/services/proctoring/screenShare.js';

function fakeStream() {
  const track = { readyState: 'live', stopped: false, stop() { this.readyState = 'ended'; this.stopped = true; } };
  return {
    track,
    get active() { return track.readyState === 'live'; },
    getVideoTracks: () => [track],
    getTracks: () => [track],
  };
}

describe('one screen share for the whole check-in', () => {
  beforeEach(() => releaseScreenShare());

  it('the exam page takes the share kept by the device check, once', () => {
    const s = fakeStream();
    keepScreenShare(s);
    assert.equal(hasScreenShare(), true);
    assert.equal(takeScreenShare(), s);
    assert.equal(takeScreenShare(), null, 'taken already');
    assert.equal(s.track.stopped, false, 'taking it does not stop it');
  });

  it('a share the student stopped is not used (the exam page asks again)', () => {
    const s = fakeStream();
    keepScreenShare(s);
    s.track.stop();
    assert.equal(hasScreenShare(), false);
    assert.equal(takeScreenShare(), null);
  });

  it('sharing again replaces and stops the older share', () => {
    const a = fakeStream();
    const b = fakeStream();
    keepScreenShare(a);
    keepScreenShare(b);
    assert.equal(a.track.stopped, true);
    assert.equal(takeScreenShare(), b);
  });

  it('release stops it (student went back to the exam code page)', () => {
    const s = fakeStream();
    keepScreenShare(s);
    releaseScreenShare();
    assert.equal(s.track.stopped, true);
    assert.equal(takeScreenShare(), null);
  });

  it('nothing kept, or a broken object: no share', () => {
    assert.equal(takeScreenShare(), null);
    assert.equal(isLiveShare(null), false);
    assert.equal(isLiveShare({ active: true, getVideoTracks() { throw new Error('x'); } }), false);
  });
});


describe('screen size and recording size', () => {
  it('1280×720 at 24 frames a second', () => {
    assert.equal(SCREEN_VIDEO.width.max, 1280);
    assert.equal(SCREEN_VIDEO.height.max, 720);
    assert.equal(SCREEN_VIDEO.frameRate.max, 24);
  });

  it('a 2-minute recording is at most about 6.5 MB', () => {
    const mb = ((RECORDING_BITS.video + RECORDING_BITS.audio) * 120) / 8 / 1e6;
    assert.ok(mb >= 6 && mb <= 7, `${mb} MB`);
  });

  it('a kept share is brought down to that size; failures are ignored', async () => {
    let got = null;
    const ok = await limitScreenShare({ getVideoTracks: () => [{ applyConstraints: async (c) => { got = c; } }] });
    assert.equal(ok, true);
    assert.equal(got, SCREEN_VIDEO);
    assert.equal(await limitScreenShare({ getVideoTracks: () => [{ applyConstraints: async () => { throw new Error('x'); } }] }), false);
    assert.equal(await limitScreenShare(null), false);
  });
});

describe('takeScreenShareWithReason', () => {
  beforeEach(() => releaseScreenShare());
  it('gives the kept share once, then says there is none', () => {
    const s = fakeStream();
    keepScreenShare(s);
    assert.deepEqual(takeScreenShareWithReason(), { stream: s, reason: 'kept' });
    assert.deepEqual(takeScreenShareWithReason(), { stream: null, reason: 'none' });
  });
  it('says when the kept share had ended', () => {
    const s = fakeStream();
    keepScreenShare(s);
    s.getVideoTracks()[0].stop();
    assert.deepEqual(takeScreenShareWithReason(), { stream: null, reason: 'ended' });
  });
  it('none when nothing was kept', () => {
    assert.deepEqual(takeScreenShareWithReason(), { stream: null, reason: 'none' });
  });
});
