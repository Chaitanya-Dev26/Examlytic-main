import { useId, useState } from 'react';
import { LuRotateCcw } from 'react-icons/lu';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast/toastContext';
import { useData } from '../../data/useData';
import { allowRetake, cancelRetake, getRetakes } from '../../data/retakes';
import { retakeStatus } from '../../data/mappers/retakes.js';

const when = (iso) => (iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/**
 * One attempt per exam (docs/ISSUES.md M0): the database refuses a second
 * one. Here an admin allows one more for this student and exam, with a reason,
 * or cancels it before it is used.
 */
export default function RetakePanel({ studentId, attempt }) {
  const toast = useToast();
  const titleId = useId();
  const reasonId = useId();
  const retakesQ = useData(getRetakes, studentId);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const status = retakeStatus(retakesQ.data, attempt.exam_id, attempt.id);
  const running = !attempt.submitted_at && ['in_progress', 'interrupted'].includes(attempt.status);

  const allow = async () => {
    setBusy(true);
    setError('');
    try {
      await allowRetake(attempt.exam_id, studentId, reason.trim());
      toast({ message: 'Retake allowed. The student can start this exam once more.' });
      setAsking(false);
      setReason('');
    } catch (err) {
      setError(err?.message || 'Couldn’t allow the retake. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      await cancelRetake(status.open.id);
      toast({ message: 'Retake cancelled.' });
    } catch (err) {
      toast({ message: `Couldn’t cancel the retake. ${err?.message || 'Please try again.'}`, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  let body;
  if (retakesQ.error) body = <ErrorState error={retakesQ.error} onRetry={retakesQ.refetch} compact />;
  else if (!retakesQ.data) body = <Skeleton height={48} />;
  else {
    body = (
      <>
        {status.usedBy && (
          <p className="v2-retake__note">
            This attempt is a retake, allowed by {status.usedBy.granted_by} on {when(status.usedBy.granted_at)}: “{status.usedBy.reason}”.
          </p>
        )}

        {status.open ? (
          <div className="v2-retake__row">
            <p className="v2-retake__text">
              <strong>Retake allowed</strong> by {status.open.granted_by} on {when(status.open.granted_at)}: “{status.open.reason}”. The student can
              start this exam once more{running ? ', after the attempt running now ends' : ''}.
            </p>
            <Button variant="outline" size="sm" onClick={cancel} disabled={busy}>
              Cancel retake
            </Button>
          </div>
        ) : asking ? (
          <div className="v2-retake__form">
            <label htmlFor={reasonId} className="v2-retake__label">
              Why may they take it again?
            </label>
            <textarea
              id={reasonId}
              className="v2-textarea"
              rows={2}
              maxLength={500}
              value={reason}
              placeholder="For example: power cut in the hall at 10:20"
              onChange={(e) => {
                setReason(e.target.value);
                setError('');
              }}
            />
            {error && <p className="v2-field__error">{error}</p>}
            <div className="v2-retake__actions">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setAsking(false);
                  setError('');
                }}
              >
                Cancel
              </Button>
              <Button size="sm" onClick={allow} disabled={busy || reason.trim().length < 3}>
                {busy ? 'Saving…' : 'Allow retake'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="v2-retake__row">
            <p className="v2-retake__text">
              Each student gets one attempt per exam. Allow one more if something went wrong, like a power cut, a crash or the wrong paper.
            </p>
            <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
              <LuRotateCcw aria-hidden="true" /> Allow a retake
            </Button>
          </div>
        )}

        {status.earlier.length > 0 && (
          <ul className="v2-retake__history" aria-label="Earlier retakes of this exam">
            {status.earlier.map((r) => (
              <li key={r.id}>
                Allowed by {r.granted_by} on {when(r.granted_at)}: “{r.reason}” ·{' '}
                {r.state === 'used' ? `used ${when(r.used_at)}` : `cancelled${r.revoked_by ? ` by ${r.revoked_by}` : ''} ${when(r.revoked_at)}`}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  return (
    <section className="v2-retake" aria-labelledby={titleId}>
      <h3 id={titleId} className="v2-side-title">
        Retake
      </h3>
      {body}
    </section>
  );
}
