import React from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

export const MobileBottomNav: React.FC = () => {
  const { t } = useTranslation();

  return (
    <nav
      aria-label="Primary mobile navigation"
      className="md:hidden fixed bottom-0 inset-x-0 z-[1004] bg-canvas/95 backdrop-blur-md border-t border-border-subtle shadow-[0_-4px_20px_rgba(28,27,24,0.06)] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-4 h-16 px-1">
        <Link
          to="/"
          activeOptions={{ exact: true }}
          activeProps={{ className: 'text-brand' }}
          inactiveProps={{ className: 'text-ink-secondary' }}
          className="flex flex-col items-center justify-center gap-1 min-h-[48px] rounded-xl transition-colors"
        >
          {({ isActive }) => (
            <>
              <span
                className={`flex items-center justify-center w-10 h-7 rounded-full transition-colors ${
                  isActive ? 'bg-brand-soft' : ''
                }`}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={isActive ? '2.4' : '2'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" />
                  <line x1="8" y1="2" x2="8" y2="18" />
                  <line x1="16" y1="6" x2="16" y2="22" />
                </svg>
              </span>
              <span
                className={`text-[11px] leading-none ${isActive ? 'font-extrabold' : 'font-semibold'}`}
              >
                {t('nav.planner')}
              </span>
            </>
          )}
        </Link>

        <Link
          to="/live"
          activeProps={{ className: 'text-brand' }}
          inactiveProps={{ className: 'text-ink-secondary' }}
          className="flex flex-col items-center justify-center gap-1 min-h-[48px] rounded-xl transition-colors"
        >
          {({ isActive }) => (
            <>
              <span
                className={`flex items-center justify-center w-10 h-7 rounded-full transition-colors ${
                  isActive ? 'bg-brand-soft' : ''
                }`}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={isActive ? '2.4' : '2'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polygon points="3 11 22 2 13 21 11 13 3 11" />
                </svg>
              </span>
              <span
                className={`text-[11px] leading-none ${isActive ? 'font-extrabold' : 'font-semibold'}`}
              >
                {t('nav.live')}
              </span>
            </>
          )}
        </Link>

        <Link
          to="/analytics"
          activeProps={{ className: 'text-brand' }}
          inactiveProps={{ className: 'text-ink-secondary' }}
          className="flex flex-col items-center justify-center gap-1 min-h-[48px] rounded-xl transition-colors"
        >
          {({ isActive }) => (
            <>
              <span
                className={`flex items-center justify-center w-10 h-7 rounded-full transition-colors ${
                  isActive ? 'bg-brand-soft' : ''
                }`}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={isActive ? '2.4' : '2'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="18" y1="20" x2="18" y2="10" />
                  <line x1="12" y1="20" x2="12" y2="4" />
                  <line x1="6" y1="20" x2="6" y2="14" />
                </svg>
              </span>
              <span
                className={`text-[11px] leading-none ${isActive ? 'font-extrabold' : 'font-semibold'}`}
              >
                {t('nav.analytics')}
              </span>
            </>
          )}
        </Link>

        <Link
          to="/settings"
          activeProps={{ className: 'text-brand' }}
          inactiveProps={{ className: 'text-ink-secondary' }}
          className="flex flex-col items-center justify-center gap-1 min-h-[48px] rounded-xl transition-colors"
        >
          {({ isActive }) => (
            <>
              <span
                className={`flex items-center justify-center w-10 h-7 rounded-full transition-colors ${
                  isActive ? 'bg-brand-soft' : ''
                }`}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={isActive ? '2.4' : '2'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </span>
              <span
                className={`text-[11px] leading-none ${isActive ? 'font-extrabold' : 'font-semibold'}`}
              >
                {t('nav.settings')}
              </span>
            </>
          )}
        </Link>
      </div>
    </nav>
  );
};
