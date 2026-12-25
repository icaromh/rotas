import React, { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { InfoIcon } from './icons';
import { Button } from './ui/Button';
import { LanguageSelector } from './LanguageSelector';
import { ActivityOverlayMenu } from './ActivityOverlayMenu';
import { AuthModal } from './AuthModal';
import { useAppStore } from '../store/useAppStore';
import { logoutUser } from '../api/auth';

interface Props {
  onOpenAbout: () => void;
  onStravaPathsFetched?: (paths: any) => void;
  stravaPaths?: any;
  showStravaPaths?: boolean;
  setShowStravaPaths?: (show: boolean) => void;
}

export const TopNav: React.FC<Props> = ({ 
  onOpenAbout,
  onStravaPathsFetched,
  showStravaPaths = false,
  setShowStravaPaths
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
    <nav className="h-16 bg-[#f4f1ea] border-b border-[#e5e0d4] flex items-center justify-between px-4 md:px-6 z-[9999] shrink-0 shadow-sm relative">
      <div className="flex items-center gap-6">
        <Link to="/" className="flex items-center gap-2 hover:opacity-85 transition-opacity">
          <img src="/logo.svg" alt="Rotas Logo" className="h-8 w-auto drop-shadow-sm" />
          <span className="hidden md:block text-2xl font-extrabold text-gray-800 tracking-tight">Rotas</span>
        </Link>
        <div className="hidden md:flex items-center gap-5 text-sm font-medium text-gray-600 mt-0.5">
          <Link
            to="/"
            activeOptions={{ exact: true }}
            activeProps={{ className: 'text-[#4a6b46] font-semibold' }}
            className="hover:text-[#4a6b46] transition-colors"
          >
            {t('nav.planner')}
          </Link>
          <Link
            to="/analytics"
            activeProps={{ className: 'text-[#4a6b46] font-semibold' }}
            className="hover:text-[#4a6b46] transition-colors"
          >
            {t('nav.analytics')}
          </Link>
          <Button id="about-btn" variant="ghost-text" size="none" onClick={onOpenAbout} className="font-medium text-gray-600 hover:text-[#4a6b46]">
            {t('nav.about')}
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-2.5 md:gap-4">
        <ActivityOverlayMenu 
          onPathsFetched={onStravaPathsFetched}
          showPaths={showStravaPaths}
          setShowPaths={setShowStravaPaths}
          onOpenAuth={() => setIsAuthOpen(true)}
        />
        <Link
          to="/analytics"
          id="nav-coverage-btn"
          title={t('nav.analytics')}
          aria-label={t('nav.analytics')}
          className="md:hidden flex items-center justify-center w-8 h-8 rounded-full bg-gray-200 hover:bg-gray-300 text-gray-700 transition outline-none border border-gray-300 shrink-0"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
            <path d="M22 12A10 10 0 0 0 12 2v10z" />
          </svg>
        </Link>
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
              <div className="absolute top-full mt-2 right-0 w-56 bg-white rounded-xl shadow-lg border border-gray-200 p-3 z-[9999] flex flex-col gap-2">
                <div className="flex flex-col pb-2 border-b border-gray-100">
                  {user.name && (
                    <span className="text-sm font-bold text-gray-900 truncate">{user.name}</span>
                  )}
                  <span className="text-xs text-gray-500 truncate" title={user.email}>
                    {user.email}
                  </span>
                </div>
                <Link
                  to="/analytics"
                  onClick={() => setIsUserMenuOpen(false)}
                  className="text-xs font-semibold text-gray-700 hover:text-[#4a6b46] hover:bg-gray-50 px-2.5 py-2 rounded-lg transition-colors"
                >
                  {t('nav.analytics')}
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
        <LanguageSelector />

        <Button id="mobile-about-btn" onClick={onOpenAbout} variant="icon-secondary" size="icon-sm" className="md:hidden p-2">
          <InfoIcon size={18} />
        </Button>
      </div>
    </nav>
    <AuthModal isOpen={isAuthOpen} onClose={() => setIsAuthOpen(false)} />
    </>
  );
};
