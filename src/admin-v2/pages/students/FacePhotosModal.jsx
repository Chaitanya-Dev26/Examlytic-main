import { useEffect, useMemo, useRef, useState } from 'react';
import { LuImageUp, LuSearch, LuTrash2, LuUpload } from 'react-icons/lu';
import Modal from '../../components/Modal';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast/toastContext';
import { useData } from '../../data/useData';
import { deleteFaceData, faceServiceReady, getFaceProfiles, referenceIdCardUrl, referencePhotoUrls, uploadReference } from '../../data/identity';
import { faceRoster, matchPhotoFiles } from '../../data/mappers/faces.js';

const UPLOADS_AT_ONCE = 2;
const ROW_STATE = { waiting: 'Waiting', uploading: 'Uploading…', done: 'Added' };

/**
 * Face photos (Phase 8a identity checks): each student's reference photo, added
 * one at a time or many at once (files named after the roll number or email),
 * and deleting a student's face data. The face service checks every photo has
 * one clear, front-facing face; photos are private (admins only).
 */
export default function FacePhotosModal({ open, onClose, students }) {
  const toast = useToast();
  const ready = faceServiceReady();
  const bulkRef = useRef(null);
  const oneRef = useRef(null);
  const targetRef = useRef(null);
  const [query, setQuery] = useState('');
  const [bulk, setBulk] = useState(null); // [{ file, student, status, note, state?, message? }]
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState(null); // student id
  const [confirmDelete, setConfirmDelete] = useState(null); // student id
  const [dragging, setDragging] = useState(false);
  const [thumbs, setThumbs] = useState({});

  const [wasOpen, setWasOpen] = useState(open);
  const [seen, setSeen] = useState(open); // load the profiles once the dialog has been opened
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSeen(true);
      setBulk(null);
      setQuery('');
      setConfirmDelete(null);
    }
  }
  const profilesQ = useData(getFaceProfiles, seen);

  const profiles = profilesQ.data;
  // Students who haven't signed in yet have no account for face data: matched (to say so), not listed.
  const people = useMemo(
    () => (students || []).map((s) => ({ id: s.id, name: s.user_name, email: s.email, roll_no: s.roll_no, pending: Boolean(s.pending) })),
    [students],
  );
  const roster = useMemo(() => faceRoster(people.filter((s) => !s.pending), profiles || new Map()), [people, profiles]);
  const pendingCount = people.length - roster.length;
  const enrolledIds = useMemo(() => roster.filter((s) => s.face.key === 'enrolled').map((s) => s.id), [roster]);
  const withPhoto = enrolledIds.length;

  useEffect(() => {
    if (!open || !enrolledIds.length) return undefined;
    let live = true;
    referencePhotoUrls(enrolledIds).then((urls) => live && setThumbs(urls));
    return () => {
      live = false;
    };
  }, [open, enrolledIds]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return roster;
    return roster.filter((s) => [s.name, s.email, s.roll_no].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [roster, query]);

  const pickFiles = (list) => {
    const files = Array.from(list || []);
    if (!files.length) return;
    setBulk(matchPhotoFiles(files, people));
  };

  const setRow = (i, patch) => setBulk((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const uploadAll = async () => {
    const todo = (bulk || []).map((r, i) => ({ ...r, i })).filter((r) => r.status === 'ready' && r.state !== 'done');
    if (!todo.length) return;
    setBusy(true);
    let added = 0;
    const queue = [...todo];
    const worker = async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        setRow(r.i, { state: 'uploading', message: '' });
        try {
          await uploadReference(r.student.id, r.file);
          added += 1;
          setRow(r.i, { state: 'done' });
        } catch (err) {
          setRow(r.i, { state: 'error', message: err?.message || 'Couldn’t add this photo.' });
        }
      }
    };
    await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, worker));
    setBusy(false);
    toast({ message: `${added} of ${todo.length} photos added.`, tone: added === todo.length ? 'success' : 'neutral' });
  };

  const uploadOne = async (file) => {
    const id = targetRef.current;
    if (!file || !id) return;
    setRowBusy(id);
    try {
      await uploadReference(id, file);
      toast({ message: 'Reference photo saved.' });
    } catch (err) {
      toast({ message: err?.message || 'Couldn’t add this photo.', tone: 'danger' });
    } finally {
      setRowBusy(null);
    }
  };

  const remove = async (id) => {
    setRowBusy(id);
    try {
      const res = await deleteFaceData(id);
      toast({ message: `Face data deleted (${res?.photos_removed ?? 0} photos).` });
      setConfirmDelete(null);
    } catch (err) {
      toast({ message: err?.message || 'Couldn’t delete the face data.', tone: 'danger' });
    } finally {
      setRowBusy(null);
    }
  };

  const readyCount = (bulk || []).filter((r) => r.status === 'ready' && r.state !== 'done').length;

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title="Face photos"
      description="Reference photos let the identity check compare each student with a photo you trust. Without one, a student is compared with their own start photo."
      width={760}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>Close</Button>
          {bulk && (
            <Button onClick={uploadAll} disabled={!ready || busy || readyCount === 0}>
              <LuUpload aria-hidden="true" /> {busy ? 'Adding…' : `Add ${readyCount} photo${readyCount === 1 ? '' : 's'}`}
            </Button>
          )}
        </>
      }
    >
      <div className="v2-faces">
        {!ready && (
          <p className="v2-faces__note" role="status">
            This site has no face service yet (VITE_FACE_SERVICE_URL), so photos can&apos;t be added or deleted here.
            See face-service/README.md.
          </p>
        )}

        {bulk ? (
          <div className="v2-faces__bulk">
            <div className="v2-faces__bulk-head">
              <strong>{bulk.length} file{bulk.length === 1 ? '' : 's'}</strong>
              <button type="button" className="v2-faces__link" onClick={() => setBulk(null)} disabled={busy}>Choose other files</button>
            </div>
            <ul className="v2-faces__files">
              {bulk.map((r, i) => (
                <li key={`${r.file.name}-${i}`} className={`v2-faces__file is-${r.state || r.status}`}>
                  <span className="v2-faces__file-name" title={r.file.name}>{r.file.name}</span>
                  <span className="v2-faces__file-to">{r.student ? r.student.name : '—'}</span>
                  <span className="v2-faces__file-state">
                    {r.state === 'error' ? r.message : r.state ? ROW_STATE[r.state] : r.status === 'ready' ? 'Ready' : r.note}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <button
            type="button"
            className={`v2-import__drop ${dragging ? 'is-dragging' : ''}`}
            disabled={!ready}
            onClick={() => bulkRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (ready) pickFiles(e.dataTransfer.files);
            }}
          >
            <LuImageUp aria-hidden="true" />
            <span className="v2-import__drop-title">Add many photos at once</span>
            <span className="v2-field__hint">Name each file after the student&apos;s roll number or email, e.g. 21CS042.jpg</span>
          </button>
        )}
        <input ref={bulkRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { pickFiles(e.target.files); e.target.value = ''; }} />
        <input ref={oneRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { uploadOne(e.target.files?.[0]); e.target.value = ''; }} />

        <div className="v2-faces__list-head">
          <span>
            <strong>{withPhoto}</strong> of {roster.length} students have a reference photo
          </span>
          <label className="v2-faces__search">
            <LuSearch aria-hidden="true" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a student" aria-label="Find a student" />
          </label>
        </div>

        {profilesQ.error ? (
          profilesQ.error.kind === 'missing_rpc' ? (
            <p className="v2-faces__note" role="status">
              The database doesn&apos;t have face photos yet: migration 20261213000100 still has to be pushed.
            </p>
          ) : (
            <ErrorState compact error={profilesQ.error} onRetry={profilesQ.refetch} />
          )
        ) : profilesQ.loading ? (
          <Skeleton height={160} />
        ) : (
          <ul className="v2-faces__list">
            {shown.map((s) => (
              <li key={s.id} className="v2-faces__row">
                <span className="v2-faces__thumb">
                  {s.face.key === 'enrolled' && thumbs[s.id] ? <img src={thumbs[s.id]} alt="" loading="lazy" /> : null}
                </span>
                <span className="v2-faces__who">
                  <strong>{s.name}</strong>
                  <span>{[s.roll_no, s.email].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="v2-faces__state">
                  <span className={`v2-faces__status is-${s.face.tone}`}>{s.face.label}</span>
                  {s.face.note && (
                    s.face.note === 'ID card added' ? (
                      <button
                        type="button"
                        className="v2-faces__note is-link"
                        onClick={async () => {
                          const url = await referenceIdCardUrl(s.id);
                          if (url) window.open(url, '_blank', 'noopener');
                          else toast({ message: 'Couldn’t open the ID card photo.', tone: 'danger' });
                        }}
                      >
                        View ID card
                      </button>
                    ) : (
                      <span className="v2-faces__note">{s.face.note}</span>
                    )
                  )}
                </span>
                <span className="v2-faces__actions">
                  {confirmDelete === s.id ? (
                    <>
                      <span className="v2-faces__confirm">
                        {s.face.key === 'enrolled'
                          ? 'Delete every photo of this student? They take a new one at their next sign-in.'
                          : 'Delete every photo of this student?'}
                      </span>
                      <Button variant="outline" size="sm" onClick={() => setConfirmDelete(null)} disabled={rowBusy === s.id}>Cancel</Button>
                      <Button variant="danger" size="sm" onClick={() => remove(s.id)} disabled={rowBusy === s.id}>Delete</Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!ready || rowBusy === s.id || busy}
                        onClick={() => {
                          targetRef.current = s.id;
                          oneRef.current?.click();
                        }}
                      >
                        {rowBusy === s.id ? 'Saving…' : s.face.key === 'enrolled' ? 'Replace' : 'Add photo'}
                      </Button>
                      {(s.face.key !== 'none') && (
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={`Delete the face data of ${s.name}`}
                          title={s.face.key === 'enrolled' ? 'Delete the photo: the student takes a new one at their next sign-in' : 'Delete face data'}
                          disabled={!ready || rowBusy === s.id || busy}
                          onClick={() => setConfirmDelete(s.id)}
                        >
                          <LuTrash2 aria-hidden="true" />
                          {s.face.selfTaken && <span>Ask again</span>}
                        </Button>
                      )}
                    </>
                  )}
                </span>
              </li>
            ))}
            {shown.length === 0 && <li className="v2-faces__empty">No student matches “{query}”.</li>}
          </ul>
        )}
        <p className="v2-field__hint v2-faces__foot">
          Use a recent, front-facing photo with good light (passport style). Deleting face data removes the reference photo
          and every identity photo of the student; the check results stay in their attempt reviews. Identity photos are
          deleted automatically after 90 days.
          {pendingCount > 0 &&
            ` Students who haven’t signed in yet (${pendingCount}) aren’t listed: add their photos after their first sign-in.`}
        </p>
      </div>
    </Modal>
  );
}
