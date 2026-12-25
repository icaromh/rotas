import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { XIcon, BikeIcon, WalkIcon } from './icons';
import { Button } from './ui/Button';
import { useAppStore } from '../store/useAppStore';

export type GapFillRadiusKm = 2 | 5 | 10;

interface Props {
  isOpen: boolean;
  center: { lat: number; lng: number } | null;
  radiusKm: GapFillRadiusKm;
  targetDistanceKm: number;
  onRadiusChange: (radiusKm: GapFillRadiusKm) => void;
  onTargetDistanceChange: (km: number) => void;
  onCenterChange: (pos: { lat: number; lng: number }) => void;
  onClose: () => void;
  onGenerate: () => void;
}

const RADII: GapFillRadiusKm[] = [2, 5, 10];

export const GapFillBar: React.FC<Props> = ({
  isOpen,
  center,
  radiusKm,
  targetDistanceKm,
  onRadiusChange,
  onTargetDistanceChange,
  onCenterChange,
  onClose,
  onGenerate,
}) => {
  const { t } = useTranslation();
  const sportMode = useAppStore((state) => state.sportMode);
  const setSportMode = useAppStore((state) => state.setSportMode);
  const [isLocating, setIsLocating] = useState(false);

  if (!isOpen || !center) return null;

  const handleUseGps = () => {
    if (!navigator.geolocation) return;
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocating(false);
        onCenterChange({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        setIsLocating(false);
        alert(t('gapFill.gpsDenied'));
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  return (
    <div
      id="gap-fill-bar"
      className="fixed bottom-4 inset-x-3 md:bottom-6 md:left-1/2 md:-translate-x-1/2 md:w-full md:max-w-lg z-[1002] pointer-events-auto"
    >
      <div className="bg-white/95 backdrop-blur-md shadow-2xl border border-gray-200/80 rounded-3xl p-4 flex flex-col gap-3">
        {/* Header + Click hint */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-gray-900">{t('gapFill.title')}</h3>
            <p className="text-xs text-gray-500">{t('gapFill.clickMapHint')}</p>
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

        {/* Radius selector (2 km / 5 km / 10 km) + Target Distance */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mr-0.5">
              {t('gapFill.radiusLabel')}
            </span>
            {RADII.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => onRadiusChange(r)}
                className={`px-3 py-1.5 rounded-full text-xs font-extrabold border transition-colors cursor-pointer ${
                  radiusKm === r
                    ? 'bg-[#4a6b46] text-white border-[#4a6b46] shadow-xs'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                }`}
              >
                {r} km
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="gapfill-bar-km" className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
              {t('gapFill.routeLabel')}
            </label>
            <input
              id="gapfill-bar-km"
              type="number"
              min={1}
              max={50}
              step={0.5}
              value={targetDistanceKm}
              onChange={(e) => onTargetDistanceChange(Math.max(1, Math.min(50, parseFloat(e.target.value) || 5)))}
              className="w-16 px-2 py-1 rounded-lg border border-gray-200 text-xs font-extrabold text-gray-900 text-center tabular-nums focus:outline-none focus:ring-2 focus:ring-[#4a6b46]"
            />
            <span className="text-xs font-semibold text-gray-500">km</span>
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
            id="gap-fill-generate-btn"
            onClick={onGenerate}
            variant="primary"
            size="md"
            className="flex-1 justify-center bg-[#4a6b46] hover:bg-[#3d593a] text-white text-xs md:text-sm"
          >
            {t('gapFill.generateButton', { km: targetDistanceKm })}
          </Button>
        </div>
      </div>
    </div>
  );
};
