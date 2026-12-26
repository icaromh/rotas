import React from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { RefreshIcon } from './icons';
import { useTranslation } from 'react-i18next';

export const PwaToast: React.FC = () => {
  const { t } = useTranslation();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onOfflineReady() {
      console.log('App ready to work offline');
    },
  });

  if (!needRefresh) return null;

  return (
    <div
      id="pwa-toast"
      role="status"
      aria-live="polite"
      className="fixed top-[calc(env(safe-area-inset-top)+64px)] inset-x-3 md:inset-x-auto md:top-auto md:bottom-6 md:right-6 z-[9999] bg-white/95 backdrop-blur-md border border-gray-200/80 shadow-2xl rounded-3xl p-4 flex flex-col gap-3.5 md:w-80 mx-auto max-w-sm"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl bg-[#4a6b46]/12 text-[#4a6b46] flex items-center justify-center shrink-0">
          <RefreshIcon size={18} />
        </div>
        <div className="min-w-0">
          <h3 className="font-extrabold text-gray-900 text-sm leading-snug">{t('pwa.title')}</h3>
          <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">{t('pwa.description')}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          id="pwa-close-btn"
          onClick={() => setNeedRefresh(false)}
          className="h-10 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-bold transition-colors cursor-pointer"
        >
          {t('pwa.later')}
        </button>
        <button
          type="button"
          id="pwa-reload-btn"
          onClick={() => updateServiceWorker?.(true)}
          className="h-10 rounded-xl bg-[#4a6b46] hover:bg-[#3d593a] text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer"
        >
          {t('pwa.reload')}
        </button>
      </div>
    </div>
  );
};
