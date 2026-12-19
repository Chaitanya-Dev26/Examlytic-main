import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LuArrowUpRight } from 'react-icons/lu';
import { getSubjectScores } from '../../data/exams';
import { useData } from '../../data/useData';
import { Card, ErrorState, IconButton, Skeleton } from '../../components/ui';
import RadarChart from '../../components/charts/RadarChart';
import { useElementWidth } from '../../components/useElementWidth';
import { useInView } from '../../components/useInView';
import { ADMIN_V2_BASE } from '../../layout/navItems';

export default function SubjectScores() {
  const navigate = useNavigate();
  const { data, error, refetch } = useData(getSubjectScores);
  const [ref, width] = useElementWidth();
  const [playRef, seen] = useInView();
  const [active, setActive] = useState(null);
  const items = (data || []).map((s) => ({ label: s.label, value: s.score }));

  let body;
  if (error) body = <ErrorState error={error} onRetry={refetch} />;
  else if (!data || !width) body = <Skeleton height={260} />;
  else if (!items.length) body = <p className="v2-manage__empty">No graded attempts yet.</p>;
  else if (items.length < 3) {
    // A radar needs at least 3 subjects; show a plain list until then.
    body = (
      <ul className="v2-interest__legend">
        {items.map((s) => (
          <li key={s.label} title={`${s.label}: ${s.value}%`}>
            <span className="v2-interest__legend-label">{s.label}</span>
            <span className="v2-interest__legend-value">{s.value}%</span>
          </li>
        ))}
      </ul>
    );
  } else {
    body = (
      <RadarChart
        items={items}
        width={width}
        active={active}
        onActive={setActive}
        ariaLabel={`Average score per subject: ${items.map((s) => `${s.label} ${s.value}%`).join(', ')}`}
      />
    );
  }

  return (
    <Card className="v2-scores">
      <div className="v2-card-head">
        <h2 className="v2-side-title">Subject Wise Average Score</h2>
        <IconButton label="Open Results & Analytics" onClick={() => navigate(`${ADMIN_V2_BASE}/results`)}>
          <LuArrowUpRight />
        </IconButton>
      </div>
      <div ref={playRef} className={`v2-play ${seen ? 'is-in' : ''}`}>
        <div ref={ref} className="v2-scores__chart">
          {body}
        </div>
      </div>
    </Card>
  );
}
