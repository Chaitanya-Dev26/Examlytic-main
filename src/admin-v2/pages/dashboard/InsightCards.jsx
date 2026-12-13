import { useNavigate } from 'react-router-dom';
import { LuArrowUpRight } from 'react-icons/lu';
import { getInsights } from '../../data/dashboard';
import { useData } from '../../data/useData';
import { Card, ErrorState, IconButton, Skeleton } from '../../components/ui';
import { ADMIN_V2_BASE } from '../../layout/navItems';

function InsightCard({ title, onOpen, children }) {
  return (
    <Card className="v2-insight">
      <div className="v2-insight__head">
        <h3 className="v2-insight__title">{title}</h3>
        <IconButton label={`Open ${title}`} size="sm" onClick={onOpen}>
          <LuArrowUpRight />
        </IconButton>
      </div>
      <div className="v2-insight__body">{children}</div>
    </Card>
  );
}

/** One number with its label under it (the same two-line value as the stat cards). */
function Fact({ value, label, tone, title, children }) {
  return (
    <div className="v2-insight__fact" title={title}>
      <span className={`v2-insight__num ${tone === 'danger' ? 'v2-insight__danger' : ''}`}>{value}</span>
      <span className="v2-insight__label">
        {label}
        {children}
      </span>
    </div>
  );
}

/** Skipped questions (from all finished attempts) and attempts confirmed as cheating in the Review Queue. */
export default function InsightCards() {
  const navigate = useNavigate();
  const { data, loading, error, refetch } = useData(getInsights);

  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (loading || !data) {
    return (
      <div className="v2-dash-insights">
        <Skeleton height={160} style={{ borderRadius: 16 }} />
        <Skeleton height={160} style={{ borderRadius: 16 }} />
      </div>
    );
  }

  const { questions, proctoring } = data;

  return (
    <div className="v2-dash-insights">
      <InsightCard title="Questions Performance" onOpen={() => navigate(`${ADMIN_V2_BASE}/results`)}>
        {questions ? (
          <div className="v2-insight__facts">
            <Fact
              value={String(questions.mostSkipped).padStart(2, '0')}
              label="Most skipped questions"
              title="Questions that more than half of the students left unanswered"
            >
              {questions.mostSkippedSubject && <span className="v2-insight__chip">{questions.mostSkippedSubject}</span>}
            </Fact>
            <Fact value={`${questions.skipRate}%`} label="Skip rate" />
          </div>
        ) : (
          <p className="v2-insight__note">No answers yet.</p>
        )}
      </InsightCard>

      <InsightCard title="Advanced AI Proctoring Enabled" onOpen={() => navigate(`${ADMIN_V2_BASE}/reviews`)}>
        <p className="v2-insight__note">Students flagged for cheating</p>
        <Fact
          value={proctoring.cheatingDetected}
          label="Cheating detected"
          tone="danger"
          title="Attempts marked “Cheating confirmed” in the Review Queue"
        />
      </InsightCard>
    </div>
  );
}
