import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LuChevronDown, LuLogOut } from 'react-icons/lu';
import { useAuth } from '../../hooks/useAuth';
import { useBranding } from '../../hooks/useBranding';
import { cx } from './cx.js';
import { displayName, initials } from './format.js';
import '../theme/index.css';
import './ui.css';

// The Examlytic "Sealed E" mark, same artwork as public/logo.svg and admin-v2/components/Logo.jsx.
const MARK_PATH =
  'M30.11 0C36.37 0 39.51 0 41.9 1.22C44 2.29 45.72 4 46.79 6.11C47.66 7.81 47.91 9.89 47.98 13.2H20.5C18.84 13.2 17.5 14.54 17.5 16.2C17.5 17.86 18.84 19.2 20.5 19.2H48L48 28.8H20.5C18.84 28.8 17.5 30.14 17.5 31.8C17.5 33.46 18.84 34.8 20.5 34.8H47.97C47.9 38.12 47.65 40.2 46.78 41.9C45.71 44 44 45.72 41.89 46.79C39.5 48 36.37 48 30.1 48L17.89 48C11.63 48 8.49 48 6.1 46.78C4 45.71 2.28 44 1.21 41.89C0 39.5 0 36.37 0 30.1L0 17.89C0 11.63 0 8.49 1.22 6.1C2.29 4 4 2.28 6.11 1.21C8.5 0 11.63 0 17.9 0Z';

export function ExamlyticMark({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" style={{ flex: 'none' }}>
      <path d={MARK_PATH} fill="var(--color-primary)" />
    </svg>
  );
}

/**
 * The institution's logo and name from Settings (get_workspace_branding_v1),
 * with "Powered by Examlytic" under it. Without settings: the Examlytic mark and name.
 */
export function BrandBlock() {
  const { institution, logo_url: logo } = useBranding();
  return (
    <div className="st-brand">
      {logo ? (
        <img className="st-brand__logo" src={logo} alt="" />
      ) : (
        <ExamlyticMark />
      )}
      <span className="st-brand__text">
        <span className="st-brand__name">{institution || 'Examlytic'}</span>
        {institution && <span className="st-brand__by">Powered by Examlytic</span>}
      </span>
    </div>
  );
}

/** Avatar button with a menu (name, email, Sign out). Keyboard: Enter/Space opens, Escape closes. */
export function AccountMenu() {
  const { user, profile, signOut } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const menuId = useId();
  const name = displayName(profile, user);
  const avatar = profile?.user_avatar || user?.user_metadata?.avatar_url || null;

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleSignOut = async () => {
    setOpen(false);
    await signOut();
    navigate('/login', { replace: true });
  };

  if (!user) return null;
  return (
    <div className="st-account" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="st-account__btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="st-avatar" aria-hidden="true">
          {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" /> : initials(name)}
        </span>
        <span className="st-account__name">{name}</span>
        <LuChevronDown aria-hidden="true" />
        <span className="st-sr-only">Account menu</span>
      </button>
      {open && (
        <div className="st-account__menu" id={menuId} role="menu">
          <div className="st-account__who">
            <strong className="st-body-2">{name}</strong>
            {user.email && <span className="st-account__email">{user.email}</span>}
          </div>
          <button type="button" role="menuitem" className="st-menu-item" onClick={handleSignOut} autoFocus>
            <LuLogOut aria-hidden="true" />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function StudentHeader({ nav, showAccount = true }) {
  return (
    <header className="st-header">
      <div className="st-header__inner">
        <BrandBlock />
        {nav}
        {showAccount && <AccountMenu />}
      </div>
    </header>
  );
}

export function StudentFooter() {
  return (
    <footer className="st-footer">
      <div className="st-footer__inner">
        <span>© {new Date().getFullYear()} Examlytic</span>
        <span>Exams are proctored. Your teacher can review this session.</span>
      </div>
    </footer>
  );
}

/**
 * Page frame for the student pages: header, a centred content column and the
 * footer, inside the .student theme scope.
 */
export default function StudentShell({ nav, showAccount = true, footer = true, className, contentClassName, children }) {
  return (
    <div className={cx('student', 'st-shell', className)}>
      <StudentHeader nav={nav} showAccount={showAccount} />
      <main className={cx('st-page', contentClassName)}>{children}</main>
      {footer && <StudentFooter />}
    </div>
  );
}
