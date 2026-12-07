import { useId, useState } from 'react';
import { LuCircleCheck, LuCircleHelp, LuScanFace, LuTriangleAlert, LuUserRoundCheck } from 'react-icons/lu';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast/toastContext';
import { useData } from '../../data/useData';
import { faceServiceReady, getIdentityChecks, referenceFromStartPhoto } from '../../data/identity';
import './IdentityPanel.css';

const TONE_ICON = { success: LuCircleCheck, warning: LuTriangleAlert, neutral: LuCircleHelp };
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

/**
 * "Identity" (Phase 8a): the photos of the identity check side by side, and
 * every check of the attempt. A face that didn't match is a hint to look at the
 * photos, never a verdict: the reviewer's decision is the override. Used in the
 * Student profile attempt review and the Review queue case.
 * Hidden for exams without the identity check (and before the migration is pushed).
 */
export default function IdentityPanel({ attemptId }) {
  const toast = useToast();
  const titleId = useId();
  const { data, loading, error, refetch } = useData(getIdentityChecks, attemptId);
  const [showAll, setShowAll] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  if (loading) {
    return (
      <section className="v2-identity" aria-busy="true">
        <Skeleton height={18} width="30%" />
        <Skeleton height={120} />
      </section>
    );
  }
  if (error) {
    if (error.kind === 'missing_rpc') return null;
    return (
      <section className="v2-identity">
        <ErrorState compact error={error} onRetry={refetch} />
      </section>
    );
  }
  if (!data || (!data.on && !data.any)) return null;

  const SummaryIcon = TONE_ICON[data.summary?.tone] || LuCircleHelp;
  const rows = showAll ? data.timeline : data.timeline.slice(-8);

  const makeReference = async () => {
    setBusy(true);
    try {
      await referenceFromStartPhoto(data.startCheckId);
      toast({ message: 'The start photo is now this student’s reference photo.' });
      setConfirming(false);
    } catch (err) {
      toast({ message: err?.message || 'Couldn’t use this photo. Please try again.', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="v2-identity" aria-labelledby={titleId}>
      <header className="v2-identity__head">
        <div>
          <h3 id={titleId} className="v2-identity__title">
            <LuScanFace aria-hidden="true" /> Identity
          </h3>
          <p className="v2-identity__sub">Face checks before and during the exam</p>
        </div>
        {data.summary && (
          <span className={`v2-identity__badge v2-identity__badge--${data.summary.tone}`}>
            <SummaryIcon aria-hidden="true" />
            {data.summary.title}
          </span>
        )}
      </header>

      {data.summary && <p className="v2-identity__detail">{data.summary.detail}</p>}

      {data.photos.length > 0 && (
        <ul className="v2-identity__photos">
          {data.photos.map((p) => {
            const url = data.urls?.[p.path];
            return (
              <li key={p.key} className={`v2-identity__photo v2-identity__photo--${p.tone}`}>
                {url ? (
                  <a href={url} target="_blank" rel="noreferrer" title="Open full size">
                    <img src={url} alt={p.label} loading="lazy" />
                  </a>
                ) : (
                  <span className="v2-identity__nophoto">{data.photosDeleted ? 'Deleted' : 'No photo'}</span>
                )}
                <strong>{p.label}</strong>
                {p.caption && <span>{p.caption}</span>}
              </li>
            );
          })}
        </ul>
      )}

      {data.timeline.length > 0 && (
        <ol className="v2-identity__checks">
          {rows.map((c) => (
            <li key={c.id} className={`v2-identity__check v2-identity__check--${c.tone}`}>
              <span className="v2-identity__when" title={clock(c.at)}>{c.when}</span>
              <span className="v2-identity__label">{c.label}</span>
              {c.score && (
                <span className="v2-identity__score" title={`Similarity with the ${c.score.target} photo; ${c.score.needs.toFixed(2)} or more counts as a match`}>
                  {c.score.value.toFixed(2)}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {data.timeline.length > 8 && (
        <button type="button" className="v2-identity__more" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Show the latest only' : `Show all ${data.timeline.length} checks`}
        </button>
      )}

      <footer className="v2-identity__foot">
        <p>
          Scores run from 0 to 1; {data.timeline.find((c) => c.score)?.score.needs.toFixed(2) || '0.40'} or more counts as the same
          person. Light, glasses or an old photo lower them: look at the photos before deciding.
          {data.photosDeleted && ' Some photos were deleted (after 90 days, or by an admin).'}
        </p>
        {data.startCheckId && faceServiceReady() && (
          confirming ? (
            <span className="v2-identity__confirm">
              {data.hasReference ? 'Replace the reference photo with this start photo?' : 'Use this start photo as the reference photo?'}
              <Button variant="outline" size="sm" onClick={() => setConfirming(false)} disabled={busy}>Cancel</Button>
              <Button size="sm" onClick={makeReference} disabled={busy}>{busy ? 'Saving…' : 'Yes, use it'}</Button>
            </span>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
              <LuUserRoundCheck aria-hidden="true" /> Use start photo as reference
            </Button>
          )
        )}
      </footer>
    </section>
  );
}
