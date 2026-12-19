import { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { LuMenu, LuMessageCircleMore } from 'react-icons/lu';
import '../theme/index.css';
import '../components/components.css';
import './AdminLayout.css';
import Sidebar from './Sidebar';
import Logo from '../components/Logo';
import { IconButton } from '../components/ui';
import ToastProvider from '../components/toast/ToastProvider';
import NotificationBell from '../components/notifications/NotificationBell';
import NotificationsProvider from '../components/notifications/NotificationsProvider';
import CommandPaletteProvider from '../components/command/CommandPalette';
import { useData } from '../data/useData';
import { getSettings } from '../data/settings';
import { ADMIN_V2_BASE } from './navItems';

// Pages with a bell in their header. On phones it sits in the top bar instead.
const BELL_PAGES = ['', '/exams', '/students', '/live-monitor', '/question-bank', '/reviews', '/settings', '/help'].map(
  (p) => ADMIN_V2_BASE + p,
);

export default function AdminLayout() {
  const [navOpen, setNavOpen] = useState(false);
  const close = () => setNavOpen(false);
  const path = useLocation().pathname.replace(/\/+$/, '');
  // Load the workspace settings once: new exams, Help and exports read them synchronously.
  useData(getSettings);

  return (
    <div className="admin-v2 v2-shell">
      <ToastProvider>
        <NotificationsProvider>
          <CommandPaletteProvider>
            <Sidebar open={navOpen} onClose={close} />
            {navOpen && <div className="v2-scrim" onClick={close} aria-hidden="true" />}

            <div className="v2-main">
              <div className="v2-mobilebar">
                <IconButton label="Open menu" variant="ghost" onClick={() => setNavOpen(true)}>
                  <LuMenu />
                </IconButton>
                <Logo size={28} />
                {BELL_PAGES.includes(path) && (
                  <div className="v2-mobilebar__actions">
                    <NotificationBell />
                    {path === ADMIN_V2_BASE && (
                      <IconButton label="Messages">
                        <LuMessageCircleMore />
                      </IconButton>
                    )}
                  </div>
                )}
              </div>
              <main className="v2-panel">
                <Outlet />
              </main>
            </div>
          </CommandPaletteProvider>
        </NotificationsProvider>
      </ToastProvider>
    </div>
  );
}
