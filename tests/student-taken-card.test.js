import { test } from 'node:test';
import assert from 'node:assert/strict';
import { takenCard, takenFromAccess } from '../src/student/pages/takenCard.js';

const when = () => '11 Dec, 3:42 PM';

test('takenFromAccess: only when the server says the student cannot start', () => {
  assert.equal(takenFromAccess(null), null);
  assert.equal(takenFromAccess({ can_start: true, reason: 'resume' }), null);
  assert.deepEqual(
    takenFromAccess({ can_start: false, attempt: { id: 'a1', status: 'expired', started_at: 's', submitted_at: null } }),
    { status: 'expired', at: 's', attemptId: 'a1' },
  );
  assert.equal(takenFromAccess({ can_start: false }).status, 'completed');
});

test('takenCard: submitted, results out', () => {
  const card = takenCard({ status: 'completed', at: 'x' }, { title: 'Algebra', result: { result_hidden: false, grading_status: 'auto' }, formatWhen: when });
  assert.equal(card.tone, 'primary');
  assert.equal(card.cta, 'See your result');
  assert.equal(card.fact, 'Results are out');
  assert.equal(card.body, 'Algebra. You submitted it on 11 Dec, 3:42 PM. Each student gets one attempt.');
});

test('takenCard: results hidden or unknown say "See your submission"', () => {
  assert.equal(takenCard({ status: 'completed' }, { result: { result_hidden: true } }).cta, 'See your submission');
  assert.equal(takenCard({ status: 'completed' }, { result: { result_hidden: true } }).fact, 'Results come later');
  assert.equal(takenCard({ status: 'completed' }, { result: null }).cta, 'See your submission');
  assert.equal(takenCard({ status: 'completed' }, { result: { result_hidden: false, grading_status: 'pending' } }).fact, 'Written answers are being marked');
});

test('takenCard: time ran out and ended by proctor are warnings', () => {
  const expired = takenCard({ status: 'expired', at: 'x' }, { formatWhen: when });
  assert.equal(expired.tone, 'warning');
  assert.match(expired.title, /time ran out/);
  const ended = takenCard({ status: 'terminated', at: 'x' }, { formatWhen: when });
  assert.equal(ended.tone, 'warning');
  assert.match(ended.body, /ended on 11 Dec, 3:42 PM/);
});
