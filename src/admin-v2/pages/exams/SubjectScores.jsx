import { LuArrowUpRight } from 'react-icons/lu';
import { getSubjectScores } from '../../data/exams';
import { useData } from '../../data/useData';
import { Card, ErrorState, IconButton, Skeleton } from '../../components/ui';
import { useElementWidth } from '../../components/useElementWidth';

const LEVELS = 5;

// Split a subject name into lines of about 13 characters (at most 2; the
// second is shortened with "…") so long names stay inside the card.
function labelLines(label, max = 13) {
  const words = String(label).split(/\s+/);
  const lines = [];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if (last !== undefined && (last + ' ' + w).length <= max) lines[lines.length - 1] = `${last} ${w}`;
    else lines.push(w);
  }
  if (lines.length > 2) lines.splice(1, lines.length - 1, lines.slice(1).join(' '));
  return lines.map((l) => (l.length > max + 4 ? `${l.slice(0, max + 2)}…` : l));
}

function Radar({ scores, width }) {
  // Leave ~66px each side for the subject labels; cap the radius so it stays tidy on wide cards.
  const r = Math.max(60, Math.min(width / 2 - 66, 118));
  const height = 2 * r + 64;
  const cx = width / 2;
  const cy = height / 2;
  const n = scores.length;
  const angle = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const point = (i, value) => [cx + r * value * Math.cos(angle(i)), cy + r * value * Math.sin(angle(i))];
  const poly = (fn) => scores.map((_, i) => fn(i).join(',')).join(' ');
  const c = cx;

  return (
    <svg width={width} height={height} role="img" aria-label="Average score per subject" className="v2-radar">
      {Array.from({ length: LEVELS }, (_, l) => (
        <polygon
          key={l}
          points={poly((i) => point(i, (l + 1) / LEVELS))}
          fill="none"
          stroke="var(--color-gray-100)"
          strokeWidth="1"
        />
      ))}
      {scores.map((s, i) => {
        const [x, y] = point(i, 1);
        return <line key={s.label} x1={cx} y1={cy} x2={x} y2={y} stroke="var(--color-gray-100)" strokeWidth="1" />;
      })}

      <polygon
        points={poly((i) => point(i, scores[i].score / 100))}
        fill="var(--color-primary)"
        fillOpacity="0.55"
        stroke="var(--color-primary)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {scores.map((s, i) => {
        const [x, y] = point(i, s.score / 100);
        return <circle key={s.label} cx={x} cy={y} r="3" fill="var(--color-primary)" />;
      })}

      {scores.map((s, i) => {
        const [x, y] = point(i, 1.14);
        const cos = Math.cos(angle(i));
        const anchor = Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end';
        const lines = labelLines(s.label);
        // Labels above the centre grow upwards, so they never cover the chart.
        const top = Math.sin(angle(i)) < -0.2 ? y + 4 - (lines.length - 1) * 14 : y + 4;
        return (
          <text key={s.label} x={x} y={top} textAnchor={anchor} className="v2-radar__label">
            <title>{s.label}</title>
            {lines.map((line, j) => (
              <tspan key={j} x={x} dy={j ? 14 : 0}>
                {line}
              </tspan>
            ))}
          </text>
        );
      })}
      <text x={c} y={cy - r + 14} textAnchor="middle" className="v2-radar__scale">
        100
      </text>
      <text x={c} y={cy + 4} textAnchor="middle" className="v2-radar__scale">
        0
      </text>
    </svg>
  );
}

export default function SubjectScores() {
  const { data, error, refetch } = useData(getSubjectScores);
  const [ref, width] = useElementWidth();

  return (
    <Card className="v2-scores">
      <div className="v2-card-head">
        <h2 className="v2-side-title">Subject Wise Average Score</h2>
        <IconButton label="Open subject scores">
          <LuArrowUpRight />
        </IconButton>
      </div>
      <div ref={ref} className="v2-scores__chart">
        {error ? (
          <ErrorState error={error} onRetry={refetch} />
        ) : data && data.length < 3 ? (
          // A radar needs at least 3 subjects; show a plain list until then.
          data.length === 0 ? (
            <p className="v2-manage__empty">No graded attempts yet.</p>
          ) : (
            <ul className="v2-interest__legend">
              {data.map((s) => (
                <li key={s.label} title={`${s.label}: ${s.score}%`}>
                  <span className="v2-interest__legend-label">{s.label}</span>
                  <span className="v2-interest__legend-value">{s.score}%</span>
                </li>
              ))}
            </ul>
          )
        ) : data && width > 0 ? (
          <Radar scores={data} width={width} />
        ) : (
          <Skeleton height={260} />
        )}
      </div>
    </Card>
  );
}
