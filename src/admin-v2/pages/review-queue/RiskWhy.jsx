import { useId } from 'react';
import { useData } from '../../data/useData';
import { getExamSimilarity } from '../../data/risk';
import { NOT_COUNTED, RISK_LEVELS, STRENGTH, scoreRisk } from '../../data/mappers/risk.js';

/**
 * "Why High / Medium / Low" (anti-cheating plan, Phase 9 step 1): the case's risk
 * level explained, kind by kind, strongest first. Scored again here with the
 * exam's Similar answers, which the list loads only for exams with undecided
 * cases (cached, so a pending case costs nothing extra).
 */
export default function RiskWhy({ item }) {
  const titleId = useId();
  const sim = useData(getExamSimilarity, item.attempt.exam_id).data;
  const similarity = sim instanceof Map ? sim.get(item.id) || null : item.similarity;
  const risk = scoreRisk({ events: item.attempt.events, signals: item.signals, similarity });
  const level = RISK_LEVELS[risk.level];

  return (
    <section className="v2-risk" aria-labelledby={titleId}>
      <header className="v2-risk__head">
        <h3 id={titleId} className="v2-side-title">
          Why {level.label.toLowerCase()} risk
        </h3>
        <span className={`v2-pill v2-pill--${level.tone}`}>{level.label}</span>
      </header>
      <p className="v2-risk__headline">{risk.headline}</p>

      {risk.kinds.length > 0 && (
        <ul className="v2-risk__kinds">
          {risk.kinds.map((k) => (
            <li key={k.key} className="v2-risk__kind">
              <span className="v2-risk__kind-name">{k.label}</span>
              <ul className="v2-risk__reasons">
                {k.reasons.map((r) => (
                  <li key={r.short}>
                    <span className={`v2-risk__tag is-${r.strength}`}>{STRENGTH[r.strength].label}</span>
                    <span>
                      <strong>{r.short}</strong>
                      {r.detail && <span className="v2-risk__detail"> {r.detail}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      <p className="v2-risk__foot">
        {!item.signals && 'Telemetry (typing, tampering, shared browser) isn’t counted yet: the database needs migration 20261214000100. '}
        The level only orders the queue; you decide. {NOT_COUNTED}
      </p>
    </section>
  );
}
