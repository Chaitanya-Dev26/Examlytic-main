import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LuArrowUpRight,
  LuAudioLines,
  LuCalendar,
  LuCalendarX,
  LuChevronRight,
  LuClock,
  LuFileText,
  LuLayoutGrid,
  LuPenLine,
  LuPlus,
  LuSearch,
  LuSquarePen,
  LuUserRound,
} from 'react-icons/lu';
import { getUpcomingExams } from '../../data/dashboard';
import { useData } from '../../data/useData';
import { useNow } from '../../components/useNow';
import { Button, Card, ErrorState, IconButton, ProgressRing, SelectPill, Skeleton } from '../../components/ui';
import { ADMIN_V2_BASE } from '../../layout/navItems';
import { formatWhen } from '../../utils/examStatus';

const RANGES = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' },
];

const TYPES = [
  { value: 'all', label: 'All', icon: LuLayoutGrid },
  { value: 'mcq', label: 'MCQ', icon: LuFileText },
  { value: 'written', label: 'Written', icon: LuPenLine },
  { value: 'viva', label: 'Viva', icon: LuAudioLines },
];
const typeLabel = (t) => TYPES.find((x) => x.value === t)?.label || '';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_LATER = 3; // rows beside the green card; the rest are behind "View all"

function timeTone({ value, unit }) {
  if (unit !== 'Days' || value <= 1) return 'danger';
  if (value <= 3) return 'warning';
  return 'success';
}

/** "1 Day Left", "5 Hours Left" */
const timeLeftLabel = ({ value, unit }) => `${value} ${value === 1 ? unit.slice(0, -1) : unit} Left`;

/** "5.43 am" */
const timeOf = (iso) => formatWhen(iso).split(', ')[1];

/** "Ready in" ring: fuller as the exam gets closer (over the coming week). */
const closeness = (startAt, now) => Math.max(0.06, 1 - Math.max(0, new Date(startAt).getTime() - now) / WEEK_MS);

/** Class · Subject · Type, skipping the empty ones. */
const details = (r) => [r.subject, typeLabel(r.type)].filter(Boolean).join(' · ');

/** The next exam: teal spotlight card with a countdown ring. */
function NextUp({ row, now, onEdit }) {
  return (
    <article className="v2-nextup">
      <div className="v2-nextup__top">
        <span className="v2-nextup__label">Next up</span>
        <IconButton label={`Edit ${row.exam}`} variant="white" size="sm" onClick={onEdit}>
          <LuArrowUpRight />
        </IconButton>
      </div>
      <h3 className="v2-nextup__title" title={row.exam}>
        {row.exam}
      </h3>
      <p className="v2-nextup__sub">
        {row.className && <span className="v2-nextup__chip">{row.className}</span>}
        {details(row)}
      </p>
      <div className="v2-nextup__bottom">
        <ul className="v2-nextup__meta">
          <li>
            <LuCalendar aria-hidden="true" /> {formatWhen(row.start_at)}
          </li>
          <li>
            <LuClock aria-hidden="true" /> {row.duration} Min
          </li>
          <li>
            <LuUserRound aria-hidden="true" /> {row.candidates ?? '—'} candidates
          </li>
        </ul>
        <ProgressRing size={76} stroke={6} value={closeness(row.start_at, now)} trackColor="rgb(255 255 255 / 0.2)" color="var(--color-warning)">
          <span className="v2-nextup__ring-num">{row.timeLeft.value}</span>
          <span className="v2-nextup__ring-label">{row.timeLeft.value === 1 ? row.timeLeft.unit.slice(0, -1) : row.timeLeft.unit} left</span>
        </ProgressRing>
      </div>
    </article>
  );
}

/** The other exams: soft rows with a date tile (so the line only needs the time). */
function LaterRow({ row, onEdit }) {
  const d = new Date(row.start_at);
  return (
    <li className="v2-later__row">
      <span className="v2-later__date" aria-hidden="true">
        <b>{d.getDate()}</b>
        <small>{MONTHS[d.getMonth()]}</small>
      </span>
      <span className="v2-later__text">
        <span className="v2-later__name" title={row.exam}>
          {row.exam}
        </span>
        <span className="v2-later__sub">
          {[row.className, timeOf(row.start_at), `${row.duration} Min`].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className={`v2-later__left v2-time--${timeTone(row.timeLeft)}`}>{timeLeftLabel(row.timeLeft)}</span>
      <IconButton label={`Edit ${row.exam}`} variant="ghost" size="sm" onClick={onEdit}>
        <LuSquarePen />
      </IconButton>
    </li>
  );
}

export default function UpcomingExams() {
  const navigate = useNavigate();
  const now = useNow(60_000);
  const [range, setRange] = useState('today');
  const [type, setType] = useState('all');
  const [search, setSearch] = useState('');
  const { data, loading, error, refetch } = useData(getUpcomingExams, range);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data || []).filter(
      (r) =>
        (type === 'all' || r.type === type) &&
        (!q || r.exam.toLowerCase().includes(q) || r.subject.toLowerCase().includes(q) || r.className.toLowerCase().includes(q)),
    );
  }, [data, type, search]);
  const openExam = (id) => navigate(`${ADMIN_V2_BASE}/exams/${id}/edit`);
  const [next, ...later] = rows;

  let body;
  if (error) body = <ErrorState error={error} onRetry={refetch} />;
  else if (loading) body = <Skeleton height={216} style={{ borderRadius: 18, marginTop: 'var(--space-5)' }} />;
  else if (!next) {
    body = (
      <div className="v2-dash-empty" role="status">
        <LuCalendarX aria-hidden="true" />
        <span>{(data || []).length ? 'No upcoming exams match your filters.' : 'No exams scheduled in this period.'}</span>
      </div>
    );
  } else {
    body = (
      <div className="v2-upcoming__body">
        <NextUp row={next} now={now} onEdit={() => openExam(next.id)} />
        {later.length ? (
          <ul className="v2-later">
            {later.slice(0, MAX_LATER).map((r) => (
              <LaterRow key={r.id} row={r} onEdit={() => openExam(r.id)} />
            ))}
          </ul>
        ) : (
          <p className="v2-later__empty">No other exams in this period.</p>
        )}
      </div>
    );
  }

  return (
    <Card className="v2-upcoming">
      <div className="v2-upcoming__head">
        <h2 className="h2">Upcoming Exams</h2>
        {!loading && !error && <span className="v2-upcoming__count">{rows.length}</span>}
        <div className="v2-upcoming__actions">
          {!loading && !error && later.length > MAX_LATER && (
            <button type="button" className="v2-upcoming__all" onClick={() => navigate(`${ADMIN_V2_BASE}/exams`)}>
              View all <LuChevronRight aria-hidden="true" />
            </button>
          )}
          <Button size="sm" className="v2-upcoming__add" onClick={() => navigate(`${ADMIN_V2_BASE}/exams/new`)}>
            <LuPlus aria-hidden="true" /> Add Exam
          </Button>
        </div>
      </div>

      <div className="v2-upcoming__toolbar">
        <div className="v2-upcoming__types" role="tablist" aria-label="Exam type">
          {TYPES.map((t) => {
            const Icon = t.icon;
            return (
              <Button
                key={t.value}
                role="tab"
                aria-selected={type === t.value}
                variant="outline"
                size="sm"
                className={type === t.value ? 'is-active' : ''}
                onClick={() => setType(t.value)}
              >
                <Icon aria-hidden="true" /> {t.label}
              </Button>
            );
          })}
        </div>
        <div className="v2-upcoming__filters">
          <label className="v2-search">
            <LuSearch aria-hidden="true" />
            <input
              type="search"
              placeholder="Search exam"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search exam"
            />
          </label>
          <SelectPill label="Date range" value={range} options={RANGES} onChange={setRange} />
        </div>
      </div>

      {body}
    </Card>
  );
}
