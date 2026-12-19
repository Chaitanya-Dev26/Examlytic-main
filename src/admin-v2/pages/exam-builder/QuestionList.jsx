import { useEffect, useRef, useState } from 'react';
import { LuFileJson, LuGripVertical, LuLibrary, LuListChecks, LuPenLine, LuPlus, LuSlidersHorizontal, LuSparkles } from 'react-icons/lu';
import { MARKS_MAX, MARKS_MIN, cleanMarks, questionIssues, totalMarks } from '../../utils/questionFormat';

/** "Set marks": marks for every question of a type, and for new ones. */
function SetMarks({ defaults, counts, onApply, onClose }) {
  const [mcq, setMcq] = useState(String(defaults.mcq));
  const [written, setWritten] = useState(String(defaults.written));
  const ok = cleanMarks(mcq) !== null && cleanMarks(written) !== null
    && Number.isInteger(Number(mcq)) && Number.isInteger(Number(written));
  const row = (label, value, setValue, count) => (
    <label className="v2-setmarks__row">
      <span>{label}<small>{count} in this exam</small></span>
      <input className="v2-input" type="number" inputMode="numeric" min={MARKS_MIN} max={MARKS_MAX} step={1} value={value} onChange={(e) => setValue(e.target.value)} />
      <em>marks each</em>
    </label>
  );
  return (
    <div className="v2-setmarks" role="group" aria-label="Set marks">
      {row('Multiple choice', mcq, setMcq, counts.mcq)}
      {row('Written', written, setWritten, counts.written)}
      <p className="v2-setmarks__note">Whole numbers from {MARKS_MIN} to {MARKS_MAX}. New questions you add, generate or import start with these.</p>
      <div className="v2-setmarks__actions">
        <button type="button" className="v2-qlist__tool" onClick={onClose}>Cancel</button>
        <button type="button" className="v2-qlist__addbtn" disabled={!ok} onClick={() => onApply({ mcq: cleanMarks(mcq), written: cleanMarks(written) })}>Apply to all</button>
      </div>
    </div>
  );
}

export default function QuestionList({ questions, selectedId, onSelect, onAdd, onReorder, onOpenAi, onOpenJson, onOpenBank, showIssues, markDefaults, onSetMarks }) {
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);
  const [setMarksOpen, setSetMarksOpen] = useState(false);
  const total = totalMarks(questions);

  // On phones the questions are a sideways row: keep the chosen one in view.
  const listRef = useRef(null);
  useEffect(() => {
    const list = listRef.current;
    const item = list?.querySelector('[aria-current="true"]');
    if (!item || list.scrollWidth <= list.clientWidth) return;
    const a = item.getBoundingClientRect();
    const b = list.getBoundingClientRect();
    list.scrollLeft += a.left + a.width / 2 - (b.left + b.width / 2);
  }, [selectedId, questions.length]);

  const counts = { mcq: questions.filter((q) => q.type === 'mcq').length, written: questions.filter((q) => q.type !== 'mcq').length };

  return (
    <nav className="v2-qlist" aria-label="Questions">
      <div className="v2-qlist__head">
        <span className="v2-side-title">Questions</span>
        <span className="v2-side-meta">
          {questions.length} · {total} marks
        </span>
      </div>
      {onSetMarks && (
        <button type="button" className={`v2-qlist__setmarks${setMarksOpen ? ' is-open' : ''}`} aria-expanded={setMarksOpen} onClick={() => setSetMarksOpen((v) => !v)}>
          <LuSlidersHorizontal aria-hidden="true" /> Set marks
        </button>
      )}
      {setMarksOpen && (
        <SetMarks
          defaults={markDefaults}
          counts={counts}
          onClose={() => setSetMarksOpen(false)}
          onApply={(d) => { onSetMarks(d); setSetMarksOpen(false); }}
        />
      )}

      <ol ref={listRef} className="v2-qlist__items">
        {questions.map((q, i) => {
          const incomplete = questionIssues(q).length > 0;
          const Icon = q.type === 'mcq' ? LuListChecks : LuPenLine;
          return (
            <li
              key={q.id}
              draggable
              onDragStart={(e) => {
                setDragId(q.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (overId !== q.id) setOverId(q.id);
              }}
              onDragLeave={() => setOverId((o) => (o === q.id ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                if (dragId && dragId !== q.id) onReorder(dragId, q.id);
                setDragId(null);
                setOverId(null);
              }}
              onDragEnd={() => {
                setDragId(null);
                setOverId(null);
              }}
              className={[dragId === q.id ? 'is-dragging' : '', overId === q.id && dragId !== q.id ? 'is-over' : ''].join(' ')}
            >
              <button
                type="button"
                className={`v2-qlist__item ${q.id === selectedId ? 'is-active' : ''} ${showIssues && incomplete ? 'has-issue' : ''}`}
                onClick={() => onSelect(q.id)}
                aria-current={q.id === selectedId ? 'true' : undefined}
              >
                <LuGripVertical className="v2-qlist__grip" aria-hidden="true" />
                <span className="v2-qlist__num">{i + 1}</span>
                <span className="v2-qlist__text">{q.text.trim() || <em>Untitled question</em>}</span>
                <span className="v2-qlist__meta">
                  <span className={`v2-qlist__marks${q.marksUnset ? ' is-unset' : ''}`} title={q.marksUnset ? 'No marks saved: counted as 1' : undefined}>
                    {cleanMarks(q.marks) ?? '–'} {cleanMarks(q.marks) === 1 ? 'mark' : 'marks'}
                  </span>
                  <Icon aria-label={q.type === 'mcq' ? 'Multiple choice' : 'Written'} />
                  {incomplete ? <span className="v2-qlist__dot" aria-label="Incomplete" /> : null}
                </span>
              </button>
            </li>
          );
        })}
        {questions.length === 0 && <li className="v2-qlist__empty">No questions yet.</li>}
      </ol>

      <div className="v2-qlist__actions">
        <div className="v2-qlist__add">
          <button type="button" className="v2-qlist__addbtn" onClick={() => onAdd('mcq')}>
            <LuPlus aria-hidden="true" /> Multiple choice
          </button>
          <button type="button" className="v2-qlist__addbtn" onClick={() => onAdd('written')}>
            <LuPlus aria-hidden="true" /> Written
          </button>
        </div>
        <button type="button" className="v2-qlist__tool v2-qlist__tool--ai" onClick={onOpenAi}>
          <LuSparkles aria-hidden="true" /> Generate with AI
        </button>
        <div className="v2-qlist__add">
          <button type="button" className="v2-qlist__tool" onClick={onOpenBank}>
            <LuLibrary aria-hidden="true" /> From bank
          </button>
          <button type="button" className="v2-qlist__tool" onClick={onOpenJson}>
            <LuFileJson aria-hidden="true" /> Import JSON
          </button>
        </div>
      </div>
    </nav>
  );
}
