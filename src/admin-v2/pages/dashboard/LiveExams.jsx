import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LuArrowUpRight,
  LuAtom,
  LuBookOpen,
  LuCalculator,
  LuCalendar,
  LuCalendarPlus,
  LuChevronLeft,
  LuChevronRight,
  LuClock,
  LuCode,
  LuDna,
  LuFlaskConical,
  LuTv,
  LuUserRound,
} from 'react-icons/lu';
import { listExams } from '../../data/exams';
import { liveExamSlots } from '../../data/mappers/dashboard';
import { withDemoExams } from '../../data/demoExams';
import { useData } from '../../data/useData';
import { useNow } from '../../components/useNow';
import { Card, ErrorState, IconButton, ProgressRing, Skeleton } from '../../components/ui';
import { useElementWidth } from '../../components/useElementWidth';
import { ADMIN_V2_BASE } from '../../layout/navItems';
import { formatWhen } from '../../utils/examStatus';

const CARD_W = 304; // one card in front, the next one showing beside it
const MAX_CARD_W = 420;
const GAP = 8; // the cards behind are scaled down, which adds to the gap you see
const EDGE = 24; // space after the last card
const REFRESH_MS = 60_000; // students in the exam

const SUBJECT_ICONS = [
  [/phys/, LuAtom],
  [/chem/, LuFlaskConical],
  [/math|algebra/, LuCalculator],
  [/bio/, LuDna],
  [/english|grammar|language/, LuBookOpen],
  [/computer|program|react|c\+\+|dsa|code|system design/, LuCode],
];
const iconFor = (subject) => SUBJECT_ICONS.find(([re]) => re.test(subject))?.[1] || LuAtom;

/** "9.00 AM" in the admin's local time */
function clock(iso) {
  const d = new Date(iso);
  const h = d.getHours();
  return `${((h + 11) % 12) + 1}.${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** What each kind of card shows (see liveExamSlots). */
function cardContent(slot) {
  if (slot.kind === 'live') {
    const windowed = slot.minutesLeft !== null;
    return {
      icon: iconFor(slot.subject),
      title: slot.title,
      dot: 'live',
      status: 'Live Now',
      action: `Open ${slot.title} in the Live Monitor`,
      meta: [
        { icon: LuClock, text: windowed ? `${clock(slot.start_at)} - ${clock(slot.end_at)}` : 'Open anytime' },
        { icon: LuUserRound, text: `${slot.students} ${slot.students === 1 ? 'Student' : 'Students'}` },
      ],
      ring: windowed
        ? { value: slot.minutesLeft / slot.totalMinutes, num: slot.minutesLeft, unit: 'min', label: 'Left' }
        : { value: 1, label: 'Open' },
    };
  }
  if (slot.kind === 'next') {
    const { value, unit } = slot.timeLeft;
    return {
      icon: iconFor(slot.subject.toLowerCase()),
      title: slot.title,
      dot: 'next',
      status: 'Up next',
      action: `Edit ${slot.title}`,
      meta: [
        { icon: LuCalendar, text: formatWhen(slot.start_at) },
        { icon: LuClock, text: `${slot.duration} Min` },
      ],
      ring: { value: 0, num: value, label: `${value === 1 ? unit.slice(0, -1) : unit} left` },
    };
  }
  if (slot.kind === 'none-live') {
    return { icon: LuTv, title: 'No exam is live', dot: 'off', status: 'Live exams show up here', action: 'Open the Live Monitor' };
  }
  return { icon: LuCalendarPlus, title: 'Nothing scheduled', dot: 'off', status: 'No exams in the next 30 days', action: 'Add an exam' };
}

function LiveExamCard({ slot, active, onSelect, onOpen, width }) {
  const c = cardContent(slot);
  const Icon = c.icon;
  return (
    <article className={`v2-live-card ${active ? 'is-active' : ''}`} style={{ width }} onClick={onSelect}>
      <div className="v2-live-card__top">
        <span className="v2-live-card__icon">
          <Icon aria-hidden="true" />
        </span>
        <IconButton
          label={c.action}
          variant={active ? 'white' : undefined}
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
        >
          <LuArrowUpRight />
        </IconButton>
      </div>

      <h3 className="v2-live-card__title" title={c.title}>
        {c.title}
      </h3>
      <p className="v2-live-card__status">
        <span className={`v2-dot v2-live-card__dot--${c.dot}`} /> {c.status}
      </p>

      {c.ring && (
        <div className="v2-live-card__bottom">
          <ul className="v2-live-card__meta">
            {c.meta.map((row) => {
              const RowIcon = row.icon;
              return (
                <li key={row.text}>
                  <RowIcon aria-hidden="true" /> <span>{row.text}</span>
                </li>
              );
            })}
          </ul>
          <ProgressRing
            size={width < 300 ? 76 : 88}
            stroke={width < 300 ? 6 : 7}
            value={c.ring.value}
            trackColor={active ? 'var(--color-white)' : 'var(--color-primary)'}
            color={c.ring.value > 0 ? 'var(--color-success)' : 'transparent'}
          >
            {c.ring.num !== undefined && (
              <span className="v2-live-card__ring-num">
                {c.ring.num} {c.ring.unit && <small>{c.ring.unit}</small>}
              </span>
            )}
            <span className="v2-live-card__ring-label">{c.ring.label}</span>
          </ProgressRing>
        </div>
      )}
    </article>
  );
}

/**
 * Exams live right now (scheduled windows covering now, or anytime exams with
 * students in them): the picked one in front, the next one beside it. Always at
 * least two cards, see liveExamSlots.
 */
export default function LiveExams() {
  const navigate = useNavigate();
  const { data, loading, error, refetch } = useData(listExams);
  const now = useNow(30_000);
  const cards = useMemo(() => liveExamSlots(withDemoExams(data || []), now), [data, now]);
  const [picked, setIndex] = useState(0);
  const count = cards.length;
  const index = Math.min(picked, Math.max(0, count - 1));
  const [viewportRef, viewportW] = useElementWidth();
  // Two or more whole cards when the row has room for them; otherwise one card
  // and the start of the next, cut off at the edge.
  const room = viewportW - EDGE;
  const whole = Math.min(count, Math.floor((room + GAP) / (CARD_W + GAP)));
  const cardW = whole >= 2 ? Math.min(MAX_CARD_W, (room - GAP * (whole - 1)) / whole) : Math.min(CARD_W, (viewportW || Infinity) * 0.85);
  // The picked card moves to the front; the row stops at the last card.
  const maxShift = Math.max(0, count * (cardW + GAP) - GAP + EDGE - viewportW);
  const shift = viewportW > 0 ? Math.min(index * (cardW + GAP), maxShift) : 0;

  useEffect(() => {
    const t = setInterval(() => refetch(), REFRESH_MS);
    return () => clearInterval(t);
  }, [refetch]);

  // Touch: swipe sideways to the next / previous card.
  const touchX = useRef(null);
  const onTouchEnd = (e) => {
    if (touchX.current === null) return;
    const moved = e.changedTouches[0].clientX - touchX.current;
    touchX.current = null;
    if (Math.abs(moved) > 40) setIndex(Math.max(0, Math.min(count - 1, index + (moved < 0 ? 1 : -1))));
  };

  const open = (slot) => {
    if (slot.kind === 'live') navigate(`${ADMIN_V2_BASE}/live-monitor?exam=${slot.id}`);
    else if (slot.kind === 'next') navigate(`${ADMIN_V2_BASE}/exams/${slot.id}/edit`);
    else if (slot.kind === 'none-live') navigate(`${ADMIN_V2_BASE}/live-monitor`);
    else navigate(`${ADMIN_V2_BASE}/exams/new`);
  };

  let body;
  if (error && !data) body = <ErrorState error={error} onRetry={refetch} />;
  else if (loading) {
    body = (
      <div className="v2-live__track" style={{ gap: GAP * 2 }}>
        {[0, 1].map((i) => (
          <Skeleton key={i} height={272} width={cardW} style={{ borderRadius: 20, flex: 'none' }} />
        ))}
      </div>
    );
  } else {
    body = (
      <div className="v2-live__track" style={{ gap: GAP, transform: `translateX(-${shift}px)` }}>
        {cards.map((slot, i) => (
          <LiveExamCard
            key={slot.id}
            slot={slot}
            active={i === index}
            onSelect={() => setIndex(i)}
            onOpen={() => open(slot)}
            width={cardW}
          />
        ))}
      </div>
    );
  }

  return (
    <Card className="v2-live">
      <div className="v2-card-head">
        <h2 className="h2">Live Exams Monitoring</h2>
        <div className="v2-live__nav">
          <IconButton label="Previous exam" variant="ghost" disabled={index === 0} onClick={() => setIndex(Math.max(0, index - 1))}>
            <LuChevronLeft />
          </IconButton>
          <IconButton
            label="Next exam"
            variant="primary"
            disabled={index >= count - 1}
            onClick={() => setIndex(Math.min(count - 1, index + 1))}
          >
            <LuChevronRight />
          </IconButton>
        </div>
      </div>

      <div
        className="v2-live__viewport"
        ref={viewportRef}
        onTouchStart={(e) => {
          touchX.current = e.touches[0].clientX;
        }}
        onTouchEnd={onTouchEnd}
      >
        {body}
      </div>
    </Card>
  );
}
