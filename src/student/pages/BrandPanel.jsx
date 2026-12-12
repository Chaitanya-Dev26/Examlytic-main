import { useBranding } from '../../hooks/useBranding';
import './brand-panel.css';

// The Examlytic "Sealed E" mark (same artwork as public/logo.svg), drawn in white on the teal panel.
const MARK_PATH =
  'M30.11 0C36.37 0 39.51 0 41.9 1.22C44 2.29 45.72 4 46.79 6.11C47.66 7.81 47.91 9.89 47.98 13.2H20.5C18.84 13.2 17.5 14.54 17.5 16.2C17.5 17.86 18.84 19.2 20.5 19.2H48L48 28.8H20.5C18.84 28.8 17.5 30.14 17.5 31.8C17.5 33.46 18.84 34.8 20.5 34.8H47.97C47.9 38.12 47.65 40.2 46.78 41.9C45.71 44 44 45.72 41.89 46.79C39.5 48 36.37 48 30.1 48L17.89 48C11.63 48 8.49 48 6.1 46.78C4 45.71 2.28 44 1.21 41.89C0 39.5 0 36.37 0 30.1L0 17.89C0 11.63 0 8.49 1.22 6.1C2.29 4 4 2.28 6.11 1.21C8.5 0 11.63 0 17.9 0Z';

/** Slowly orbiting rings in the panel's corner (decoration only). */
export function PanelRings({ className = '' }) {
  return (
    <svg className={`st-panel__rings ${className}`} aria-hidden="true" width="560" height="560" viewBox="0 0 560 560">
      <circle cx="280" cy="280" r="270" fill="none" stroke="rgb(255 255 255 / 0.10)" />
      <circle cx="280" cy="280" r="200" fill="none" stroke="rgb(255 255 255 / 0.12)" />
      <circle className="breathe" cx="280" cy="280" r="130" fill="none" stroke="rgb(255 255 255 / 0.16)" />
      <g className="orbit-a"><circle cx="280" cy="10" r="5" fill="rgb(255 255 255 / 0.6)" /></g>
      <g className="orbit-b"><circle cx="480" cy="280" r="4" fill="rgb(255 255 255 / 0.4)" /></g>
    </svg>
  );
}

/** Institution logo and name from Settings (or the Examlytic mark), in white. */
export function PanelBrand({ className = '' }) {
  const { institution, logo_url: logo } = useBranding();
  return (
    <div className={`st-panel__brand ${className}`}>
      {logo ? (
        <img src={logo} alt="" />
      ) : (
        <svg width="36" height="36" viewBox="0 0 48 48" aria-hidden="true">
          <path d={MARK_PATH} fill="var(--color-white)" />
        </svg>
      )}
      <span>
        <span className="st-panel__brand-name">{institution || 'Examlytic'}</span>
        {institution && <span className="st-panel__brand-by">Exams powered by Examlytic</span>}
      </span>
    </div>
  );
}
