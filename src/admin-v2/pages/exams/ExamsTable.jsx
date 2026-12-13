import { useState } from 'react';
import { LuChevronDown, LuCopy, LuPencil } from 'react-icons/lu';
import Toggle from '../../components/Toggle';
import RowMenu from '../../components/RowMenu';
import { Button } from '../../components/ui';
import { STATUS_META, examStatus, formatWhen } from '../../utils/examStatus';

const TYPE_LABEL = { mcq: 'MCQ', written: 'Written', viva: 'Viva' };

/**
 * List view of exams (style 6, ui-mockups/admin-lists.html): short rows with
 * the title, when it opens, its status and the lock switch; clicking a row
 * slides open its class, questions, code, access and actions.
 */
export default function ExamsTable({ exams, menuItemsFor, onOpen, onCopyCode, onToggleLock }) {
  const [expanded, setExpanded] = useState(() => new Set());
  const toggleOpen = (id) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="v2-exams-table__wrap">
      <div className="v2-xlist">
        {exams.map((e) => {
          const status = examStatus(e);
          const meta = STATUS_META[status];
          const open = expanded.has(e.id);
          const subject = e.subject ? e.subject.charAt(0).toUpperCase() + e.subject.slice(1) : '';
          return (
            <div key={e.id} className={`v2-xlist__item ${open ? 'is-open' : ''}`}>
              <div className="v2-xlist__top">
                <button
                  type="button"
                  className="v2-xlist__toggle"
                  aria-expanded={open}
                  aria-controls={`exam-row-${e.id}`}
                  onClick={() => toggleOpen(e.id)}
                >
                  <span className="v2-person">
                    <span className="v2-xlist__icon" aria-hidden="true">
                      <LuPencil />
                    </span>
                    <span className="v2-person__text">
                      <span className="v2-person__name" title={e.title}>
                        {e.title}
                      </span>
                      <span className="v2-person__email">{[TYPE_LABEL[e.type], subject].filter(Boolean).join(' · ')}</span>
                    </span>
                  </span>
                  <span className="v2-xlist__key">{e.start_at ? formatWhen(e.start_at) : status === 'draft' ? 'Not scheduled' : 'Anytime'}</span>
                  <span className="v2-xlist__state">
                    <span className={`v2-pill v2-pill--${meta.tone}`}>{meta.label}</span>
                  </span>
                </button>
                <Toggle
                  hideLabel
                  id={`lock-${e.id}`}
                  label={e.is_active ? `Lock ${e.title}` : `Unlock ${e.title}`}
                  checked={e.is_active}
                  onChange={(on) => onToggleLock(e, !on)}
                />
                <button
                  type="button"
                  className="v2-xlist__chev v2-xlist__chev--btn"
                  aria-label={open ? `Hide details of ${e.title}` : `Show details of ${e.title}`}
                  aria-expanded={open}
                  onClick={() => toggleOpen(e.id)}
                >
                  <LuChevronDown aria-hidden="true" />
                </button>
              </div>
              <div className="v2-xlist__body" id={`exam-row-${e.id}`}>
                <div>
                  <div className="v2-xlist__details" inert={!open}>
                    <div className="v2-xlist__fact">
                      <span>Class</span>
                      {e.className ? <span className="v2-badge">{e.className}</span> : <span className="v2-dtable__muted">No class</span>}
                    </div>
                    <div className="v2-xlist__fact">
                      <span>Questions</span>
                      <strong>{e.questionCount}</strong>
                    </div>
                    <div className="v2-xlist__fact">
                      <span>Code</span>
                      {e.code ? (
                        <button type="button" className="v2-codechip" onClick={() => onCopyCode(e)} aria-label={`Copy code ${e.code}`}>
                          {e.code} <LuCopy aria-hidden="true" />
                        </button>
                      ) : (
                        <span className="v2-dtable__muted">Not published</span>
                      )}
                    </div>
                    <div className="v2-xlist__fact">
                      <span>Access</span>
                      <strong>{e.access_mode === 'assigned' ? 'Assigned students' : 'Open to anyone'}</strong>
                      {status === 'open' && e.live_count > 0 && (
                        <span className="v2-status v2-status--live">
                          <span className="v2-status__dot" aria-hidden="true" />
                          {e.live_count} taking now
                        </span>
                      )}
                    </div>
                    <div className="v2-xlist__actions">
                      <Button size="sm" onClick={() => onOpen(e)}>
                        <LuPencil aria-hidden="true" /> Edit exam
                      </Button>
                      <RowMenu label={`Actions for ${e.title}`} items={menuItemsFor(e)} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
