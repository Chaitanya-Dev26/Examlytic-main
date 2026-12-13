import { useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { LuChevronDown, LuLogOut, LuSearch, LuX } from 'react-icons/lu';
import { useAuth } from '../../hooks/useAuth';
import { useBranding } from '../../hooks/useBranding';
import Logo from '../components/Logo';
import { IconButton } from '../components/ui';
import { NAV_SECTIONS } from './navItems';
import { isMac, useCommandPalette } from '../components/command/commandContext';
import { usePendingReviewCount } from '../data/reviews';

/** Pending count next to "Review Queue". Hidden at zero. */
function ReviewCountBadge() {
  const count = usePendingReviewCount();
  if (!count) return null;
  return (
    <span className="v2-nav-item__badge" aria-label={`${count} pending`}>
      {count}
    </span>
  );
}

function initials(name = '') {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

/**
 * The college's logo and name from Settings, with "Powered by Examlytic".
 * Nothing set: the Examlytic logo, as before.
 */
function SidebarBrand() {
  const { institution, logo_url: logoUrl } = useBranding();
  if (!institution && !logoUrl) return <Logo />;
  const name = institution || 'Examlytic';
  return (
    <span className="v2-brand">
      {logoUrl ? (
        <img className="v2-brand__logo" src={logoUrl} alt="" />
      ) : (
        <span className="v2-brand__logo v2-brand__logo--initial" aria-hidden="true">
          {name.charAt(0).toUpperCase()}
        </span>
      )}
      <span className="v2-brand__text">
        <span className="v2-brand__name" title={name}>
          {name}
        </span>
        <span className="v2-brand__by">Powered by Examlytic</span>
      </span>
    </span>
  );
}

/**
 * Profile box at the bottom (design D, ui-mockups/admin-insights-sidebar.html):
 * clicking it flips it over to show Log Out and a close button. Escape, the
 * close button or a click elsewhere flips it back.
 */
function ProfileFlip({ name, email, avatar, onLogout }) {
  const [flipped, setFlipped] = useState(false);
  const rootRef = useRef(null);
  const frontRef = useRef(null);
  const logoutRef = useRef(null);

  useEffect(() => {
    if (!flipped) return undefined;
    logoutRef.current?.focus();
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setFlipped(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setFlipped(false);
        frontRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [flipped]);

  const flipBack = () => {
    setFlipped(false);
    frontRef.current?.focus();
  };

  return (
    <div ref={rootRef} className={`v2-user-flip ${flipped ? 'is-flipped' : ''}`}>
      <button
        ref={frontRef}
        type="button"
        className="v2-user-card v2-user-flip__front"
        aria-expanded={flipped}
        aria-label={`${name}: account options`}
        inert={flipped}
        onClick={() => setFlipped(true)}
      >
        {avatar ? (
          <img className="v2-user-card__avatar" src={avatar} alt="" referrerPolicy="no-referrer" />
        ) : (
          <span className="v2-user-card__avatar v2-user-card__avatar--initials">{initials(name)}</span>
        )}
        <span className="v2-user-card__text">
          <span className="v2-user-card__name">{name}</span>
          <span className="v2-user-card__email">{email}</span>
        </span>
        <LuChevronDown className="v2-user-card__chevron" aria-hidden="true" />
      </button>
      <div className="v2-user-flip__back" inert={!flipped}>
        <button ref={logoutRef} type="button" className="v2-user-flip__logout" onClick={onLogout}>
          <LuLogOut aria-hidden="true" /> Log Out
        </button>
        <button type="button" className="v2-user-flip__close" aria-label="Close" onClick={flipBack}>
          <LuX aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export default function Sidebar({ open, onClose }) {
  const { user, profile, signOut } = useAuth();
  const { openPalette } = useCommandPalette();
  const navigate = useNavigate();

  const name = profile?.user_name || user?.user_metadata?.full_name || 'Admin';
  const email = profile?.email || user?.email || '';
  const avatar = profile?.user_avatar || user?.user_metadata?.avatar_url || null;

  const handleLogout = async () => {
    try {
      await signOut?.();
    } finally {
      navigate('/login', { replace: true });
    }
  };

  return (
    <aside className={`v2-sidebar ${open ? 'is-open' : ''}`} aria-label="Admin navigation">
      <div className="v2-sidebar__top">
        <SidebarBrand />
        <IconButton label="Close menu" variant="ghost" className="v2-sidebar__close" onClick={onClose}>
          <LuX />
        </IconButton>
      </div>

      <button
        type="button"
        className="v2-sidebar__search"
        onClick={() => {
          onClose();
          openPalette();
        }}
      >
        <LuSearch aria-hidden="true" />
        <span>Search…</span>
        <kbd className="v2-kbd">{isMac() ? '⌘K' : 'Ctrl K'}</kbd>
      </button>

      <nav className="v2-sidebar__nav">
        {NAV_SECTIONS.map((section) => (
          <div key={section.title} className="v2-sidebar__section">
            <h2 className="v2-sidebar__heading">{section.title}</h2>
            <ul className="v2-sidebar__list">
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      onClick={onClose}
                      className={({ isActive }) => `v2-nav-item ${isActive ? 'is-active' : ''}`}
                    >
                      <Icon aria-hidden="true" />
                      <span>{item.label}</span>
                      {item.badge === 'reviews' && <ReviewCountBadge />}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <ProfileFlip name={name} email={email} avatar={avatar} onLogout={handleLogout} />
    </aside>
  );
}
