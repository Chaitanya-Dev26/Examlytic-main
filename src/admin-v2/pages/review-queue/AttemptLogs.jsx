import { useMemo, useState } from 'react';
import { LuChevronDown, LuDownload, LuInfo, LuSearch, LuX } from 'react-icons/lu';
import Drawer from '../../components/Drawer';
import { ErrorState, IconButton, Button, Skeleton } from '../../components/ui';
import { useData } from '../../data/useData';
import { getAttemptLogs } from '../../data/attemptLogs';
import { filterLogEntries, formatOffset } from '../../data/mappers/attemptLogs.js';
import './AttemptLogs.css';

const DEFAULT_OFF = new Set(['checks']); // the 15 s checks are many: hidden until asked
const clock = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
};
const day = (iso) => (iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

function downloadJson(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Every log kept for one attempt, in one timeline. Opened from the Review Queue case. */
export default function AttemptLogs({ open, attemptId, studentName, onClose }) {
  const { data, loading, error, refetch } = useData(getAttemptLogs, open ? attemptId : null);
  const [hidden, setHidden] = useState(DEFAULT_OFF);
  const [search, setSearch] = useState('');

  const shown = useMemo(() => {
    if (!data) return [];
    const on = new Set(data.categories.map((c) => c.key).filter((k) => !hidden.has(k)));
    return filterLogEntries(data.entries, on, search);
  }, [data, hidden, search]);

  const toggle = (key) =>
    setHidden((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  let body;
  if (error) body = <ErrorState error={error} onRetry={refetch} />;
  else if (loading || !data) body = <Skeleton height={360} />;
  else {
    const a = data.attempt;
    body = (
      <>
        <section className="v2-logs__card" aria-labelledby="v2-logs-id">
          <h3 id="v2-logs-id" className="v2-side-title">Identity &amp; network</h3>
          <dl className="v2-logs__facts">
            {data.identity.map((r) => (
              <div key={r.label} className="v2-logs__fact">
                <dt>{r.label}</dt>
                <dd className={r.mono ? 'is-mono' : ''}>{r.value}</dd>
                {r.note && <p className="v2-logs__note">{r.note}</p>}
              </div>
            ))}
          </dl>
          <p className="v2-logs__meta">
            {a.exam_title} · status {a.status || '—'} · started {day(a.started_at)} · submitted {day(a.submitted_at)}
          </p>
        </section>

        <div className="v2-logs__toolbar">
          <label className="v2-logs__search">
            <LuSearch aria-hidden="true" />
            <input
              className="v2-input"
              type="search"
              placeholder="Search logs (type, IP, key, question…)"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search logs"
            />
          </label>
          <div className="v2-logs__chips" role="group" aria-label="Show log types">
            {data.categories.filter((c) => c.count > 0).map((c) => (
              <button
                key={c.key}
                type="button"
                className={`v2-logs__chip ${hidden.has(c.key) ? '' : 'is-on'}`}
                aria-pressed={!hidden.has(c.key)}
                onClick={() => toggle(c.key)}
              >
                {c.label} <span>{c.count}</span>
              </button>
            ))}
          </div>
        </div>

        <p className="v2-logs__count">
          Showing {shown.length} of {data.entries.length} logs
          {hidden.has('checks') && data.categories.find((c) => c.key === 'checks')?.count > 0 && ' · 15 s checks hidden'}
        </p>

        {shown.length === 0 ? (
          <p className="v2-logs__empty"><LuInfo aria-hidden="true" /> No logs match.</p>
        ) : (
          <ol className="v2-logs__list">
            {shown.map((e) => (
              <Entry key={e.id} entry={e} />
            ))}
          </ol>
        )}
      </>
    );
  }

  return (
    <Drawer open={open} onClose={onClose} label="Attempt logs" width={880}>
      <div className="v2-logs">
        <header className="v2-logs__head">
          <div>
            <h2 className="v2-review__title">Logs</h2>
            <p className="v2-logs__sub">{studentName}{data?.attempt?.exam_title ? ` · ${data.attempt.exam_title}` : ''}</p>
          </div>
          <div className="v2-logs__head-actions">
            {data && (
              <Button variant="outline" size="sm" onClick={() => downloadJson(`logs-${(studentName || 'student').replace(/\W+/g, '-')}-${attemptId.slice(0, 8)}.json`, data.raw)}>
                <LuDownload aria-hidden="true" /> Download
              </Button>
            )}
            <IconButton label="Close logs" variant="ghost" onClick={onClose}>
              <LuX />
            </IconButton>
          </div>
        </header>
        <div className="v2-logs__body">{body}</div>
      </div>
    </Drawer>
  );
}

function Entry({ entry }) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState(false);
  return (
    <li className={`v2-logs__entry v2-logs__entry--${entry.severity}`}>
      <button type="button" className="v2-logs__row" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="v2-logs__time">
          {clock(entry.at)}
          <span>{formatOffset(entry.offset)}</span>
        </span>
        <span className="v2-logs__dot" aria-hidden="true" />
        <span className="v2-logs__text">
          <span className="v2-logs__title">
            {entry.title}
            <span className="v2-logs__cat">{entry.category === 'checks' ? '15 s check' : entry.category}</span>
          </span>
          {entry.summary && <span className="v2-logs__summary">{entry.summary}</span>}
        </span>
        <LuChevronDown className="v2-logs__chevron" aria-hidden="true" />
      </button>
      {open && (
        <div className="v2-logs__details">
          {entry.fields.length > 0 ? (
            <dl className="v2-logs__fields">
              {entry.fields.map((f, i) => (
                <div key={`${f.label}-${i}`}>
                  <dt>{f.label}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="v2-logs__muted">No extra details.</p>
          )}
          <button type="button" className="v2-logs__raw-toggle" onClick={() => setRaw((r) => !r)}>
            {raw ? 'Hide raw record' : 'Show raw record'}
          </button>
          {raw && <pre className="v2-logs__raw">{JSON.stringify(entry.raw, null, 2)}</pre>}
        </div>
      )}
    </li>
  );
}
