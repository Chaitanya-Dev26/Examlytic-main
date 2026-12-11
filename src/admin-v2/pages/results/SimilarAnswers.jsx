import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  LuChevronDown,
  LuClock,
  LuFileText,
  LuInfo,
  LuListChecks,
  LuMonitorSmartphone,
  LuSend,
  LuShieldCheck,
  LuUsers,
} from 'react-icons/lu';
import { Button, ErrorState } from '../../components/ui';
import { useToast } from '../../components/toast/toastContext';
import { useData } from '../../data/useData';
import { getSimilarity } from '../../data/similarity';
import { reportIncident } from '../../data/reviews';
import { ADMIN_V2_BASE } from '../../layout/navItems';
import './SimilarAnswers.css';

const LEVEL = {
  red: { label: 'Likely copying', tone: 'danger' },
  yellow: { label: 'Worth a look', tone: 'warning' },
};
const CLUE_ICON = { answers: LuListChecks, timing: LuClock, wording: LuFileText, browser: LuMonitorSmartphone, network: LuUsers, pattern: LuInfo };

/**
 * "Similar answers" (build plan Phase 7): pairs and groups of students who
 * answered more alike than luck allows, with plain reasons and a side-by-side
 * comparison. Runs only when asked. Nothing is decided here: "Send to Review
 * Queue" opens a case for a human.
 */
export default function SimilarAnswers({ examId }) {
  const [started, setStarted] = useState(false); // reset per exam: the drawer keys this by exam id
  const { data, loading, error, refetch } = useData(getSimilarity, started ? examId : null);

  return (
    <section className="v2-sim" aria-labelledby="v2-sim-title">
      <div className="v2-card-head">
        <h3 id="v2-sim-title" className="v2-side-title">Similar answers</h3>
        {data?.status === 'ok' && (
          <span className="v2-side-meta">
            {data.students} students · {data.pairsChecked.toLocaleString()} pairs compared
          </span>
        )}
      </div>

      {!started ? (
        <div className="v2-sim__intro">
          <p>
            Compares every pair of students for signs of copying: the same rare wrong options, answers given at the same
            moment, and written answers with the same unusual wording. Correct answers and a shared Wi-Fi never count.
          </p>
          <Button size="sm" variant="outline" onClick={() => setStarted(true)}>
            <LuUsers aria-hidden="true" /> Check for similar answers
          </Button>
        </div>
      ) : error ? (
        <ErrorState compact error={error} onRetry={refetch} />
      ) : loading || !data ? (
        <p className="v2-sim__muted" aria-live="polite">Comparing every pair of students…</p>
      ) : (
        <Results data={data} />
      )}
    </section>
  );
}

function Results({ data }) {
  if (data.status === 'not_enough') {
    return <p className="v2-sim__note"><LuInfo aria-hidden="true" /> {data.message}</p>;
  }
  return (
    <>
      {data.withTiming < data.students && (
        <p className="v2-sim__note">
          <LuInfo aria-hidden="true" />
          Answer timing exists for {data.withTiming} of {data.students} students (it's recorded for exams taken from
          now on), so timing could only be compared for them.
        </p>
      )}
      {data.fixedOrder && (
        <p className="v2-sim__note">
          <LuInfo aria-hidden="true" />
          Questions weren't shuffled in this exam, so students working at the same pace answer in step. Answer timing is
          shown as context only. Turn on <strong>Shuffle questions and options</strong> in the Exam Builder for stronger checks.
        </p>
      )}
      {data.groups.length === 0 ? (
        <p className="v2-sim__clear">
          <LuShieldCheck aria-hidden="true" />
          No pairs stand out. Every similarity in this exam is within what happens by chance.
        </p>
      ) : (
        <ul className="v2-sim__groups">
          {data.groups.map((g) => (
            <Group key={g.id} group={g} pairs={data.pairs.filter((p) => g.pairIds.includes(p.id))} />
          ))}
        </ul>
      )}
      <p className="v2-sim__foot">
        Evidence for a person to review, never a verdict. Copying only one or two answers can't be told apart from chance.
      </p>
    </>
  );
}

function Group({ group, pairs }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const level = LEVEL[group.level];

  const send = async () => {
    setBusy(true);
    try {
      for (const p of pairs) {
        const reasons = p.clues.filter((c) => c.strength === 'strong').map((c) => c.title).join('; ');
        for (const [me, other] of [[p.a, p.b], [p.b, p.a]]) {
          await reportIncident(me.attempt_id, `Similar answers with ${other.name} (${level.label.toLowerCase()}): ${reasons}.`);
        }
      }
      setSent(true);
      toast({ message: `Sent ${group.members.length} students to the Review Queue` });
    } catch (err) {
      toast({ message: err.message || "Couldn't send them to the Review Queue.", tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={`v2-sim__group v2-sim__group--${level.tone}`}>
      <header className="v2-sim__group-head">
        <span className={`v2-pill v2-pill--${level.tone}`}>{level.label}</span>
        <span className="v2-sim__members">
          {group.members.map((m) => (
            <Link key={m.attempt_id} to={`${ADMIN_V2_BASE}/students/${m.student_id}`} className="v2-sim__member">
              {m.name}
              {m.score !== null && <span className="v2-sim__muted"> · {m.score}%</span>}
            </Link>
          ))}
        </span>
        <Button size="sm" variant="outline" onClick={send} disabled={busy || sent}>
          <LuSend aria-hidden="true" /> {sent ? 'Sent' : busy ? 'Sending…' : 'Send to Review Queue'}
        </Button>
      </header>
      <ul className="v2-sim__pairs">
        {pairs.map((p) => (
          <Pair key={p.id} pair={p} showNames={group.members.length > 2} />
        ))}
      </ul>
    </li>
  );
}

function Pair({ pair, showNames }) {
  const [open, setOpen] = useState(false);
  const strong = pair.clues.filter((c) => c.strength === 'strong');
  const support = pair.clues.filter((c) => c.strength !== 'strong');
  return (
    <li className="v2-sim__pair">
      {showNames && (
        <p className="v2-sim__pair-names">
          {pair.a.name} &amp; {pair.b.name}
          <span className={`v2-pill v2-pill--${LEVEL[pair.level].tone}`}>{LEVEL[pair.level].label}</span>
        </p>
      )}
      <ul className="v2-sim__clues">
        {[...strong, ...support].map((c, i) => {
          const Icon = CLUE_ICON[c.kind] || LuInfo;
          return (
            <li key={i} className={`v2-sim__clue ${c.strength === 'strong' ? 'is-strong' : ''}`}>
              <Icon aria-hidden="true" />
              <div>
                <p className="v2-sim__clue-title">{c.title}</p>
                <p className="v2-sim__clue-detail">{c.detail}</p>
              </div>
            </li>
          );
        })}
      </ul>
      {pair.leader && (
        <p className="v2-sim__leader">
          <LuClock aria-hidden="true" /> {pair.leader} usually answered first, so the other student likely copied.
        </p>
      )}
      {pair.compare.length > 0 && (
        <>
          <button type="button" className={`v2-sim__toggle ${open ? 'is-open' : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Compare answers ({pair.compare.length})
            <LuChevronDown aria-hidden="true" />
          </button>
          {open && (
            <div className="v2-table-wrap">
              <table className="v2-dtable v2-sim__table">
                <thead>
                  <tr>
                    <th>Q</th>
                    <th>{pair.a.name}</th>
                    <th>{pair.b.name}</th>
                    <th>Why it stands out</th>
                  </tr>
                </thead>
                <tbody>
                  {pair.compare.map((row) => (
                    <tr key={row.q.id} className="v2-xres__static">
                      <td title={row.q.text}>
                        Q{row.q.index + 1}
                        {row.q.key && <span className="v2-xres__type">Correct: {row.q.key}</span>}
                      </td>
                      <td className="v2-sim__answer">{row.a || '—'}</td>
                      <td className="v2-sim__answer">{row.b || '—'}</td>
                      <td className="v2-dtable__muted">{row.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </li>
  );
}
