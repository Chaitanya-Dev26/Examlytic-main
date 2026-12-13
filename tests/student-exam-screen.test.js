import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  brandMarkKind, collegeInitials,
  cameraPauseText, cameraProblemOf, isLiveCamera,
  clock, examCounts, isAnswered, nudgeText, optionIndexForKey, paceMinutes,
  pauseStep, shownByFilter, timeWords, timerTone, wordCount,
} from '../src/student/pages/examScreen.js';

describe('exam screen: counts', () => {
  const qs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  it('answered, for review, not answered and which ones are left', () => {
    const c = examCounts(qs, { a: 'B', b: '   ', c: 'text' }, { b: true, c: true });
    assert.deepEqual(c, { total: 4, done: 2, flag: 2, left: 2, leftIndexes: [1, 3], share: 0.5 });
  });
  it('no questions: nothing divides by zero', () => {
    assert.equal(examCounts([], {}, {}).share, 0);
  });
  it('spaces alone are not an answer', () => {
    assert.equal(isAnswered('  '), false);
    assert.equal(isAnswered('A'), true);
    assert.equal(isAnswered(null), false);
  });
  it('filters', () => {
    assert.equal(shownByFilter('all', { answered: true }), true);
    assert.equal(shownByFilter('left', { answered: true }), false);
    assert.equal(shownByFilter('left', { answered: false }), true);
    assert.equal(shownByFilter('flag', { flagged: false }), false);
  });
});

describe('exam screen: time', () => {
  it('timer tone', () => {
    assert.equal(timerTone(301), 'normal');
    assert.equal(timerTone(300), 'low');
    assert.equal(timerTone(60), 'critical');
  });
  it('clock and words', () => {
    assert.equal(clock(24 * 60 + 18), '24:18');
    assert.equal(clock(3909), '1:05:09');
    assert.equal(clock(-5), '00:00');
    assert.equal(timeWords(1500), '25 min');
    assert.equal(timeWords(45), '45 s');
  });
  it('pace: minutes for each question left', () => {
    assert.equal(paceMinutes(24 * 60, 8), 3);
    assert.equal(paceMinutes(30, 8), 1);
    assert.equal(paceMinutes(600, 0), null);
  });
});

describe('exam screen: small things', () => {
  it('word count', () => {
    assert.equal(wordCount(''), 0);
    assert.equal(wordCount('  the passenger  keeps moving '), 4);
  });
  it('camera hints only for known checks', () => {
    assert.match(nudgeText('NO_FACE_DETECTED'), /face/);
    assert.equal(nudgeText('DETECTION_STALLED'), null);
  });
  it('A–D keys pick an option by position', () => {
    assert.equal(optionIndexForKey('a', 4), 0);
    assert.equal(optionIndexForKey('D', 4), 3);
    assert.equal(optionIndexForKey('e', 4), -1);
    assert.equal(optionIndexForKey('ArrowLeft', 4), -1);
  });
  it('pause: one reason at a time', () => {
    assert.equal(pauseStep([]), null);
    const s = pauseStep([{ key: 'share' }, { key: 'fullscreen' }]);
    assert.equal(s.current.key, 'share');
    assert.equal(s.next.key, 'fullscreen');
    assert.equal(s.count, 2);
  });
});

describe('camera pause', () => {
  const stream = (state) => ({ getVideoTracks: () => (state ? [{ readyState: state }] : []) });
  it('isLiveCamera', () => {
    assert.equal(isLiveCamera(stream('live')), true);
    assert.equal(isLiveCamera(stream('ended')), false);
    assert.equal(isLiveCamera(stream(null)), false);
    assert.equal(isLiveCamera(null), false);
  });
  it('cameraProblemOf', () => {
    assert.equal(cameraProblemOf({ name: 'NotAllowedError' }), 'denied');
    assert.equal(cameraProblemOf({ name: 'NotReadableError' }), 'busy');
    assert.equal(cameraProblemOf({ name: 'NotFoundError' }), 'missing');
    assert.equal(cameraProblemOf(new Error('x')), 'other');
    assert.equal(cameraProblemOf(null), 'other');
  });
  it('cameraPauseText', () => {
    assert.match(cameraPauseText('denied').fix, /address bar/);
    assert.match(cameraPauseText('busy').fix, /Zoom/);
    assert.match(cameraPauseText('missing').fix, /Connect a camera/);
    assert.match(cameraPauseText('lost').fix, /stopped/);
    assert.equal(cameraPauseText('other').label, 'Turn your camera back on');
  });
});

describe('exam top bar branding', () => {
  it('collegeInitials', () => {
    assert.equal(collegeInitials('Itm Skills University'), 'IS');
    assert.equal(collegeInitials('University of Mumbai'), 'UM');
    assert.equal(collegeInitials(''), '');
  });
  it('brandMarkKind', () => {
    assert.equal(brandMarkKind({ institution: 'ITM', logo_url: 'https://x/logo.png' }), 'logo');
    assert.equal(brandMarkKind({ institution: 'ITM', logo_url: 'https://x/logo.png' }, true), 'initials');
    assert.equal(brandMarkKind({ institution: 'ITM', logo_url: null }), 'initials');
    assert.equal(brandMarkKind({ institution: '', logo_url: 'https://x/logo.png' }), 'examlytic');
    assert.equal(brandMarkKind(), 'examlytic');
  });
});
