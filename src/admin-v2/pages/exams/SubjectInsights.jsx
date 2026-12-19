import { getQuestionPattern, getSubjectInterest } from '../../data/exams';
import { useData } from '../../data/useData';
import { Card, ErrorState, Skeleton } from '../../components/ui';

// Slice fills in order: solid, striped, dotted, solid (as in ReUI's c-chart-21, MIT).
const SLICE_FILLS = ['var(--color-primary)', 'url(#v2-slice-stripes)', 'url(#v2-slice-dots)', 'var(--color-gray-400)'];
const PATTERN_COLORS = ['var(--color-primary)', 'var(--color-warning)', 'var(--color-gray-100)'];

// Half pie around (0, 0); angles in degrees, counter-clockwise from +x (180 = left end).
const R_OUT = 120;
const R_IN = 70;
const CORNER = 5;
const GAP_DEG = 4;

const rad = (deg) => (deg * Math.PI) / 180;
const pt = (r, a) => `${r * Math.cos(a)},${-r * Math.sin(a)}`;

/** Ring slice from one angle to a smaller one, with rounded corners. */
function slicePath(fromDeg, toDeg) {
  const a = rad(fromDeg);
  const b = rad(toDeg);
  const s = Math.sin((a - b) / 2);
  const c = s < 1 ? Math.min(CORNER, (R_IN * s) / (1 - s)) : CORNER; // thin slices get smaller corners
  const dOut = Math.asin(c / (R_OUT - c));
  const dIn = Math.asin(c / (R_IN + c));
  const edgeOut = Math.sqrt((R_OUT - c) ** 2 - c ** 2);
  const edgeIn = Math.sqrt((R_IN + c) ** 2 - c ** 2);
  const corner = `A${c},${c} 0 0 1`;
  return [
    `M${pt(edgeIn, a)} L${pt(edgeOut, a)}`,
    `${corner} ${pt(R_OUT, a - dOut)}`,
    `A${R_OUT},${R_OUT} 0 0 1 ${pt(R_OUT, b + dOut)}`,
    `${corner} ${pt(edgeOut, b)}`,
    `L${pt(edgeIn, b)}`,
    `${corner} ${pt(R_IN, b + dIn)}`,
    `A${R_IN},${R_IN} 0 0 0 ${pt(R_IN, a - dIn)}`,
    `${corner} ${pt(edgeIn, a)} Z`,
  ].join(' ');
}

function InterestGauge({ subjects, total }) {
  const shown = subjects.map((s, i) => ({ ...s, fill: SLICE_FILLS[i] })).filter((s) => s.pct > 0);
  const sum = shown.reduce((n, s) => n + s.pct, 0);
  const span = 180 - GAP_DEG * (shown.length - 1);
  let cursor = 180;
  const slices = shown.map((s) => {
    const from = cursor;
    const to = from - (s.pct / sum) * span;
    cursor = to - GAP_DEG;
    return { ...s, d: slicePath(from, to) };
  });

  return (
    <div className="v2-interest__gauge">
      <svg
        viewBox="-122 -122 244 126"
        role="img"
        aria-label={`Most interested subjects: ${subjects.map((s) => `${s.label} ${s.pct}%`).join(', ')}`}
      >
        <defs>
          <pattern id="v2-slice-stripes" patternUnits="userSpaceOnUse" width="6" height="6">
            <rect width="6" height="6" fill="var(--color-warning)" opacity="0.3" />
            <path d="M0,6 L6,0 M-2,2 L2,-2 M4,8 L8,4" stroke="var(--color-warning)" strokeWidth="1.8" />
          </pattern>
          <pattern id="v2-slice-dots" patternUnits="userSpaceOnUse" width="5" height="5">
            <rect width="5" height="5" fill="var(--color-primary)" opacity="0.2" />
            <circle cx="2.5" cy="2.5" r="1.2" fill="var(--color-primary)" opacity="0.7" />
          </pattern>
          {/* Turns from left to right and uncovers the slices */}
          <clipPath id="v2-slice-reveal">
            <rect className="v2-interest__reveal" x="-122" y="-122" width="244" height="123" />
          </clipPath>
        </defs>
        <g clipPath="url(#v2-slice-reveal)">
          {slices.map((s) => (
            <path key={s.label} d={s.d} fill={s.fill}>
              <title>{`${s.label}: ${s.pct}%`}</title>
            </path>
          ))}
        </g>
      </svg>
      <div className="v2-interest__center">
        <span className="v2-interest__center-label">Total Enroll</span>
        <span className="v2-interest__center-num">{total}</span>
      </div>
    </div>
  );
}

/** Legend square with the slice's own fill, pattern included. */
function SliceSwatch({ fill }) {
  return (
    <svg className="v2-interest__swatch" viewBox="0 0 12 12" aria-hidden="true">
      <rect width="12" height="12" rx="3" fill={fill} />
    </svg>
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
                <SliceSwatch fill={SLICE_FILLS[i]} />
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
