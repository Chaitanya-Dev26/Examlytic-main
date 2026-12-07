import { useMemo, useState } from 'react';
import { LuBot, LuChevronDown, LuClipboardPaste, LuCopy, LuHourglass, LuShieldAlert, LuTriangleAlert, LuZap } from 'react-icons/lu';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast/toastContext';
import { useData } from '../../data/useData';
import { getAttemptDetail, gradeWrittenAnswers } from '../../data/studentProfile';
import { getAttemptLogs } from '../../data/attemptLogs';
import { answerText, questionOutcome } from '../../data/mappers/students';
import { answerSignals } from '../../data/mappers/answerSignals.js';

const OUTCOME = {
  correct: { label: 'Correct', tone: 'success' },
  partial: { label: 'Partial', tone: 'warning' },
  wrong: { label: 'Wrong', tone: 'danger' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  pending: { label: 'Needs marks', tone: 'neutral' },
};
const GRADER = { teacher: 'Marked by a teacher', ai: 'Marked by AI' };
const SIGNAL_ICON = { robotic: LuBot, grader: LuShieldAlert, paste: LuClipboardPaste, copy: LuCopy, pause: LuHourglass, fast: LuZap };
const fmt = (n) => String(Math.round(Number(n) * 100) / 100);

/** Written answers a teacher can mark: answered ones. */
const isGradable = (q) => q.type === 'written' && q.answered;

/**
 * Every question with the student's answer, the key and the marks.
 * Teachers can set marks (and feedback) for written answers; the score updates everywhere.
 * Each answer also shows its warnings (anti-cheating plan, Phase 7 step 5),
 * built from the attempt's logs (data/mappers/answerSignals.js).
 */
export default function AnswersPanel({ attempt }) {
  const [open, setOpen] = useState(attempt.answers.pending > 0);
  const detailQ = useData(getAttemptDetail, open ? attempt.id : null);
  const logsQ = useData(getAttemptLogs, open ? attempt.id : null);
  const detail = detailQ.data;
  const logsRaw = logsQ.data?.raw ?? null;
  const logsDone = Boolean(logsQ.data) || Boolean(logsQ.error);
  // Without the logs (failed), the text check still runs.
  const signals = useMemo(() => (detail && logsDone ? answerSignals(logsRaw, detail.questions) : null), [detail, logsDone, logsRaw]);
  const flagged = signals?.flaggedIds.length || 0;

  return (
    <section className="v2-answers">
      <button type="button" className="v2-answers__toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="v2-side-title">Answers & marks</span>
        <span className="v2-answers__count">
          {attempt.answers.total} questions{flagged ? ` · ${flagged} with warnings` : ''}
        </span>
        <LuChevronDown aria-hidden="true" className="v2-answers__chevron" />
      </button>

      {open &&
        (detailQ.error ? (
          <ErrorState error={detailQ.error} onRetry={detailQ.refetch} compact />
        ) : !detail ? (
          <Skeleton height={160} />
        ) : (
          // Remount the editor when saved marks come back, so it starts from them.
          <AnswerList
            key={detail.questions.map((q) => `${q.id}:${q.awarded}:${q.feedback}`).join('|')}
            attemptId={attempt.id}
            detail={detail}
            signals={signals}
            logsFailed={Boolean(logsQ.error) && !logsQ.data}
            onRetryLogs={logsQ.refetch}
          />
        ))}
    </section>
  );
}

function AnswerList({ attemptId, detail, signals, logsFailed, onRetryLogs }) {
  const toast = useToast();
  const initial = Object.fromEntries(
    detail.questions.filter(isGradable).map((q) => [q.id, { awarded: q.awarded === null ? '' : fmt(q.awarded), feedback: q.feedback }]),
  );
  const [marks, setMarks] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [onlyFlagged, setOnlyFlagged] = useState(false);

  const byId = new Map(detail.questions.map((q) => [q.id, q]));
  const changed = Object.keys(marks).filter(
    (id) => marks[id].awarded !== initial[id].awarded || marks[id].feedback !== initial[id].feedback,
  );
  const invalid = changed.filter((id) => {
    const v = marks[id].awarded;
    return v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > byId.get(id).max_marks;
  });
  const flaggedIds = signals?.flaggedIds || [];
  const shown = onlyFlagged && flaggedIds.length ? detail.questions.filter((q) => flaggedIds.includes(String(q.id))) : detail.questions;

  const set = (id, patch) => setMarks((m) => ({ ...m, [id]: { ...m[id], ...patch } }));

  const save = async () => {
    setBusy(true);
    const awards = Object.fromEntries(changed.map((id) => [id, { awarded: Number(marks[id].awarded), feedback: marks[id].feedback.trim() }]));
    try {
      const res = await gradeWrittenAnswers(attemptId, awards);
      const total = Number(res?.marks_total) || 0;
      const pct = total ? Math.round((Number(res.marks_obtained) / total) * 1000) / 10 : 0;
      toast({ message: `Marks saved. Score is now ${pct}%${Number(res?.pending_count) ? ' (some answers still need marks)' : ''}` });
    } catch (err) {
      toast({ message: `Couldn't save the marks. ${err?.message || 'Please try again.'}`, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {detail.grading_status === 'legacy' && (
        <p className="v2-field__hint">
          This attempt was marked before per-question results were saved, so this breakdown comes from its saved answers. Saving marks
          recalculates its score.
        </p>
      )}

      <SignalsSummary
        signals={signals}
        questions={detail.questions}
        logsFailed={logsFailed}
        onRetry={onRetryLogs}
        onlyFlagged={onlyFlagged}
        onToggle={() => setOnlyFlagged((o) => !o)}
      />

      <ol className="v2-answers__list">
        {shown.map((q) => {
          const outcome = OUTCOME[questionOutcome(q)];
          const edit = marks[q.id];
          const badMarks = invalid.includes(q.id);
          const info = signals?.byQuestion[String(q.id)];
          return (
            <li key={q.id} className="v2-answer">
              <div className="v2-answer__head">
                <span className="v2-answer__num">Q{q.index + 1}</span>
                <span className="v2-answer__type">{q.type === 'mcq' ? 'MCQ' : 'Written'}</span>
                <span className={`v2-pill v2-pill--${outcome.tone}`}>{outcome.label}</span>
                <span className="v2-answer__marks">
                  {q.awarded === null ? '–' : fmt(q.awarded)} / {fmt(q.max_marks)}
                </span>
              </div>
              {info?.signals.length > 0 && <AnswerSignals index={q.index} list={info.signals} />}
              {q.question && <p className="v2-answer__question">{q.question}</p>}
              <dl className="v2-answer__rows">
                <div>
                  <dt>Student</dt>
                  <dd className={q.answered ? '' : 'is-empty'}>{answerText(q, q.student_answer) || 'Not answered'}</dd>
                </div>
                <div>
                  <dt>{q.type === 'mcq' ? 'Correct' : 'Model answer'}</dt>
                  <dd>{answerText(q, q.correct_answer) || '—'}</dd>
                </div>
                {q.feedback && !edit && (
                  <div>
                    <dt>Feedback</dt>
                    <dd>{q.feedback}</dd>
                  </div>
                )}
              </dl>
              {info?.activity && <p className="v2-answer__activity">{info.activity}</p>}

              {edit && (
                <div className={`v2-answer__grade ${badMarks ? 'has-error' : ''}`}>
                  <label className="v2-input-suffix">
                    <span className="v2-sr-only">Marks for question {q.index + 1}</span>
                    <input
                      type="number"
                      className="v2-input"
                      min={0}
                      max={q.max_marks}
                      step="0.5"
                      value={edit.awarded}
                      placeholder="Marks"
                      onChange={(e) => set(q.id, { awarded: e.target.value })}
                    />
                    / {fmt(q.max_marks)}
                  </label>
                  <input
                    className="v2-input"
                    value={edit.feedback}
                    maxLength={500}
                    placeholder="Feedback for this answer (optional)"
                    aria-label={`Feedback for question ${q.index + 1}`}
                    onChange={(e) => set(q.id, { feedback: e.target.value })}
                  />
                  {q.graded_by && <span className="v2-field__hint">{GRADER[q.graded_by] || 'Marked'}</span>}
                </div>
              )}
              {badMarks && <p className="v2-field__error">Enter marks from 0 to {fmt(q.max_marks)}.</p>}
            </li>
          );
        })}
      </ol>

      {Object.keys(initial).length > 0 && (
        <div className="v2-answers__save">
          <span className="v2-field__hint">
            {changed.length ? `${changed.length} unsaved change${changed.length === 1 ? '' : 's'}` : 'Written answers can be re-marked here.'}
          </span>
          <Button size="sm" onClick={save} disabled={busy || !changed.length || invalid.length > 0}>
            {busy ? 'Saving…' : 'Save marks'}
          </Button>
        </div>
      )}
    </>
  );
}

/** One line above the answers: which answers have warnings (with a filter), or that none do. */
function SignalsSummary({ signals, questions, logsFailed, onRetry, onlyFlagged, onToggle }) {
  if (!signals) return <p className="v2-answers__note">Checking the answers for warnings…</p>;
  const names = signals.flaggedIds.map((id) => {
    const q = questions.find((x) => String(x.id) === id);
    return q ? `Q${q.index + 1}` : id;
  });
  const unlinked = signals.unlinkedPasteCount;
  return (
    <>
      {logsFailed && (
        <p className="v2-answers__note" role="status">
          Typing and copy / paste details couldn’t load, so only the text check ran.{' '}
          <button type="button" className="v2-answers__link" onClick={onRetry}>
            Try again
          </button>
        </p>
      )}
      {names.length > 0 ? (
        <div className="v2-answers__alert" role="status">
          <LuTriangleAlert aria-hidden="true" />
          <span>
            Warnings on {names.length === 1 ? 'one answer' : `${names.length} answers`} ({names.join(', ')}). They are hints to check, not proof.
          </span>
          <button type="button" className="v2-answers__link" aria-pressed={onlyFlagged} onClick={onToggle}>
            {onlyFlagged ? 'Show all answers' : 'Show only these'}
          </button>
        </div>
      ) : (
        !logsFailed && (
          <p className="v2-answers__note">
            {signals.hasTyping ? 'No warnings on any answer.' : 'No warnings. Typing wasn’t recorded for this attempt, so only the text check ran.'}
          </p>
        )
      )}
      {unlinked > 0 && (
        <p className="v2-answers__note">
          {unlinked === 1 ? 'One paste attempt' : `${unlinked} paste attempts`} couldn’t be linked to a question
          {signals.unlinkedPastes.length ? `: ${signals.unlinkedPastes.slice(0, 3).map((t) => `“${t}”`).join(', ')}` : ''}.
        </p>
      )}
    </>
  );
}

function AnswerSignals({ index, list }) {
  return (
    <ul className="v2-answer__signals" aria-label={`Warnings on question ${index + 1}`}>
      {list.map((s) => {
        const Icon = SIGNAL_ICON[s.key] || LuTriangleAlert;
        return (
          <li key={s.key} className={`v2-answer-signal v2-answer-signal--${s.tone}`}>
            <Icon aria-hidden="true" />
            <div>
              <p className="v2-answer-signal__text">
                <strong>{s.label}.</strong> {s.detail}
              </p>
              {s.quotes.length > 0 && (
                <ul className="v2-answer-signal__quotes">
                  {s.quotes.map((text, i) => (
                    <li key={i}>“{text}”</li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
