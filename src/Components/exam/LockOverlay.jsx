import { useRef } from 'react';
import { LuCamera, LuClock, LuCopy, LuLock, LuMaximize, LuMonitor } from 'react-icons/lu';
import { useFocusTrap } from '../../student/ui/useFocusTrap.js';
import { pauseStep } from '../../student/pages/examScreen.js';
import './LockOverlay.css';

const ICONS = { camera: LuCamera, share: LuMonitor, fullscreen: LuMaximize, tab: LuCopy };

/**
 * Covers the exam (questions included) while something must be fixed:
 * camera off, fullscreen left, a device check set to "Block", DevTools open,
 * the whole screen not shared. The timer keeps running and the webcam checks continue
 * underneath, so fixing it quickly is in the student's interest.
 *
 * Shows ONE reason at a time (Phase 3 mockup): the first item, step dots, and
 * what comes next. The exam page orders the items (screen before fullscreen,
 * because a screen picker always exits fullscreen).
 *
 * items: [{ key, label, fix, action?: { label, onClick } }]
 * timeLeft: seconds left (shown on the card: the timer behind it is hidden).
 * Rendered inside the exam page's .student root (uses the student tokens).
 */
function clockText(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

export default function LockOverlay({ items, onRecheck, timeLeft = null }) {
  const step = pauseStep(items || []);
  // Keyboard focus moves onto the card and stays there, so typing doesn't go
  // on into the answer box behind it, and Tab can't reach the hidden question.
  const cardRef = useRef(null);
  useFocusTrap(cardRef, step ? step.current.key : false); // re-runs when the reason changes (the card re-mounts)
  if (!step) return null;
  const { current, next, count } = step;
  const Icon = ICONS[current.key] || LuLock;
  return (
    <div className="lock-overlay" role="alertdialog" aria-modal="true" aria-labelledby="lock-overlay-title" aria-describedby="lock-overlay-fix">
      <div className="lock-overlay__card" key={current.key} ref={cardRef} tabIndex={-1}>
        <span className="lock-overlay__icon" aria-hidden="true">
          <Icon />
        </span>
        <h2 id="lock-overlay-title" className="lock-overlay__title">{current.label}</h2>
        {timeLeft !== null && timeLeft > 0 && (
          <span className={`lock-overlay__clock${timeLeft <= 300 ? ' is-low' : ''}`} role="timer" aria-label={`Time left ${clockText(timeLeft)}`}>
            <LuClock aria-hidden="true" />{clockText(timeLeft)} left
          </span>
        )}
        <p id="lock-overlay-fix" className="lock-overlay__lead">
          {current.fix} The questions are hidden until it&rsquo;s fixed. Your timer keeps running.
        </p>
        {current.action ? (
          <button type="button" className="st-btn st-btn--primary st-btn--lg" onClick={current.action.onClick} data-autofocus>
            {current.action.label}
          </button>
        ) : (
          onRecheck && (
            <button type="button" className="st-btn st-btn--primary st-btn--lg" onClick={onRecheck} data-autofocus>
              I fixed it, check again
            </button>
          )
        )}
        {count > 1 && (
          <>
            <div className="lock-overlay__steps" aria-hidden="true">
              {Array.from({ length: count }, (_, i) => <i key={i} className={i === 0 ? 'is-on' : undefined} />)}
            </div>
            <span className="lock-overlay__more">
              {count - 1} more {count - 1 === 1 ? 'thing' : 'things'} after this: {next.label.charAt(0).toLowerCase() + next.label.slice(1)}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
