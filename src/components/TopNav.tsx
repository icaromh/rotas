import React, { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ActivityOverlayMenu } from './ActivityOverlayMenu';
import { AuthModal } from './AuthModal';
import { MobileBottomNav } from './MobileBottomNav';
import { useAppStore } from '../store/useAppStore';
import { logoutUser } from '../api/auth';

interface Props {
  onOpenAbout?: () => void;
  onStravaPathsFetched?: (paths: any) => void;
  stravaPaths?: any;
  showStravaPaths?: boolean;
  setShowStravaPaths?: (show: boolean) => void;
  hideFogToggle?: boolean;
  /** Hide the Layers button UI (still mounts ActivityOverlayMenu headlessly to sync activities) */
  hideLayersButton?: boolean;
  /** On map-first mobile screens (Planner, Analytics), replaces the solid top bar with floating top-right controls */
  floatingMobile?: boolean;
}

export const TopNav: React.FC<Props> = ({
  onStravaPathsFetched,
  showStravaPaths = false,
  setShowStravaPaths,
  hideFogToggle = false,
  hideLayersButton = false,
  floatingMobile = false,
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
      {/* Desktop TopNav (and slim mobile header on non-floating pages like Analytics & Settings) */}
      <nav
        className={`${
          floatingMobile ? 'hidden md:flex' : 'flex'
        } min-h-14 md:h-16 pt-[env(safe-area-inset-top)] md:pt-0 bg-[#f4f1ea] border-b border-[#e5e0d4] items-center justify-between px-3 md:px-6 z-[9999] shrink-0 shadow-sm relative`}
      >
        <div className="flex items-center gap-4 md:gap-7 min-w-0">
          <Link
            to="/"
            className="flex items-center gap-2 hover:opacity-85 transition-opacity shrink-0"
          >
            <img src="/logo.svg" alt="Rotas Logo" className="h-7 md:h-8 w-auto drop-shadow-sm" />
            <span className="text-lg md:text-2xl font-extrabold text-gray-800 tracking-tight">
              Rotas
            </span>
          </Link>

          {/* 4-item unified primary navigation (Desktop only; mobile uses MobileBottomNav) */}
          <div className="hidden md:flex items-center gap-5 text-sm font-medium text-gray-600">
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
          <div className={hideLayersButton ? 'hidden' : undefined}>
            <ActivityOverlayMenu
              onPathsFetched={onStravaPathsFetched}
              showPaths={showStravaPaths}
              setShowPaths={setShowStravaPaths}
              onOpenAuth={() => setIsAuthOpen(true)}
              hideFogToggle={hideFogToggle}
            />
          </div>

          {!user ? (
            <button
              type="button"
              id="nav-signin-btn"
              onClick={() => setIsAuthOpen(true)}
              className="min-h-[40px] md:min-h-0 text-xs font-semibold text-gray-700 hover:text-[#4a6b46] bg-white/90 hover:bg-white border border-gray-200 px-3.5 py-2 md:px-3 md:py-1.5 rounded-full transition-colors cursor-pointer"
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
                className="w-10 h-10 md:w-8 md:h-8 rounded-full bg-[#4a6b46] hover:bg-[#3d593a] text-white text-xs font-extrabold flex items-center justify-center uppercase shrink-0 cursor-pointer transition-colors ring-2 ring-transparent focus-visible:ring-[#4a6b46]/40 outline-none"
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

      {/* Mobile Floating Top-Right Controls on Full-Bleed Map Pages (Planner, Analytics) */}
      {floatingMobile && (
        <div className="md:hidden fixed top-[calc(env(safe-area-inset-top)+12px)] right-3 z-[1003] flex items-center gap-2 pointer-events-auto">
          {!hideLayersButton && (
            <div className="bg-white/95 backdrop-blur-md rounded-full shadow-lg border border-gray-200/80 p-0.5">
              <ActivityOverlayMenu
                onPathsFetched={onStravaPathsFetched}
                showPaths={showStravaPaths}
                setShowPaths={setShowStravaPaths}
                onOpenAuth={() => setIsAuthOpen(true)}
                hideFogToggle={hideFogToggle}
              />
            </div>
          )}

          {!user ? (
            <button
              type="button"
              onClick={() => setIsAuthOpen(true)}
              className="h-11 px-4 rounded-full bg-white/95 backdrop-blur-md shadow-lg border border-gray-200/80 text-xs font-extrabold text-gray-800 cursor-pointer"
            >
              {t('auth.signInShort')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsUserMenuOpen((prev) => !prev)}
              title={user.name || user.email}
              aria-label={user.name || user.email}
              className="w-11 h-11 rounded-full bg-[#4a6b46] text-white text-xs font-extrabold flex items-center justify-center uppercase shadow-lg border-2 border-white cursor-pointer"
            >
              {(user.name || user.email).slice(0, 2)}
            </button>
          )}
        </div>
      )}

      {floatingMobile && isUserMenuOpen && user && (
        <div
          ref={userMenuRef}
          className="md:hidden fixed top-[calc(env(safe-area-inset-top)+64px)] right-3 w-56 bg-white rounded-2xl shadow-2xl border border-gray-200 p-3 z-[1005] flex flex-col gap-1.5"
        >
          <div className="flex flex-col pb-2 border-b border-gray-100">
            {user.name && (
              <span className="text-sm font-bold text-gray-900 truncate">{user.name}</span>
            )}
            <span className="text-xs text-gray-500 truncate">{user.email}</span>
          </div>
          <Link
            to="/settings"
            onClick={() => setIsUserMenuOpen(false)}
            className="text-sm font-semibold text-gray-700 hover:bg-gray-50 px-3 py-2.5 rounded-xl"
          >
            {t('nav.settings')}
          </Link>
          <Link
            to="/about"
            onClick={() => setIsUserMenuOpen(false)}
            className="text-sm font-semibold text-gray-700 hover:bg-gray-50 px-3 py-2.5 rounded-xl"
          >
            {t('nav.about')}
          </Link>
          <button
            type="button"
            onClick={handleSignOut}
            className="text-left text-sm font-semibold text-red-600 hover:bg-red-50 px-3 py-2.5 rounded-xl cursor-pointer"
          >
            {t('auth.signOut')}
          </button>
        </div>
      )}

      <MobileBottomNav />
      <AuthModal isOpen={isAuthOpen} onClose={() => setIsAuthOpen(false)} />
    </>
  );
};
