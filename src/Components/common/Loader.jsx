import { useEffect, useId, useState } from 'react';
import './Loader.css';

// The Examlytic mark. The loader clips four sliding pieces to it, so the logo
// assembles itself (approved design "J", ui-mockups/loader.html, 11 Dec 2026).
const MARK =
  'M30.11 0C36.37 0 39.51 0 41.9 1.22C44 2.29 45.72 4 46.79 6.11C47.66 7.81 47.91 9.89 47.98 13.2H20.5C18.84 13.2 17.5 14.54 17.5 16.2C17.5 17.86 18.84 19.2 20.5 19.2H48L48 28.8H20.5C18.84 28.8 17.5 30.14 17.5 31.8C17.5 33.46 18.84 34.8 20.5 34.8H47.97C47.9 38.12 47.65 40.2 46.78 41.9C45.71 44 44 45.72 41.89 46.79C39.5 48 36.37 48 30.1 48L17.89 48C11.63 48 8.49 48 6.1 46.78C4 45.71 2.28 44 1.21 41.89C0 39.5 0 36.37 0 30.1L0 17.89C0 11.63 0 8.49 1.22 6.1C2.29 4 4 2.28 6.11 1.21C8.5 0 11.63 0 17.9 0Z';
const WORD = 'Examlytic';
const SLOW_AFTER_MS = 12000;

/**
 * Full-page (or inline) loader.
 * @param {string} message   short line, e.g. "Loading your exam"
 * @param {string} [detail]  a second, quieter line
 * @param {number} [progress] 0-100: shows a progress bar (e.g. the recording upload)
 * @param {boolean} [fullPage]
 */
export default function Loader({ message = 'Loading', detail = '', progress = null, fullPage = false }) {
  const clipId = `exl-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!fullPage) return undefined;
    const t = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(t);
  }, [fullPage]);

  const hasProgress = typeof progress === 'number' && Number.isFinite(progress);
  const pct = hasProgress ? Math.max(0, Math.min(100, Math.round(progress))) : 0;

  return (
    <div className={`exl-loader${fullPage ? ' is-full' : ''}`} role="status" aria-live="polite">
      {fullPage && <div className="exl-loader__glow" aria-hidden="true" />}

      <div className="exl-loader__art" aria-hidden="true">
        <svg viewBox="0 0 48 48" className="exl-loader__mark">
          <defs>
            <clipPath id={clipId}><path d={MARK} /></clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            <rect className="exl-loader__p p1" x="0" y="0" width="48" height="13.2" />
            <rect className="exl-loader__p p2" x="0" y="19.2" width="48" height="9.6" />
            <rect className="exl-loader__p p3" x="0" y="34.8" width="48" height="13.2" />
            <rect className="exl-loader__p p4" x="0" y="13" width="21" height="22" />
          </g>
        </svg>
        {fullPage && (
          <div className="exl-loader__word">
            {WORD.split('').map((ch, i) => (
              <span key={i} style={{ '--i': i }}>{ch}</span>
            ))}
          </div>
        )}
      </div>

      {(message || detail) && (
        <div className="exl-loader__text">
          {message && <p className="exl-loader__msg">{message}</p>}
          {detail && <p className="exl-loader__detail">{detail}</p>}
        </div>
      )}

      {hasProgress && (
        <div className="exl-loader__progress" aria-label={`${pct}%`}>
          <i style={{ transform: `scaleX(${pct / 100})` }} />
        </div>
      )}

      {slow && (
        <p className="exl-loader__slow">Taking longer than usual. Check your internet connection; we&rsquo;ll keep trying.</p>
      )}
    </div>
  );
}
