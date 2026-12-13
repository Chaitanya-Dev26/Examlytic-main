import { getIntegrityOverview } from '../../data/students';
import { useData } from '../../data/useData';
import { Card, ErrorState, Skeleton } from '../../components/ui';

const TICKS = 60;
const SIZE = 168;

const BANDS = [
  { key: 'high', label: 'High', range: '90 – 100', color: 'var(--color-primary)' },
  { key: 'medium', label: 'Medium', range: '70 – 89', color: 'var(--color-warning)' },
  { key: 'low', label: 'Low', range: 'Below 70', color: 'var(--color-danger)' },
];

const EMPTY_TICK = 'var(--color-gray-100)';

function TickRing({ counts, total, centerValue, centerLabel }) {
  const c = SIZE / 2;
  const rOuter = c - 2;
  const rInner = rOuter - 16;
  const cuts = [];
  let acc = 0;
  BANDS.forEach((b) => {
    acc += total ? counts[b.key] / total : 0;
    cuts.push(acc);
  });

  return (
    <div className="v2-integrity__ring" style={{ width: SIZE, height: SIZE }}>
      <svg width={SIZE} height={SIZE} aria-hidden="true">
        {Array.from({ length: TICKS }, (_, i) => {
          const t = i / TICKS;
          const band = total ? BANDS[cuts.findIndex((cut) => t < cut)] || BANDS[BANDS.length - 1] : null;
          const a = (t * 360 - 90) * (Math.PI / 180);
          return (
            <line
              key={i}
              x1={c + rInner * Math.cos(a)}
              y1={c + rInner * Math.sin(a)}
              x2={c + rOuter * Math.cos(a)}
              y2={c + rOuter * Math.sin(a)}
              stroke={band ? band.color : EMPTY_TICK}
              strokeWidth="4"
              strokeLinecap="round"
            />
          );
        })}
      </svg>
      <div className="v2-integrity__center">
        <span className="v2-integrity__center-num">{centerValue}</span>
        <span className="v2-integrity__center-label">{centerLabel}</span>
      </div>
    </div>
  );
}

export default function IntegrityOverview() {
  const { data, error, refetch } = useData(getIntegrityOverview);
  const total = data?.total || 0;
  const pct = (n) => (total ? Math.round((n / total) * 100) : 0);

  return (
    <Card className="v2-integrity">
      <div className="v2-integrity__head">
        <h2 className="v2-side-title">Integrity Overview</h2>
        {data && (
          <span className="v2-integrity__chip">
            <strong>{total}</strong> tested
          </span>
        )}
      </div>
      {error ? (
        <ErrorState error={error} onRetry={refetch} compact style={{ marginTop: 16 }} />
      ) : !data ? (
        <Skeleton height={320} style={{ marginTop: 16 }} />
      ) : (
        <>
          <TickRing counts={data} total={total} centerValue={total ? `${pct(data.high)}%` : '—'} centerLabel="High integrity" />
          <ul className="v2-integrity__bands">
            {BANDS.map((b) => (
              <li key={b.key} className="v2-integrity__band" style={{ '--band-color': b.color }}>
                <span className="v2-integrity__dot" aria-hidden="true" />
                <span className="v2-integrity__name">
                  <strong>{b.label}</strong>
                  <span>{b.range}</span>
                </span>
                <span className="v2-integrity__count">
                  <strong>{data[b.key]}</strong>
                  {data[b.key] === 1 ? 'student' : 'students'} · {pct(data[b.key])}%
                </span>
                <span className="v2-integrity__track" aria-hidden="true">
                  <span className="v2-integrity__fill" style={{ transform: `scaleX(${pct(data[b.key]) / 100})` }} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
