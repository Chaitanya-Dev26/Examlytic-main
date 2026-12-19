import './charts.css';

// Adapted from Bklit UI's Radar Chart (MIT, see LICENSE-bklit-ui.txt).
const LEVELS = 5;
const LINE = 14;

// Split a name into lines of about 13 characters (at most 2; the second is
// shortened with "…") so long names stay inside the card.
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

/**
 * One value per axis (at least 3 axes). The grid grows from the centre, then
 * the shape opens with its points.
 * items: [{ label, value (0-100) }]
 */
export default function RadarChart({ items, width, active, onActive, ariaLabel }) {
  // ~66px each side for the names; the radius is capped so it stays tidy on wide cards.
  const r = Math.max(60, Math.min(width / 2 - 66, 112));
  const half = r + 48;
  const angle = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / items.length;
  const at = (i, share) => [r * share * Math.cos(angle(i)), r * share * Math.sin(angle(i))];
  const ring = (share) => items.map((_, i) => at(i, share(i)).join(',')).join(' ');

  return (
    <svg
      className={`v2-rad ${active !== null ? 'has-active' : ''}`}
      width={width}
      height={half * 2}
      viewBox={`${-width / 2} ${-half} ${width} ${half * 2}`}
      role="img"
      aria-label={ariaLabel}
      onMouseLeave={() => onActive(null)}
    >
      {Array.from({ length: LEVELS }, (_, l) => (
        <polygon key={l} className="v2-rad__grid" points={ring(() => (l + 1) / LEVELS)} style={{ animationDelay: `${l * 40}ms` }} />
      ))}
      {items.map((item, i) => {
        const [x, y] = at(i, 1);
        return <line key={item.label} className="v2-rad__grid" x1={0} y1={0} x2={x} y2={y} style={{ animationDelay: `${i * 25}ms` }} />;
      })}

      <polygon className="v2-rad__area" points={ring((i) => items[i].value / 100)} />
      {items.map((item, i) => {
        const [x, y] = at(i, item.value / 100);
        return (
          <g key={item.label} className="v2-rad__point" style={{ transform: `translate(${x}px, ${y}px)` }}>
            <circle r="4" className={i === active ? 'is-active' : ''} />
          </g>
        );
      })}

      {items.map((item, i) => {
        const cos = Math.cos(angle(i));
        const sin = Math.sin(angle(i));
        const x = (r + 14) * cos;
        const y = (r + 14) * sin;
        const lines = labelLines(item.label);
        // The name with its value under it; above the centre the block grows upwards.
        const top = Math.abs(sin) < 0.2 ? y + 4 - (lines.length * LINE) / 2 : sin < 0 ? y + 2 - lines.length * LINE : y + 8;
        return (
          <text
            key={item.label}
            className={`v2-rad__label ${i === active ? 'is-active' : ''}`}
            textAnchor={Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end'}
            style={{ animationDelay: `${100 + i * 40}ms` }}
          >
            {lines.map((line, j) => (
              <tspan key={j} x={x} y={top + j * LINE}>
                {line}
              </tspan>
            ))}
            <tspan className="v2-rad__value" x={x} y={top + lines.length * LINE}>
              {item.value}%
            </tspan>
          </text>
        );
      })}

      {/* Hover areas: everything within half a step of an axis belongs to it */}
      {items.map((item, i) => (
        <polygon
          key={item.label}
          points={`0,0 ${at(i - 0.5, 1.35).join(',')} ${at(i, 1.45).join(',')} ${at(i + 0.5, 1.35).join(',')}`}
          fill="transparent"
          onMouseEnter={() => onActive(i)}
          onClick={() => onActive(i)}
        />
      ))}
    </svg>
  );
}
