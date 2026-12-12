import { LuCheck } from 'react-icons/lu';
import './checkin.css';

const ALL_STEPS = [
  { key: 'code', label: 'Exam code' },
  { key: 'device', label: 'Device check' },
  { key: 'rules', label: 'Rules & consent' },
  { key: 'identity', label: 'Identity check' },
  { key: 'start', label: 'Start' },
];

/**
 * The check-in progress shown in the header of the student pages:
 * done steps get a tick, the current one pulses. `identity` false hides the
 * identity step (exams without the identity check).
 */
export default function CheckInSteps({ current, identity = true }) {
  const steps = ALL_STEPS.filter((s) => identity || s.key !== 'identity');
  const at = Math.max(0, steps.findIndex((s) => s.key === current));
  return (
    <nav className="st-steps" aria-label="Check-in progress">
      <ol>
        {steps.map((step, i) => {
          const state = i < at ? 'done' : i === at ? 'now' : 'todo';
          return (
            <li key={step.key}>
              {i > 0 && <span className={`st-steps__line${i <= at ? ' is-done' : ''}`} aria-hidden="true" />}
              <span className={`st-steps__step is-${state}`} aria-current={state === 'now' ? 'step' : undefined}>
                <span className="st-steps__dot">
                  {state === 'done' ? <LuCheck aria-hidden="true" /> : i + 1}
                </span>
                <span className="st-steps__label">
                  {step.label}
                  {state === 'done' && <span className="st-sr-only"> (done)</span>}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
