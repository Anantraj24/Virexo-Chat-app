import { Outlet, Link } from 'react-router-dom';
import { APP_NAME } from '@virexo/shared';
import { usePreferencesStore } from '../store/usePreferencesStore';
import { Sun, Moon, Laptop, MessagesSquare } from 'lucide-react';
import { Dropdown } from '../components/ui/Dropdown';
import '../components/auth-frame.css';

export function PublicLayout() {
  const { theme, setTheme } = usePreferencesStore();

  const themeItems = [
    { label: 'Light Theme', icon: <Sun className="w-3.5 h-3.5" />, onClick: () => setTheme('light') },
    { label: 'Dark Theme', icon: <Moon className="w-3.5 h-3.5" />, onClick: () => setTheme('dark') },
    { label: 'System Default', icon: <Laptop className="w-3.5 h-3.5" />, onClick: () => setTheme('system') },
  ];

  return (
    <div className="va-glass-shell flex flex-col">
      {/* Public Header */}
      <header className="va-guest-header sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center space-x-3 group">
            <div className="va-guest-icon">
              <MessagesSquare size={19} aria-hidden="true" />
            </div>
            <span className="va-guest-wordmark text-lg font-bold tracking-tight">{APP_NAME}</span>
          </Link>

          <div className="flex items-center space-x-3">
            <Dropdown
              trigger={
                <button type="button" aria-label="Appearance" className="va-guest-theme">
                  {theme === 'light' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>
              }
              items={themeItems}
            />

            <Link
              to="/login"
              className="va-guest-link text-xs font-semibold px-3 py-2"
            >
              Sign In
            </Link>
            <Link
              to="/register"
              className="va-guest-cta text-xs font-semibold px-3.5 py-1.5"
            >
              Get Started
            </Link>
          </div>
        </div>
      </header>

      {/* Public Page Content */}
      <main className="flex-1 flex flex-col">
        <Outlet />
      </main>

      {/* Public Footer */}
      <footer className="va-guest-footer text-xs py-6 text-center">
        © 2026 {APP_NAME} Real-Time Messaging Platform • All rights reserved.
      </footer>
    </div>
  );
}
