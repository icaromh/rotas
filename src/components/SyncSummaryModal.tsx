import React, { useEffect } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

interface Props {
  count: number;
  totalDistanceKm?: number;
  onClose: () => void;
}

export const SyncSummaryModal: React.FC<Props> = ({ count, totalDistanceKm, onClose }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const title = count === 1 ? t('syncSummary.singleTitle') : t('syncSummary.batchTitle', { count });

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-ink/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-canvas text-ink rounded-3xl border border-border-subtle shadow-2xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-center space-y-1.5">
          <div className="w-12 h-12 rounded-full bg-brand-soft text-brand mx-auto flex items-center justify-center text-xl font-extrabold">
            ✓
          </div>
          <h2 className="text-xl font-extrabold tracking-tight text-ink">{title}</h2>
        </div>

        {typeof totalDistanceKm === 'number' && totalDistanceKm > 0 && (
          <div className="bg-surface rounded-2xl border border-border-subtle p-4 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-ink-secondary">
              {t('syncSummary.totalDistance')}
            </span>
            <span className="text-lg font-extrabold text-brand tabular-nums">
              {totalDistanceKm.toFixed(1)} km
            </span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              void navigate({ to: '/analytics' });
            }}
            className="py-2.5 px-4 rounded-full bg-brand hover:bg-[#324c37] text-white text-xs font-extrabold transition-colors cursor-pointer"
          >
            {t('syncSummary.viewProgress')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="py-2.5 px-4 rounded-full bg-surface-muted hover:bg-border-subtle text-ink text-xs font-extrabold transition-colors cursor-pointer"
          >
            {t('syncSummary.done')}
          </button>
        </div>
      </div>
    </div>
  );
};
