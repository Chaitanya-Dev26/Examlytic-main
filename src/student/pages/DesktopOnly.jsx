import { useEffect, useMemo, useState } from 'react';
import { LuCamera, LuCheck, LuCopy, LuMaximize, LuMonitor } from 'react-icons/lu';
import { useAuth } from '../../hooks/useAuth';
import { useBranding } from '../../hooks/useBranding';
import { MIN_WINDOW_WIDTH, deviceGate, readDevice } from './deviceGate.js';
import '../theme/index.css';
import './desktop-only.css';

/**
 * Desktop only (approved mockup ui-mockups/desktop-only.html, design A,
 * "Teal scene"). Wraps the student check-in pages: on a phone or tablet it
 * shows "This exam needs a computer" instead, and in a desktop window that's
 * too narrow, "Make this window a bit larger" (gone once it's wide enough).
 * Signed-in admins always get the page (to preview exams).
 */
export default function DesktopOnly({ children }) {
  const { role } = useAuth();
  const phoneOrTablet = useMemo(() => readDevice(), []);
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? null : window.innerWidth));

  useEffect(() => {
    if (phoneOrTablet) return undefined;
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [phoneOrTablet]);

  const gate = deviceGate({ phoneOrTablet, width, isAdmin: role === 'admin' });
  if (gate === 'device') return <NeedsComputer />;
  // A narrow window covers the page but keeps it running underneath: on the
  // exam page, replacing it would end the recording and the proctoring.
  if (gate === 'small') return <>{children}<WindowTooSmall width={width} /></>;
  return children;
}

/** The laptop with an exam on it (decoration only). */
function LaptopScene() {
  return (
    <svg className="st-do__laptop" width="190" height="120" viewBox="0 0 190 120" aria-hidden="true">
      <rect className="frame" x="25" y="8" width="140" height="90" rx="10" />
      <rect className="screen" x="38" y="21" width="114" height="64" rx="5" />
      <rect className="ink" x="48" y="31" width="44" height="6" rx="3" />
      <rect className="line" x="48" y="43" width="90" height="4" rx="2" />
      <rect className="line" x="48" y="51" width="70" height="4" rx="2" />
      <rect className="ink" x="48" y="65" width="36" height="12" rx="4" />
      <circle className="ok" cx="139" cy="69" r="9" />
      <path className="tick" d="M135 69l3 3 5-6" />
      <path className="base" d="M8 104h174l-10 10H18z" />
    </svg>
  );
}

function Brand() {
  const { institution, logo_url: logo } = useBranding();
  const name = institution || 'Examlytic';
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <div className="st-do__brand">
      {logo ? <img src={logo} alt="" /> : <span className="st-do__ini" aria-hidden="true">{ini}</span>}
      <span>{name}</span>
    </div>
  );
}

function NeedsComputer() {
  const link = typeof window === 'undefined' ? '' : window.location.href;
  const [copied, setCopied] = useState(null); // true | 'failed' | null

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      setCopied('failed'); // show the link so it can be copied by hand
    }
  };

  return (
    <div className="student st-do">
      <div className="st-do__scene">
        <Brand />
        <div className="st-do__art"><LaptopScene /></div>
      </div>
      <main className="st-do__sheet">
        <h1>This exam needs a computer</h1>
        <p className="st-do__lead">
          Open it on a desktop or laptop, in Chrome or Edge, and sign in with the same college account.
        </p>
        <ul className="st-do__why" aria-label="What exams need">
          <li><LuCamera aria-hidden="true" />Camera on</li>
          <li><LuMonitor aria-hidden="true" />Whole screen shared</li>
          <li><LuMaximize aria-hidden="true" />Fullscreen</li>
        </ul>
        <button type="button" className={`st-do__copy${copied === true ? ' is-done' : ''}`} onClick={copy}>
          {copied === true ? <><LuCheck aria-hidden="true" />Link copied</> : <><LuCopy aria-hidden="true" />Copy link</>}
        </button>
        {copied === 'failed' ? (
          <p className="st-do__hint" role="status">
            Couldn&rsquo;t copy. Press and hold the link to copy it:
            <span className="st-do__link">{link}</span>
          </p>
        ) : (
          <p className="st-do__hint">Paste it in a chat or an email to yourself.</p>
        )}
      </main>
    </div>
  );
}

function WindowTooSmall({ width }) {
  const share = Math.max(0, Math.min(1, (Number(width) || 0) / MIN_WINDOW_WIDTH));
  return (
    <div className="student st-do st-do--small" role="alert">
      <h1>Make this window a bit larger</h1>
      <p>The exam pages need at least {MIN_WINDOW_WIDTH} px. Maximise the browser or zoom out. This page comes back by itself.</p>
      <div className="st-do__meter" aria-hidden="true"><i style={{ transform: `scaleX(${share})` }} /></div>
      <span className="st-do__nums">{Math.round(Number(width) || 0)} px of {MIN_WINDOW_WIDTH} px</span>
    </div>
  );
}
