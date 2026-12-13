import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { enterFullscreen, exitFullscreen, isFullscreen } from '../src/utils/fullscreen.js';

// A fake document: requestFullscreen succeeds, refuses (no click) or is missing.
function fakeDoc(mode = 'ok') {
  const doc = { fullscreenElement: null, asked: 0, exited: 0 };
  doc.documentElement = {};
  if (mode === 'ok') doc.documentElement.requestFullscreen = async () => { doc.asked += 1; doc.fullscreenElement = doc.documentElement; };
  if (mode === 'refuse') doc.documentElement.requestFullscreen = async () => { doc.asked += 1; throw new TypeError('Permissions check failed'); };
  if (mode === 'webkit') doc.documentElement.webkitRequestFullscreen = async () => { doc.asked += 1; doc.webkitFullscreenElement = doc.documentElement; };
  doc.exitFullscreen = async () => { doc.exited += 1; doc.fullscreenElement = null; };
  return doc;
}

describe('fullscreen helper', () => {
  it('turns fullscreen on when the browser allows it', async () => {
    const doc = fakeDoc('ok');
    assert.equal(await enterFullscreen(doc), true);
    assert.equal(isFullscreen(doc), true);
  });

  it('returns false (never throws) when the browser refuses, e.g. no click', async () => {
    const doc = fakeDoc('refuse');
    assert.equal(await enterFullscreen(doc), false);
    assert.equal(isFullscreen(doc), false);
  });

  it('uses the webkit fallback', async () => {
    const doc = fakeDoc('webkit');
    assert.equal(await enterFullscreen(doc), true);
  });

  it('does not ask again when already fullscreen', async () => {
    const doc = fakeDoc('ok');
    await enterFullscreen(doc);
    await enterFullscreen(doc);
    assert.equal(doc.asked, 1);
  });

  it('no fullscreen support or no document: false', async () => {
    assert.equal(await enterFullscreen(fakeDoc('none')), false);
    assert.equal(await enterFullscreen(null), false);
  });

  it('exit only when on', async () => {
    const doc = fakeDoc('ok');
    await exitFullscreen(doc);
    assert.equal(doc.exited, 0);
    await enterFullscreen(doc);
    await exitFullscreen(doc);
    assert.equal(doc.exited, 1);
    assert.equal(isFullscreen(doc), false);
  });
});
