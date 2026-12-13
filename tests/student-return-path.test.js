import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RETURN_MAX_AGE_MS, packReturn, pathOf, safeReturnPath, unpackReturn } from '../src/student/pages/returnPath.js';

describe('return to the exam link after sign-in', () => {
  it('only this site\'s own pages', () => {
    assert.equal(safeReturnPath('/exam-redirect/3f9c'), '/exam-redirect/3f9c');
    assert.equal(safeReturnPath('/exam/abc?x=1#y'), '/exam/abc?x=1#y');
    assert.equal(safeReturnPath('//evil.com/x'), null);
    assert.equal(safeReturnPath('/\\evil.com'), null);
    assert.equal(safeReturnPath('https://evil.com'), null);
    assert.equal(safeReturnPath('javascript:alert(1)'), null);
    assert.equal(safeReturnPath('/login'), null);
    assert.equal(safeReturnPath('/'), null);
    assert.equal(safeReturnPath('/exam/\n'), null);
    assert.equal(safeReturnPath(null), null);
  });
  it('router location to path', () => {
    assert.equal(pathOf({ pathname: '/exam/1', search: '?a=1', hash: '' }), '/exam/1?a=1');
    assert.equal(pathOf(null), null);
  });
  it('round trip, and old or broken values are dropped', () => {
    const now = 1_000_000;
    const raw = packReturn('/exam-redirect/abc', now);
    assert.equal(unpackReturn(raw, now + 1000), '/exam-redirect/abc');
    assert.equal(unpackReturn(raw, now + RETURN_MAX_AGE_MS + 1), null);
    assert.equal(packReturn('//evil.com', now), null);
    assert.equal(unpackReturn('not json', now), null);
    assert.equal(unpackReturn(JSON.stringify({ path: '//evil.com', at: now }), now), null);
    assert.equal(unpackReturn(null, now), null);
  });
});
