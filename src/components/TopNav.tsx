import React, { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ActivityOverlayMenu } from './ActivityOverlayMenu';
import { AuthModal } from './AuthModal';
import { useAppStore } from '../store/useAppStore';
import { logoutUser } from '../api/auth';

interface Props {
  onOpenAbout?: () => void;
  onStravaPathsFetched?: (paths: any) => void;
  stravaPaths?: any;
  showStravaPaths?: boolean;
  setShowStravaPaths?: (show: boolean) => void;
  hideFogToggle?: boolean;
}

export const TopNav: React.FC<Props> = ({
  onStravaPathsFetched,
  showStravaPaths = false,
  setShowStravaPaths,
  hideFogToggle = false,
}) => {
  const { t } = useTranslation();
  const user = useAppStore((state) => state.user);
  const setUser = useAppStore((state) => state.setUser);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSignOut = async () => {
    await logoutUser();
    setUser(null);
    setIsUserMenuOpen(false);
  };

  return (
    <>
      <nav className="h-14 md:h-16 bg-[#f4f1ea] border-b border-[#e5e0d4] flex items-center justify-between px-3 md:px-6 z-[9999] shrink-0 shadow-sm relative">
        <div className="flex items-center gap-4 md:gap-7 min-w-0">
          <Link to="/" className="flex items-center gap-2 hover:opacity-85 transition-opacity shrink-0">
            <img src="/logo.svg" alt="Rotas Logo" className="h-7 md:h-8 w-auto drop-shadow-sm" />
            <span className="hidden md:block text-2xl font-extrabold text-gray-800 tracking-tight">
              Rotas
            </span>
          </Link>

          {/* 4-item unified primary navigation */}
          <div className="flex items-center gap-3 md:gap-5 text-xs md:text-sm font-medium text-gray-600 overflow-x-auto no-scrollbar">
            <Link
              to="/"
              activeOptions={{ exact: true }}
              activeProps={{ className: 'text-[#4a6b46] font-semibold' }}
              className="hover:text-[#4a6b46] transition-colors whitespace-nowrap"
            >
              {t('nav.planner')}
            </Link>
            <Link
              to="/live"
              activeProps={{ className: 'text-[#4a6b46] font-semibold' }}
              className="hover:text-[#4a6b46] transition-colors whitespace-nowrap"
            >
              {t('nav.live')}
            </Link>
            <Link
              to="/analytics"
              activeProps={{ className: 'text-[#4a6b46] font-semibold' }}
              className="hover:text-[#4a6b46] transition-colors whitespace-nowrap"
            >
              {t('nav.analytics')}
            </Link>
            <Link
              to="/settings"
              activeProps={{ className: 'text-[#4a6b46] font-semibold' }}
              className="hover:text-[#4a6b46] transition-colors whitespace-nowrap"
            >
              {t('nav.settings')}
            </Link>
          </div>
        </div>

        <div className="flex items-center gap-2 md:gap-3 shrink-0">
          <ActivityOverlayMenu
            onPathsFetched={onStravaPathsFetched}
            showPaths={showStravaPaths}
            setShowPaths={setShowStravaPaths}
            onOpenAuth={() => setIsAuthOpen(true)}
            hideFogToggle={hideFogToggle}
          />

          {!user ? (
            <button
              type="button"
              id="nav-signin-btn"
              onClick={() => setIsAuthOpen(true)}
              className="text-xs font-semibold text-gray-700 hover:text-[#4a6b46] bg-white/80 hover:bg-white border border-gray-200 px-3 py-1.5 rounded-full transition-colors cursor-pointer"
            >
              {t('auth.signInShort')}
            </button>
          ) : (
            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                id="nav-user-menu-btn"
                onClick={() => setIsUserMenuOpen((prev) => !prev)}
                title={user.name || user.email}
                aria-label={user.name || user.email}
                aria-expanded={isUserMenuOpen}
                className="w-8 h-8 rounded-full bg-[#4a6b46] hover:bg-[#3d593a] text-white text-xs font-extrabold flex items-center justify-center uppercase shrink-0 cursor-pointer transition-colors ring-2 ring-transparent focus-visible:ring-[#4a6b46]/40 outline-none"
              >
                {(user.name || user.email).slice(0, 2)}
              </button>

              {isUserMenuOpen && (
                <div className="absolute top-full mt-2 right-0 w-56 bg-white rounded-2xl shadow-xl border border-gray-200 p-3 z-[9999] flex flex-col gap-1.5">
                  <div className="flex flex-col pb-2 border-b border-gray-100">
                    {user.name && (
                      <span className="text-sm font-bold text-gray-900 truncate">{user.name}</span>
                    )}
                    <span className="text-xs text-gray-500 truncate" title={user.email}>
                      {user.email}
                    </span>
                  </div>
                  <Link
                    to="/settings"
                    onClick={() => setIsUserMenuOpen(false)}
                    className="text-xs font-semibold text-gray-700 hover:text-[#4a6b46] hover:bg-gray-50 px-2.5 py-2 rounded-lg transition-colors"
                  >
                    {t('nav.settings')}
                  </Link>
                  <Link
                    to="/about"
                    onClick={() => setIsUserMenuOpen(false)}
                    className="text-xs font-semibold text-gray-700 hover:text-[#4a6b46] hover:bg-gray-50 px-2.5 py-2 rounded-lg transition-colors"
                  >
                    {t('nav.about')}
                  </Link>
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="text-left text-xs font-semibold text-red-600 hover:bg-red-50 px-2.5 py-2 rounded-lg transition-colors cursor-pointer"
                  >
                    {t('auth.signOut')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </nav>
      <AuthModal isOpen={isAuthOpen} onClose={() => setIsAuthOpen(false)} />
    </>
  );
};
