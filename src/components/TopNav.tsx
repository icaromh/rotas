import React, { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { InfoIcon } from './icons';
import { Button } from './ui/Button';
import { LanguageSelector } from './LanguageSelector';
import { ActivityOverlayMenu } from './ActivityOverlayMenu';
import { AuthModal } from './AuthModal';
import { CoverageModal } from './CoverageModal';
import { useAppStore } from '../store/useAppStore';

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
  stravaPaths,
  showStravaPaths = false,
  setShowStravaPaths
}) => {
  const { t } = useTranslation();
  const user = useAppStore((state) => state.user);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isCoverageOpen, setIsCoverageOpen] = useState(false);

  return (
    <>
    <nav className="h-16 bg-[#f4f1ea] border-b border-[#e5e0d4] flex items-center justify-between px-4 md:px-6 z-[9999] shrink-0 shadow-sm relative">
      <div className="flex items-center gap-6">
        <div className="flex items-center gap-2">
          <img src="/logo.svg" alt="Rotas Logo" className="h-8 w-auto drop-shadow-sm" />
          <span className="hidden md:block text-2xl font-extrabold text-gray-800 tracking-tight">Rotas</span>
        </div>
        <div className="hidden md:flex gap-5 text-sm font-bold text-gray-700 mt-1">
          <Link to="/" className="hover:text-[#4a6b46] transition-colors">{t('nav.planner')}</Link>
          <Button id="about-btn" variant="ghost-text" size="none" onClick={onOpenAbout}>{t('nav.about')}</Button>
        </div>
      </div>
      <div className="flex items-center gap-2.5 md:gap-4">
        <ActivityOverlayMenu 
          onPathsFetched={onStravaPathsFetched}
          showPaths={showStravaPaths}
          setShowPaths={setShowStravaPaths}
          onOpenAuth={() => setIsAuthOpen(true)}
        />
        <button
          type="button"
          id="nav-coverage-btn"
          onClick={() => setIsCoverageOpen(true)}
          title={t('coverage.title')}
          aria-label={t('coverage.title')}
          className="flex items-center justify-center w-8 h-8 rounded-full bg-gray-200 hover:bg-gray-300 text-gray-700 transition outline-none border border-gray-300 shrink-0 cursor-pointer"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
            <path d="M22 12A10 10 0 0 0 12 2v10z" />
          </svg>
        </button>
        {!user ? (
          <button
            type="button"
            id="nav-signin-btn"
            onClick={() => setIsAuthOpen(true)}
            className="text-xs font-bold text-gray-700 hover:text-[#4a6b46] bg-white/80 hover:bg-white border border-gray-200 px-3 py-1.5 rounded-full transition-colors cursor-pointer"
          >
            {t('auth.signInShort')}
          </button>
        ) : (
          <span
            title={user.email}
            className="w-8 h-8 rounded-full bg-[#4a6b46] text-white text-xs font-extrabold flex items-center justify-center uppercase shrink-0"
          >
            {(user.name || user.email).slice(0, 2)}
          </span>
        )}
        <LanguageSelector />

        <Button id="mobile-about-btn" onClick={onOpenAbout} variant="icon-secondary" size="icon-sm" className="md:hidden p-2">
          <InfoIcon size={18} />
        </Button>
      </div>
    </nav>
    <AuthModal isOpen={isAuthOpen} onClose={() => setIsAuthOpen(false)} />
    <CoverageModal isOpen={isCoverageOpen} onClose={() => setIsCoverageOpen(false)} stravaPaths={stravaPaths} />
    </>
  );
};
