import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mapRetakes, retakeStatus } from '../src/admin-v2/data/mappers/retakes.js';

const ROWS = [
  { id: 'g3', exam_id: 'e1', exam_title: 'Physics', reason: ' Wrong paper ', granted_at: '2026-12-05T10:00:00Z', granted_by: 'Asha' },
  { id: 'g2', exam_id: 'e1', exam_title: 'Physics', reason: 'Power cut', granted_at: '2026-12-04T10:00:00Z', granted_by: 'Asha', used_at: '2026-12-04T11:00:00Z', used_attempt_id: 'a2' },
  { id: 'g1', exam_id: 'e1', exam_title: 'Physics', reason: 'Typo', granted_at: '2026-12-03T10:00:00Z', revoked_at: '2026-12-03T10:05:00Z', revoked_by: 'Ravi' },
  { id: 'g0', exam_id: 'e2', exam_title: 'Maths', reason: 'Crash', granted_at: '2026-12-01T10:00:00Z', used_at: '2026-12-01T10:30:00Z', used_attempt_id: 'b2' },
  null,
  { exam_id: 'e3' },
];

describe('retakes', () => {
  const list = mapRetakes(ROWS);

  it('maps rows with a state; skips broken ones', () => {
    assert.deepEqual(list.map((r) => [r.id, r.state]), [['g3', 'open'], ['g2', 'used'], ['g1', 'cancelled'], ['g0', 'used']]);
    assert.equal(list[0].reason, 'Wrong paper');
    assert.equal(list[2].granted_by, 'An admin', 'unknown admin');
    assert.deepEqual(mapRetakes(null), []);
  });

  it('for the retake attempt: the retake it used, the open one and the rest', () => {
    const s = retakeStatus(list, 'e1', 'a2');
    assert.equal(s.open.id, 'g3');
    assert.equal(s.usedBy.id, 'g2');
    assert.deepEqual(s.earlier.map((r) => r.id), ['g1']);
  });

  it('for the first attempt: no usedBy; another exam is not mixed in', () => {
    const s = retakeStatus(list, 'e1', 'a1');
    assert.equal(s.usedBy, null);
    assert.deepEqual(s.earlier.map((r) => r.id), ['g2', 'g1']);
    assert.deepEqual(retakeStatus(list, 'e9', 'x'), { open: null, usedBy: null, earlier: [] });
  });
});
