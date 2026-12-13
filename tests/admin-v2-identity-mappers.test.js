import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOffset, mapIdentity, reasonLabel } from '../src/admin-v2/data/mappers/identity.js';
import { faceRoster, faceStatus, fileStem, mapFaceProfiles, matchPhotoFiles } from '../src/admin-v2/data/mappers/faces.js';

const check = (over) => ({
  id: over.id || Math.random().toString(36).slice(2),
  kind: 'during',
  result: 'match',
  reason: 'OK',
  similarity_reference: null,
  similarity_start: 0.8,
  threshold: 0.4,
  offset_seconds: 120,
  photo_path: null,
  id_card_path: null,
  photos_deleted_at: null,
  details: { compared_with: 'start' },
  created_at: '2026-12-05T10:00:00Z',
  ...over,
});
const start = (over) => check({ kind: 'start', offset_seconds: null, similarity_start: null, details: {}, photo_path: 'checks/s.jpg', result: 'no_reference', reason: 'LIVENESS_PASSED', ...over });

describe('Identity section: summary', () => {
  it('hidden for exams without the check and without checks', () => {
    const v = mapIdentity({ identity_check: false, reference: null, checks: [] });
    assert.equal(v.on, false);
    assert.equal(v.any, false);
    assert.equal(v.summary, null);
  });

  it('says so when the exam had the check but nothing reached the service', () => {
    const v = mapIdentity({ identity_check: true, reference: null, checks: [] });
    assert.equal(v.summary.tone, 'neutral');
    assert.match(v.summary.title, /No identity check recorded/);
  });

  it('same person throughout: success', () => {
    const v = mapIdentity({
      identity_check: true,
      reference: { status: 'enrolled', storage_path: 'u/reference.jpg' },
      checks: [start({ result: 'match', similarity_reference: 0.71 }), check({}), check({ result: 'unclear', reason: 'NO_FACE_DETECTED', similarity_start: null, details: {} })],
    });
    assert.equal(v.summary.tone, 'success');
    assert.match(v.summary.detail, /matched the reference photo, and 1 check during the exam matched it\. 1 check saw no clear face/);
    assert.deepEqual(v.photos.map((p) => p.key), ['reference', 'start']);
  });

  it('a mismatch is a warning (a hint), never more', () => {
    const v = mapIdentity({
      identity_check: true,
      reference: null,
      checks: [start({}), check({ result: 'mismatch', similarity_start: 0.12, photo_path: 'checks/d1.jpg', details: { compared_with: 'start', flagged: true } })],
    });
    assert.equal(v.summary.tone, 'warning');
    assert.match(v.summary.detail, /1 check during the exam didn't match the start photo/);
    assert.match(v.summary.detail, /Nothing was decided automatically/);
    const row = v.timeline.at(-1);
    assert.equal(row.label, "Didn't match the start photo (flagged)");
    assert.deepEqual(row.score, { value: 0.12, needs: 0.4, target: 'start' });
    assert.equal(v.photos.at(-1).label, "Didn't match");
    assert.ok(['success', 'warning', 'neutral'].includes(v.summary.tone));
  });

  it('a start check redone on resume is labelled by what it was compared with', () => {
    const v = mapIdentity({
      identity_check: true,
      reference: null,
      checks: [start({ id: 'first' }), start({ id: 'redo', result: 'mismatch', similarity_start: 0.1, details: { anchor_check_id: 'first' } })],
    });
    assert.equal(v.timeline[1].label, "Start check: didn't match the first start photo");
    assert.match(v.summary.detail, /didn't match the first start photo/);
  });

  it('failed start tries: a warning that says why, and what the checks compared with instead', () => {
    const v = mapIdentity({
      identity_check: true,
      reference: { status: 'enrolled', storage_path: 'u/reference.jpg' },
      checks: [
        start({ result: 'unclear', reason: 'CHALLENGE_NOT_COMPLETED', photo_path: 'checks/t1.jpg' }),
        start({ result: 'unclear', reason: 'STATIC_IMAGE_SPOOF', photo_path: 'checks/t2.jpg' }),
        check({ similarity_start: null, similarity_reference: 0.66, details: { compared_with: 'reference' } }),
      ],
    });
    assert.equal(v.summary.title, 'Start check not completed');
    assert.match(v.summary.detail, /2 tries failed \(head didn't turn, no movement seen\)/);
    assert.match(v.summary.detail, /compared with the reference photo and 1 matched/);
    assert.equal(v.startCheckId, null, 'no clear start photo to use as the reference');
    assert.equal(v.photos.find((p) => p.key === 'start').label, 'Start check (failed)');
  });

  it('offers the latest clear start photo as the reference, unless deleted', () => {
    const v = mapIdentity({ identity_check: true, reference: null, checks: [start({ id: 'a' }), start({ id: 'b' })] });
    assert.equal(v.startCheckId, 'b');
    const gone = mapIdentity({ identity_check: true, reference: null, checks: [start({ id: 'a', photo_path: null, photos_deleted_at: '2027-03-01T00:00:00Z' })] });
    assert.equal(gone.startCheckId, null);
    assert.equal(gone.photosDeleted, true);
  });

  it('ID card caption: never claims a mismatch the computer can\'t judge', () => {
    const v = mapIdentity({
      identity_check: true,
      reference: null,
      checks: [start({ id_card_path: 'checks/s-id.jpg', details: { id_card: { faces: 2, card_vs_holder: 0.18 } } })],
    });
    assert.match(v.photos.find((p) => p.key === 'id').caption, /Check the card yourself/);
  });

  it('ID card caption: compares the card with the reference photo', () => {
    const caption = (idCard) => mapIdentity({
      identity_check: true,
      reference: null,
      checks: [start({ id_card_path: 'checks/s-id.jpg', details: { id_card: idCard } })],
    }).photos.find((p) => p.key === 'id').caption;
    assert.match(caption({ faces: 2, has_reference: true, card_vs_reference: 0.62 }), /looks like the reference photo \(0\.62\)/);
    assert.match(caption({ faces: 2, has_reference: true, card_vs_reference: 0.1 }), /Check the card yourself/);
    assert.equal(caption({ faces: 2, has_reference: false }), 'No reference photo to compare the card with');
    assert.equal(caption({ faces: 1, has_reference: true }), "The card's photo wasn't found");
  });

  it('helpers', () => {
    assert.equal(formatOffset(754), '12:34');
    assert.equal(formatOffset(3725), '1:02:05');
    assert.equal(reasonLabel('FACE_TOO_SMALL'), 'Face too far from the camera');
    assert.equal(reasonLabel('SOMETHING_NEW'), 'something new');
    assert.equal(mapIdentity(null), null);
  });
});

describe('Face photos: bulk upload matching', () => {
  const students = [
    { id: 'u1', name: 'Asha Rao', email: 'asha@college.edu', roll_no: '21CS042' },
    { id: 'u2', name: 'Ravi Kumar', email: 'ravi@college.edu', roll_no: '21CS043' },
    { id: 'u3', name: 'Ravi K', email: 'ravi@other.edu', roll_no: '' },
  ];
  const f = (name, size = 1000, type = 'image/jpeg') => ({ name, size, type });

  it('matches roll numbers, emails and the part before the @, ignoring case and spaces', () => {
    const out = matchPhotoFiles([f('21cs042.JPG'), f('ravi@college.edu.png'), f('21 CS 043.jpeg')], students);
    assert.deepEqual(out.map((r) => [r.status, r.student?.id]), [['ready', 'u1'], ['ready', 'u2'], ['duplicate', 'u2']]);
  });

  it('refuses ambiguous names, unknown names, non-photos and huge files', () => {
    const out = matchPhotoFiles([f('ravi.jpg'), f('nobody.jpg'), f('notes.pdf', 10, 'application/pdf'), f('21CS042.jpg', 20_000_000)], students);
    assert.deepEqual(out.map((r) => r.status), ['ambiguous', 'no_match', 'not_photo', 'too_big']);
  });

  it('names a student who has not signed in yet, and says what to do', () => {
    const roster = [...students, { id: 'pending:new@college.edu', name: 'New Student', email: 'new@college.edu', roll_no: '22ME007', pending: true }];
    const [row] = matchPhotoFiles([f('22me007.jpg')], roster);
    assert.equal(row.status, 'not_signed_in');
    assert.equal(row.student.name, 'New Student');
    assert.match(row.note, /first sign-in/);
  });

  it('file stem', () => {
    assert.equal(fileStem('C:\\photos\\Asha Rao.Jpg'), 'asharao');
    assert.equal(fileStem('a.b@c.edu.png'), 'a.b@c.edu');
  });

  it('statuses and order: students without a reference photo first', () => {
    const profiles = mapFaceProfiles([
      { user_id: 'u1', status: 'enrolled', has_template: true, check_photos: 0 },
      { user_id: 'u2', status: 'none', check_photos: 3 },
    ]);
    assert.equal(faceStatus(profiles.get('u1')).label, 'Reference photo');
    assert.equal(faceStatus(profiles.get('u2')).label, 'Identity photos only');
    assert.equal(faceStatus(undefined).label, 'Not added yet · asked at next sign-in');
    assert.equal(faceStatus({ status: 'revoked' }).tone, 'warning');
    assert.deepEqual(faceRoster(students, profiles).map((s) => s.id), ['u3', 'u2', 'u1']);
  });

  it('where the photo came from (v2), and v1 without it', () => {
    const profiles = mapFaceProfiles([
      { user_id: 's', status: 'enrolled', updated_at: '2026-12-14T09:30:00Z', self_taken: true, id_card: true },
      { user_id: 'n', status: 'enrolled', updated_at: '2026-12-13T09:30:00Z', self_taken: true, id_card: false },
      { user_id: 'a', status: 'enrolled', updated_at: '2026-12-02T09:30:00Z', self_taken: false, id_card: false },
      { user_id: 'old', status: 'enrolled' },
    ]);
    assert.deepEqual(
      [faceStatus(profiles.get('s')).label, faceStatus(profiles.get('s')).note, faceStatus(profiles.get('s')).selfTaken],
      ['Taken by the student · 14 Dec 2026', 'ID card added', true],
    );
    assert.equal(faceStatus(profiles.get('n')).note, 'No ID card');
    assert.equal(faceStatus(profiles.get('a')).label, 'Uploaded by an admin · 2 Dec 2026');
    assert.equal(faceStatus(profiles.get('old')).label, 'Reference photo');
    assert.equal(profiles.get('old').selfTaken, null);
  });
});
