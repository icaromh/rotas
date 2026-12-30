import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { XIcon, BikeIcon, WalkIcon } from './icons';
import { Button } from './ui/Button';
import { useAppStore } from '../store/useAppStore';

export interface LatLng {
  lat: number;
  lng: number;
}

interface Props {
  isOpen: boolean;
  start: LatLng | null;
  end: LatLng | null;
  picking: 'start' | 'end';
  penalty: number;
  onPickingChange: (mode: 'start' | 'end') => void;
  onStartChange: (pos: LatLng) => void;
  onPenaltyChange: (penalty: number) => void;
  onClose: () => void;
  onGenerate: () => void;
}

const PENALTY_OPTIONS = [
  { value: 2, key: 'navigate.detourDirect' },
  { value: 5, key: 'navigate.detourExplore' },
  { value: 10, key: 'navigate.detourMax' },
];

export const NavigateBar: React.FC<Props> = ({
  isOpen,
  start,
  end,
  picking,
  penalty,
  onPickingChange,
  onStartChange,
  onPenaltyChange,
  onClose,
  onGenerate,
}) => {
  const { t } = useTranslation();
  const sportMode = useAppStore((state) => state.sportMode);
  const setSportMode = useAppStore((state) => state.setSportMode);
  const [isLocating, setIsLocating] = useState(false);

  if (!isOpen) return null;

  const handleUseGps = () => {
    if (!navigator.geolocation) return;
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocating(false);
        onStartChange({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        onPickingChange('end');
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
      <div className="bg-white/95 backdrop-blur-md shadow-2xl border border-gray-200/80 rounded-3xl p-4 flex flex-col gap-3">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-gray-900">{t('navigate.title')}</h3>
            <p className="text-xs text-gray-500">
              {picking === 'start' ? t('navigate.pickStartHint') : t('navigate.pickEndHint')}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleUseGps}
              disabled={isLocating}
              className="px-2.5 py-1 rounded-full bg-gray-100 hover:bg-gray-200 text-xs font-bold text-gray-700 transition-colors cursor-pointer"
            >
              {isLocating ? t('gapFill.locating') : t('gapFill.useGps')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="w-7 h-7 rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-500 cursor-pointer"
            >
              <XIcon size={16} />
            </button>
          </div>
        </div>

        {/* Start (A) and Destination (B) selectors */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onPickingChange('start')}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
              picking === 'start'
                ? 'border-[#4a6b46] bg-[#4a6b46]/10 ring-1 ring-[#4a6b46]/30'
                : 'border-gray-200 bg-gray-50 hover:bg-gray-100'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-[#4a6b46] text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">
              A
            </span>
            <div className="flex flex-col min-w-0">
              <span className="text-[11px] font-bold text-gray-800">
                {t('navigate.startLabel')}
              </span>
              <span className="text-[10px] text-gray-500 truncate">
                {start ? t('navigate.pointSet') : t('navigate.clickMap')}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onPickingChange('end')}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
              picking === 'end'
                ? 'border-rose-500 bg-rose-50 ring-1 ring-rose-300'
                : 'border-gray-200 bg-gray-50 hover:bg-gray-100'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-rose-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">
              B
            </span>
            <div className="flex flex-col min-w-0">
              <span className="text-[11px] font-bold text-gray-800">{t('navigate.endLabel')}</span>
              <span className="text-[10px] text-gray-500 truncate">
                {end ? t('navigate.pointSet') : t('navigate.clickMap')}
              </span>
            </div>
          </button>
        </div>

        {/* Novelty detour level */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider shrink-0">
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
                    ? 'bg-[#4a6b46] text-white border-[#4a6b46]'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                }`}
              >
                {t(opt.key)}
              </button>
            ))}
          </div>
        </div>

        {/* Sport + Generate CTA */}
        <div className="flex items-center gap-2">
          <div className="grid grid-cols-2 gap-1 p-1 bg-gray-100 rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => setSportMode('bike')}
              aria-label={t('preferences.sport.cycling')}
              className={`flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                sportMode === 'bike' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500'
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
                sportMode === 'walk' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500'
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
            disabled={!start || !end}
            variant="primary"
            size="md"
            className="flex-1 justify-center bg-[#4a6b46] hover:bg-[#3d593a] text-white text-xs md:text-sm disabled:opacity-50"
          >
            {t('navigate.generateButton')}
          </Button>
        </div>
      </div>
    </div>
  );
};
