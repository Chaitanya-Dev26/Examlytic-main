import { getQuestionPattern, getSubjectInterest } from '../../data/exams';
import { useData } from '../../data/useData';
import { Card, ErrorState, Skeleton } from '../../components/ui';

// Segment colors in palette order: primary, warning, gray-400, gray-100.
const SEGMENT_COLORS = ['var(--color-primary)', 'var(--color-warning)', 'var(--color-gray-400)', 'var(--color-gray-100)'];
const PATTERN_COLORS = ['var(--color-primary)', 'var(--color-warning)', 'var(--color-gray-100)'];

// Arc geometry (SVG coords, degrees measured counter-clockwise from +x).
const VB_W = 260;
const VB_H = 170;
const CX = 130;
const CY = 140;
const R_OUT = 118;
const R_IN = 78;
const START = 195;
const END = -15;
const GAP_DEG = 5;

const pt = (r, deg) => {
  const a = (deg * Math.PI) / 180;
  return [CX + r * Math.cos(a), CY - r * Math.sin(a)];
};

function sectorPath(fromDeg, toDeg) {
  const large = Math.abs(fromDeg - toDeg) > 180 ? 1 : 0;
  const [x1, y1] = pt(R_OUT, fromDeg);
  const [x2, y2] = pt(R_OUT, toDeg);
  const [x3, y3] = pt(R_IN, toDeg);
  const [x4, y4] = pt(R_IN, fromDeg);
  return `M${x1},${y1} A${R_OUT},${R_OUT} 0 ${large} 1 ${x2},${y2} L${x3},${y3} A${R_IN},${R_IN} 0 ${large} 0 ${x4},${y4} Z`;
}

function InterestGauge({ subjects, total }) {
  const span = START - END - GAP_DEG * (subjects.length - 1);
  let cursor = START;
  const segments = subjects.map((s, i) => {
    const sweep = (s.pct / 100) * span;
    const from = cursor;
    const to = cursor - sweep;
    cursor = to - GAP_DEG;
    return (
      <path
        key={s.label}
        d={sectorPath(from, to)}
        fill={SEGMENT_COLORS[i]}
        stroke={SEGMENT_COLORS[i]}
        strokeWidth="8"
        strokeLinejoin="round"
      />
    );
  });

  return (
    <div className="v2-interest__gauge">
      <svg viewBox={`-6 -6 ${VB_W + 12} ${VB_H + 12}`} role="img" aria-label="Most interested subjects">
        {segments}
      </svg>
      <div className="v2-interest__center">
        <span className="v2-interest__center-label">Total Enroll</span>
        <span className="v2-interest__center-num">{total}</span>
      </div>
    </div>
  );
}

// One bar split by share; names and % in a key under it, so small shares
// (e.g. Written 9%, Viva 0%) never print on top of each other.
function QuestionPattern({ pattern }) {
  const top = pattern.reduce((a, b) => (b.pct > a.pct ? b : a), pattern[0]);
  return (
    <div className="v2-pattern">
      {top && (
        <p className="v2-pattern__lead">
          <span className="v2-pattern__pct">{top.pct}%</span> {top.label}
        </p>
      )}
      <div className="v2-pattern__bar" role="img" aria-label={pattern.map((p) => `${p.label} ${p.pct}%`).join(', ')}>
        {pattern.map((p, i) =>
          p.pct > 0 ? (
            <span key={p.label} className="v2-pattern__ticks" style={{ flexGrow: p.pct, '--tick-color': PATTERN_COLORS[i] }} />
          ) : null,
        )}
      </div>
      <ul className="v2-pattern__key">
        {pattern.map((p, i) => (
          <li key={p.label}>
            <span className="v2-swatch" style={{ background: PATTERN_COLORS[i] }} />
            <span className="v2-pattern__name">{p.label}</span>
            <b>{p.pct}%</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SubjectInterestCard() {
  const interest = useData(getSubjectInterest);

  return (
    <Card className="v2-interest">
      <h2 className="v2-side-title">Most Interested Subjects</h2>
      {interest.error ? (
        <ErrorState error={interest.error} onRetry={interest.refetch} compact style={{ marginTop: 16 }} />
      ) : interest.data && interest.data.subjects.length === 0 ? (
        <p className="v2-manage__empty">No finished attempts yet.</p>
      ) : interest.data ? (
        <>
          <InterestGauge subjects={interest.data.subjects} total={interest.data.totalEnroll} />
          <ul className="v2-interest__legend">
            {interest.data.subjects.map((s, i) => (
              <li key={s.label} title={`${s.label}: ${s.pct}%`}>
                <span className="v2-swatch" style={{ background: SEGMENT_COLORS[i] }} />
                <span className="v2-interest__legend-label">{s.label}</span>
                <span className="v2-interest__legend-value">{s.pct}%</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <Skeleton height={230} style={{ marginTop: 16 }} />
      )}
    </Card>
  );
}

export function QuestionPatternCard() {
  const pattern = useData(getQuestionPattern);

  return (
    <Card className="v2-pattern-card">
      <h2 className="v2-side-title">Comfortable Question Pattern</h2>
      {pattern.error ? (
        <ErrorState error={pattern.error} onRetry={pattern.refetch} compact style={{ marginTop: 16 }} />
      ) : pattern.data ? (
        <QuestionPattern pattern={pattern.data} />
      ) : (
        <Skeleton height={100} style={{ marginTop: 16 }} />
      )}
    </Card>
  );
}
