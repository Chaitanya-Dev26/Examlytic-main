import { useEffect, useRef, useState } from 'react';
import { getAttendanceVsPass } from '../../data/dashboard';
import { niceMax } from '../../data/mappers/dashboard';
import { useData } from '../../data/useData';
import { Card, ErrorState, SelectPill, Skeleton } from '../../components/ui';
import { useElementWidth } from '../../components/useElementWidth';

const PERIODS = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'yearly', label: 'Yearly' },
];

const CHART_H = 300;
const PAD = { top: 12, right: 8, bottom: 34 };
const AXIS_W = 40; // the numbers on the left; they stay put when the plot scrolls
const BAR_W = 14;
const TIP_W = 148;
const TIP_H = 112;
const TIP_GAP = 14; // between the selected bar and its tooltip
// Phones: a shorter chart whose periods keep a readable width and scroll sideways.
const PHONE_W = 420;
const PHONE_H = 240;

/** Smooth curve through points (Catmull-Rom converted to cubic Bézier). */
function smoothPath(pts) {
  if (!pts.length) return '';
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${c1x},${c1y} ${c2x},${c2y} ${p2.x},${p2.y}`;
  }
  return d;
}

/**
 * Attendance bars with the passed line over them (look based on EvilCharts'
 * composed chart). The marker, tooltip and month underline are single elements
 * that glide to the selected period; the bars only cross-fade.
 */
function Chart({ months }) {
  const [ref, width] = useElementWidth();
  // Start on the latest period; the y axis scales to the busiest one.
  const [active, setActive] = useState(months.length - 1);
  const yMax = niceMax(Math.max(0, ...months.map((m) => m.attended)));
  const yTicks = [0, 1, 2, 3, 4, 5].map((i) => Math.round((yMax * i) / 5));

  const phone = width > 0 && width < PHONE_W;
  const chartH = phone ? PHONE_H : CHART_H;
  const minStep = phone ? (months.some((m) => m.label.length > 4) ? 48 : 36) : 0;
  const viewW = Math.max(0, width - AXIS_W);
  const svgW = Math.max(viewW, months.length * minStep + PAD.right);
  const plotH = chartH - PAD.top - PAD.bottom;
  const step = months.length ? (svgW - PAD.right) / months.length : 0;
  const x = (i) => step * i + step / 2;
  const y = (v) => PAD.top + plotH * (1 - Math.min(v, yMax) / yMax);
  const points = months.map((m, i) => ({ x: x(i), y: y(m.passed) }));
  const line = smoothPath(points);
  const current = months[active];

  // Start at the latest period, which is the selected one.
  const scrollRef = useRef(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [svgW]);

  // The part of the plot on screen (phones scroll it), so the tooltip stays inside.
  const [view, setView] = useState(null);
  const select = (i) => {
    const el = scrollRef.current;
    if (el) setView({ left: el.scrollLeft, right: el.scrollLeft + el.clientWidth });
    setActive(i);
  };
  const viewLeft = view ? view.left : svgW - viewW;
  const viewRight = Math.min(view ? view.right : svgW, svgW);

  let tipX = 0;
  let tipY = 0;
  if (current) {
    const right = x(active) + TIP_GAP;
    tipX = right + TIP_W <= viewRight ? right : Math.max(viewLeft, x(active) - TIP_GAP - TIP_W);
    tipY = Math.max(0, Math.min(y(current.attended) - 24, PAD.top + plotH - TIP_H));
  }

  return (
    <div ref={ref} className="v2-chart">
      {width > 0 && (
        <svg className="v2-chart__y" width={AXIS_W} height={chartH} aria-hidden="true">
          {yTicks.map((t) => (
            <text key={t} x={0} y={y(t) + 4} className="v2-chart__axis">
              {t}
            </text>
          ))}
        </svg>
      )}
      <div ref={scrollRef} className="v2-chart__scroll">
        {width > 0 && (
          <svg width={svgW} height={chartH} role="img" aria-label="Finished and passed attempts per period">
            <defs>
              <linearGradient id="v2-bar-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.34" />
                <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0.06" />
              </linearGradient>
              {/* Uncovers the line from left to right */}
              <clipPath id="v2-line-reveal">
                <rect className="v2-chart__reveal" x={0} y={-12} width={svgW} height={chartH + 24} />
              </clipPath>
            </defs>

            {yTicks.map((t) => (
              <line
                key={t}
                x1={0}
                x2={svgW - PAD.right}
                y1={y(t)}
                y2={y(t)}
                stroke="var(--color-gray-100)"
                strokeDasharray="3 4"
              />
            ))}

            {months.map((m, i) => {
              const bar = {
                x: x(i) - BAR_W / 2,
                y: y(m.attended),
                width: BAR_W,
                height: Math.max(0, y(0) - y(m.attended)),
                rx: BAR_W / 2,
              };
              return (
                <g key={m.label} className={`v2-chart__bar ${i === active ? 'is-active' : ''}`}>
                  <g className="v2-chart__grow" style={{ animationDelay: `${i * 40}ms` }}>
                    <rect {...bar} fill="url(#v2-bar-grad)" />
                    <rect {...bar} className="v2-chart__solid" fill="var(--color-primary)" />
                  </g>
                </g>
              );
            })}

            <g clipPath="url(#v2-line-reveal)" fill="none" stroke="var(--color-primary)" strokeLinecap="round">
              <path d={line} strokeWidth="9" strokeOpacity="0.1" />
              <path d={line} strokeWidth="2.5" />
              {points.map((p, i) => (
                <circle key={months[i].label} cx={p.x} cy={p.y} r={3.5} fill="var(--color-white)" strokeWidth="2" />
              ))}
            </g>

            {months.map((m, i) => (
              <text
                key={m.label}
                x={x(i)}
                y={chartH - 12}
                textAnchor="middle"
                className={`v2-chart__month ${i === active ? 'is-active' : ''}`}
              >
                {m.label}
              </text>
            ))}

            {current && (
              <>
                <g className="v2-chart__glide" style={{ transform: `translate(${x(active)}px, ${chartH - 4}px)` }}>
                  <line x1={-12} x2={12} y1={0} y2={0} stroke="var(--color-primary)" strokeWidth="2" strokeLinecap="round" />
                </g>
                <g className="v2-chart__glide" style={{ transform: `translate(${x(active)}px, ${points[active].y}px)` }}>
                  <g className="v2-chart__marker">
                    <circle r={11} fill="var(--color-primary)" fillOpacity="0.16" />
                    <circle r={6} fill="var(--color-white)" stroke="var(--color-primary)" strokeWidth="3" />
                  </g>
                </g>
              </>
            )}

            {/* Hover / tap targets */}
            {months.map((m, i) => (
              <rect
                key={`hit-${m.label}`}
                x={step * i}
                y={0}
                width={step}
                height={chartH}
                fill="transparent"
                onMouseEnter={() => select(i)}
                onClick={() => select(i)}
              />
            ))}
          </svg>
        )}

        {current && width > 0 && (
          <div className="v2-chart__tooltip" style={{ width: TIP_W, transform: `translate(${tipX}px, ${tipY}px)` }}>
            <p className="v2-chart__tip-title">{current.label}</p>
            <p>
              <span>Attended</span> <strong>{current.attended}</strong>
            </p>
            <p>
              <span>Passed</span> <strong>{current.passed}</strong>
            </p>
            <p>
              <span>Pass rate</span> <strong>{current.passRate == null ? '—' : `${current.passRate}%`}</strong>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AttendanceChart() {
  const [period, setPeriod] = useState('monthly');
  const { data, loading, error, refetch } = useData(getAttendanceVsPass, period);

  return (
    <Card className="v2-attendance">
      <div className="v2-card-head">
        <h2 className="h2">Total Attendance vs Total Pass</h2>
        <SelectPill label="Chart period" value={period} options={PERIODS} onChange={setPeriod} />
      </div>

      <div className="v2-attendance__meta">
        <p className="v2-attendance__avg">
          AVG Passing Rate{' '}
          <span className="v2-attendance__avg-num">{data?.avgPassingRate != null ? `${data.avgPassingRate}%` : '—'}</span>
        </p>
        <div className="v2-legend">
          <span className="v2-legend__item">
            <span className="v2-legend__swatch v2-legend__swatch--fill" /> Total Attendance
          </span>
          <span className="v2-legend__item">
            <span className="v2-legend__swatch v2-legend__swatch--ring" /> Passed
          </span>
        </div>
      </div>

      {error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : loading || !data ? (
        <Skeleton height={CHART_H} />
      ) : (
        // Remount per period so the highlighted bar starts on the latest one.
        <Chart key={period} months={data.months} />
      )}
    </Card>
  );
}
