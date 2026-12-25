import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { XIcon, BikeIcon, WalkIcon } from './icons';
import { Button } from './ui/Button';
import { useAppStore } from '../store/useAppStore';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onGenerateGapFill: (params: {
    startPoint: { lat: number; lng: number };
    targetDistanceKm: number;
    radiusKm: number;
  }) => void;
}

const PRESET_DISTANCES = [3, 5, 10, 15, 20];

export const GapFillModal: React.FC<Props> = ({ isOpen, onClose, onGenerateGapFill }) => {
  const { t } = useTranslation();
  const sportMode = useAppStore((state) => state.sportMode);
  const setSportMode = useAppStore((state) => state.setSportMode);

  const [targetKm, setTargetKm] = useState<number>(5);
  const [locationSource, setLocationSource] = useState<'map' | 'gps'>('map');
  const [isLocating, setIsLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const clampedKm = Math.max(1, Math.min(50, Number(targetKm) || 5));
    // Search radius bounded so the Overture tile fetch stays fast (max 3 km radius)
    const radiusKm = Math.max(0.6, Math.min(3, clampedKm * 0.45));

    if (locationSource === 'gps') {
      if (!navigator.geolocation) {
        setError(t('gapFill.gpsUnavailable'));
        return;
      }
      setIsLocating(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setIsLocating(false);
          onClose();
          onGenerateGapFill({
            startPoint: { lat: pos.coords.latitude, lng: pos.coords.longitude },
            targetDistanceKm: clampedKm,
            radiusKm,
          });
        },
        () => {
          setIsLocating(false);
          setError(t('gapFill.gpsDenied'));
        },
        { enableHighAccuracy: true, timeout: 10_000 }
      );
      return;
    }

    const map = (window as any).map;
    if (!map) {
      setError(t('gapFill.noMap'));
      return;
    }
    const center = map.getCenter();
    onClose();
    onGenerateGapFill({
      startPoint: { lat: center.lat, lng: center.lng },
      targetDistanceKm: clampedKm,
      radiusKm,
    });
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[10000] flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden border border-gray-100">
        <div className="px-6 py-4 bg-[#f8f7f5] border-b border-gray-100 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-extrabold text-gray-900">{t('gapFill.title')}</h2>
            <p className="text-xs text-gray-500">{t('gapFill.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-8 h-8 rounded-full hover:bg-gray-200/70 flex items-center justify-center text-gray-500 cursor-pointer"
          >
            <XIcon size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 flex flex-col gap-5">
          {/* Sport selector */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-gray-700">{t('preferences.sport.title')}</span>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-gray-100 rounded-xl">
              <button
                type="button"
                onClick={() => setSportMode('bike')}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  sportMode === 'bike' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
                }`}
              >
                <BikeIcon size={15} />
                {t('preferences.sport.cycling')}
              </button>
              <button
                type="button"
                onClick={() => setSportMode('walk')}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  sportMode === 'walk' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
                }`}
              >
                <WalkIcon size={15} />
                {t('preferences.sport.walking')}
              </button>
            </div>
          </div>

          {/* Target distance presets + custom */}
          <div className="flex flex-col gap-2">
            <label htmlFor="gapfill-km-input" className="text-xs font-bold text-gray-700">
              {t('gapFill.targetDistance')}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_DISTANCES.map((km) => (
                <button
                  key={km}
                  type="button"
                  onClick={() => setTargetKm(km)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                    targetKm === km
                      ? 'bg-[#4a6b46] text-white border-[#4a6b46]'
                      : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  {km} km
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 mt-1">
              <input
                id="gapfill-km-input"
                type="number"
                min={1}
                max={50}
                step={0.5}
                value={targetKm}
                onChange={(e) => setTargetKm(parseFloat(e.target.value) || 5)}
                className="w-28 px-3 py-2 rounded-xl border border-gray-200 text-sm font-bold text-gray-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#4a6b46]"
              />
              <span className="text-xs font-semibold text-gray-500">km ({t('gapFill.customRange')})</span>
            </div>
          </div>

          {/* Start Location */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-gray-700">{t('gapFill.startLocation')}</span>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-gray-100 rounded-xl">
              <button
                type="button"
                onClick={() => setLocationSource('map')}
                className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  locationSource === 'map' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
                }`}
              >
                {t('gapFill.useMapCenter')}
              </button>
              <button
                type="button"
                onClick={() => setLocationSource('gps')}
                className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  locationSource === 'gps' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
                }`}
              >
                {t('gapFill.useGps')}
              </button>
            </div>
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <Button
            type="submit"
            disabled={isLocating}
            variant="primary"
            size="md"
            className="w-full justify-center bg-[#4a6b46] hover:bg-[#3d593a] text-white"
          >
            {isLocating ? t('gapFill.locating') : t('gapFill.generateButton', { km: targetKm })}
          </Button>
        </form>
      </div>
    </div>
  );
};
