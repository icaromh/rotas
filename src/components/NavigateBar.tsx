import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { XIcon, BikeIcon, WalkIcon } from './icons';
import { Button } from './ui/Button';
import { useAppStore } from '../store/useAppStore';

export interface LatLng {
  lat: number;
  lng: number;
}

export const MAX_WEB_WAYPOINTS = 10;

interface Props {
  isOpen: boolean;
  waypoints: (LatLng | null)[];
  activeStopIndex: number;
  loopBack: boolean;
  penalty: number;
  onActiveStopChange: (index: number) => void;
  onStartChange: (pos: LatLng) => void;
  onAddStop: () => void;
  onRemoveStop: (index: number) => void;
  onLoopBackChange: (loop: boolean) => void;
  onPenaltyChange: (penalty: number) => void;
  onClose: () => void;
  onGenerate: () => void;
}

const PENALTY_OPTIONS = [
  { value: 2, key: 'navigate.detourDirect' },
  { value: 5, key: 'navigate.detourExplore' },
  { value: 10, key: 'navigate.detourMax' },
];

function stopLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

export const NavigateBar: React.FC<Props> = ({
  isOpen,
  waypoints,
  activeStopIndex,
  loopBack,
  penalty,
  onActiveStopChange,
  onStartChange,
  onAddStop,
  onRemoveStop,
  onLoopBackChange,
  onPenaltyChange,
  onClose,
  onGenerate,
}) => {
  const { t } = useTranslation();
  const sportMode = useAppStore((state) => state.sportMode);
  const setSportMode = useAppStore((state) => state.setSportMode);
  const [isLocating, setIsLocating] = useState(false);

  if (!isOpen) return null;

  const setStopsCount = waypoints.filter(Boolean).length;
  const canGenerate = setStopsCount >= 2;
  const canAddStop = waypoints.length < MAX_WEB_WAYPOINTS;

  const handleUseGps = () => {
    if (!navigator.geolocation) return;
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocating(false);
        onStartChange({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        onActiveStopChange(1);
      },
      () => {
        setIsLocating(false);
        alert(t('gapFill.gpsDenied'));
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  return (
    <div
      id="navigate-bar"
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] inset-x-3 md:bottom-6 md:left-1/2 md:-translate-x-1/2 md:w-full md:max-w-lg z-[1002] pointer-events-auto"
    >
      <div className="bg-canvas/95 backdrop-blur-md shadow-2xl border border-border-subtle rounded-3xl p-4 flex flex-col gap-3">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-ink">{t('navigate.title')}</h3>
            <p className="text-xs text-ink-secondary">
              {activeStopIndex === 0
                ? t('navigate.pickStartHint')
                : activeStopIndex === 1 && !waypoints[1]
                  ? t('navigate.pickEndHint')
                  : t('plannerUi.tapMapToAddStop')}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleUseGps}
              disabled={isLocating}
              className="px-2.5 py-1 rounded-full bg-surface-muted hover:bg-border-subtle text-xs font-bold text-ink transition-colors cursor-pointer"
            >
              {isLocating ? t('gapFill.locating') : t('gapFill.useGps')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="w-7 h-7 rounded-full hover:bg-surface-muted flex items-center justify-center text-ink-secondary cursor-pointer"
            >
              <XIcon size={16} />
            </button>
          </div>
        </div>

        {/* Multi-waypoint Stop Pills (A -> B -> C -> ...) */}
        <div className="flex flex-wrap items-center gap-2">
          {waypoints.map((pt, idx) => {
            const isActive = activeStopIndex === idx;
            const isStart = idx === 0;
            const isLast = idx === waypoints.length - 1;
            const label = isStart
              ? t('navigate.startLabel')
              : isLast && waypoints.length === 2
                ? t('navigate.endLabel')
                : `${t('plannerUi.waypoint')} ${stopLetter(idx)}`;

            return (
              <div
                key={idx}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border transition-all ${
                  isActive
                    ? 'border-brand bg-brand-soft ring-1 ring-brand/30'
                    : 'border-border-subtle bg-surface'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onActiveStopChange(idx)}
                  className="flex items-center gap-2 text-left cursor-pointer"
                >
                  <span
                    className={`w-5 h-5 rounded-full text-white text-[11px] font-extrabold flex items-center justify-center shrink-0 ${
                      isStart ? 'bg-brand' : isLast ? 'bg-route' : 'bg-ink'
                    }`}
                  >
                    {stopLetter(idx)}
                  </span>
                  <div className="flex flex-col min-w-0">
                    <span className="text-[11px] font-bold text-ink leading-tight">{label}</span>
                    <span className="text-[10px] text-ink-secondary leading-tight">
                      {pt ? t('navigate.pointSet') : t('navigate.clickMap')}
                    </span>
                  </div>
                </button>
                {waypoints.length > 2 && idx > 0 && (
                  <button
                    type="button"
                    onClick={() => onRemoveStop(idx)}
                    aria-label={t('common.close')}
                    className="w-5 h-5 rounded-full hover:bg-danger-soft text-ink-tertiary hover:text-danger text-[10px] font-bold flex items-center justify-center cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>
            );
          })}

          {canAddStop && (
            <button
              type="button"
              onClick={onAddStop}
              className="px-3 py-2 rounded-xl border border-dashed border-border-subtle hover:border-brand text-xs font-bold text-brand hover:bg-brand-soft/50 transition-colors cursor-pointer"
            >
              + {t('plannerUi.addStop')}
            </button>
          )}

          <button
            type="button"
            onClick={() => onLoopBackChange(!loopBack)}
            aria-pressed={loopBack}
            className={`px-2.5 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
              loopBack
                ? 'border-brand bg-brand text-white'
                : 'border-border-subtle bg-surface text-ink-secondary hover:text-ink'
            }`}
          >
            ↻ {t('plannerUi.closeLoopShort')}
          </button>
        </div>

        {/* Novelty detour level */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-ink-secondary uppercase tracking-wider shrink-0">
            {t('navigate.noveltyLabel')}
          </span>
          <div className="flex items-center gap-1.5">
            {PENALTY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => onPenaltyChange(opt.value)}
                className={`px-2.5 py-1 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                  penalty === opt.value
                    ? 'bg-brand text-white border-brand'
                    : 'bg-surface text-ink border-border-subtle hover:bg-surface-muted'
                }`}
              >
                {t(opt.key)}
              </button>
            ))}
          </div>
        </div>

        {/* Sport + Generate CTA */}
        <div className="flex items-center gap-2">
          <div className="grid grid-cols-2 gap-1 p-1 bg-surface-muted rounded-xl shrink-0 border border-border-subtle">
            <button
              type="button"
              onClick={() => setSportMode('bike')}
              aria-label={t('preferences.sport.cycling')}
              className={`flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                sportMode === 'bike' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary'
              }`}
            >
              <BikeIcon size={14} />
              <span className="hidden sm:inline">{t('sidebar.sport.bike')}</span>
            </button>
            <button
              type="button"
              onClick={() => setSportMode('walk')}
              aria-label={t('preferences.sport.walking')}
              className={`flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                sportMode === 'walk' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary'
              }`}
            >
              <WalkIcon size={14} />
              <span className="hidden sm:inline">{t('sidebar.sport.walk')}</span>
            </button>
          </div>

          <Button
            type="button"
            id="navigate-generate-btn"
            onClick={onGenerate}
            disabled={!canGenerate}
            variant="primary"
            size="md"
            className="flex-1 justify-center text-xs md:text-sm disabled:opacity-50"
          >
            {t('navigate.generateButton')}
          </Button>
        </div>
      </div>
    </div>
  );
};
