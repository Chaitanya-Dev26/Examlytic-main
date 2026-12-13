import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_WINDOW_WIDTH, deviceGate, isPhoneOrTablet } from '../src/student/pages/deviceGate.js';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  androidPhone: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36',
  androidTablet: 'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  ipadAsMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  windowsEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 Edg/124.0',
  chromebook: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
};

describe('desktop only: phone or tablet?', () => {
  it('phones and tablets', () => {
    assert.equal(isPhoneOrTablet({ userAgent: UA.iphone }), true);
    assert.equal(isPhoneOrTablet({ userAgent: UA.androidPhone }), true);
    assert.equal(isPhoneOrTablet({ userAgent: UA.androidTablet }), true);
    assert.equal(isPhoneOrTablet({ userAgent: UA.macChrome, uaDataMobile: true }), true);
  });

  it('an iPad that says it is a Mac (it has a touch screen)', () => {
    assert.equal(isPhoneOrTablet({ userAgent: UA.ipadAsMac, maxTouchPoints: 5 }), true);
    assert.equal(isPhoneOrTablet({ userAgent: UA.ipadAsMac, maxTouchPoints: 0 }), false); // a real Mac
  });

  it('computers, touch-screen Windows laptops and Chromebooks are fine', () => {
    assert.equal(isPhoneOrTablet({ userAgent: UA.macChrome }), false);
    assert.equal(isPhoneOrTablet({ userAgent: UA.windowsEdge, maxTouchPoints: 10 }), false);
    assert.equal(isPhoneOrTablet({ userAgent: UA.chromebook }), false);
    assert.equal(isPhoneOrTablet({}), false);
  });
});

describe('desktop only: what to show', () => {
  it('phone or tablet: the computer page, whatever the width', () => {
    assert.equal(deviceGate({ phoneOrTablet: true, width: 1400 }), 'device');
  });
  it('a desktop window that is too narrow, but not a zoomed laptop', () => {
    assert.equal(deviceGate({ width: MIN_WINDOW_WIDTH - 1 }), 'small');
    assert.equal(deviceGate({ width: 910 }), null); // 1366 px laptop at 150%
    assert.equal(deviceGate({ width: null }), null);
  });
  it('admins are never stopped', () => {
    assert.equal(deviceGate({ phoneOrTablet: true, width: 400, isAdmin: true }), null);
  });
});
