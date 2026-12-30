import React, { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { PlayCircleIcon, StopCircleIcon, XIcon } from './icons';

export type PlaybackSpeed = 1 | 2 | 4;

interface Props {
  isOpen: boolean;
  isPlaying: boolean;
  currentKm: number;
  totalKm: number;
  speed: PlaybackSpeed;
  onTogglePlay: () => void;
  onSeek: (km: number) => void;
  onCycleSpeed: () => void;
  onClose: () => void;
}

export const RouteTimeline: React.FC<Props> = ({
  isOpen,
  isPlaying,
  currentKm,
  totalKm,
  speed,
  onTogglePlay,
  onSeek,
  onCycleSpeed,
  onClose,
}) => {
  const { t } = useTranslation();
  const sliderId = useId();
  const sliderRef = useRef<HTMLInputElement>(null);

  const safeTotalKm = Math.max(0, totalKm);
  const clampedKm = Math.max(0, Math.min(safeTotalKm, currentKm));
  const percent = safeTotalKm > 0 ? Math.round((clampedKm / safeTotalKm) * 100) : 0;
  const remainingKm = Math.max(0, safeTotalKm - clampedKm);

  // Sync CSS custom properties for cross-browser slider fill (including browsers without typed attr())
  useEffect(() => {
    const el = sliderRef.current;
    if (!el) return;
    el.style.setProperty('--attr-min', '0');
    el.style.setProperty('--attr-max', String(safeTotalKm || 1));
    el.style.setProperty('--control-value', String(clampedKm));
  }, [clampedKm, safeTotalKm, isOpen]);

  if (!isOpen || safeTotalKm <= 0) return null;

  const ariaValueText = t('timeline.ariaValue', {
    current: clampedKm.toFixed(2),
    total: safeTotalKm.toFixed(2),
    percent,
  });

  return (
    <div
      id="route-timeline"
      role="region"
      aria-label={t('timeline.label')}
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] inset-x-3 md:absolute md:bottom-6 md:left-[22rem] md:right-6 md:max-w-xl md:mx-auto z-[1002] pointer-events-auto"
    >
      <div className="bg-white/95 backdrop-blur-md shadow-2xl border border-gray-200/80 rounded-2xl px-3 py-2.5 md:px-4 md:py-3 flex flex-col gap-1.5 md:gap-2">
        {/* Top row: Play/Pause, Distance Readout, Speed, Close */}
        <div className="flex items-center justify-between gap-2 md:gap-3">
          <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
            <button
              type="button"
              id="timeline-play-btn"
              onClick={onTogglePlay}
              aria-label={isPlaying ? t('timeline.pause') : t('timeline.play')}
              className="w-8 h-8 md:w-9 md:h-9 rounded-full bg-[#991b1b] hover:bg-[#7f1d1d] text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#991b1b]"
            >
              {isPlaying ? <StopCircleIcon size={18} /> : <PlayCircleIcon size={18} />}
            </button>

            <div className="flex flex-col min-w-0">
              <div className="flex items-baseline gap-1.5 tabular-nums flex-wrap">
                <span
                  id="timeline-current-km"
                  className="text-sm md:text-base font-extrabold text-[#991b1b]"
                >
                  {clampedKm.toFixed(2)} km
                </span>
                <span className="text-xs font-medium text-gray-400">/</span>
                <span className="text-xs font-semibold text-gray-600">
                  {safeTotalKm.toFixed(2)} km
                </span>
                <span className="text-[11px] font-bold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded-md">
                  {percent}%
                </span>
              </div>
              <div className="hidden sm:flex items-center gap-3 text-[11px] text-gray-500 font-medium">
                <span className="flex items-center gap-1">
                  <span
                    className="inline-block w-2.5 h-1.5 rounded-full bg-[#991b1b]"
                    aria-hidden="true"
                  />
                  {t('timeline.traveled')}
                </span>
                <span className="flex items-center gap-1">
                  <span
                    className="inline-block w-2.5 h-1.5 rounded-full bg-[#fb7185]"
                    aria-hidden="true"
                  />
                  {t('timeline.remaining', { km: remainingKm.toFixed(2) })}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              id="timeline-speed-btn"
              onClick={onCycleSpeed}
              title={t('timeline.speed')}
              aria-label={`${t('timeline.speed')}: ${speed}x`}
              className="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-xs font-extrabold text-gray-700 tabular-nums transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#991b1b]"
            >
              {speed}x
            </button>
            <button
              type="button"
              id="timeline-close-btn"
              onClick={onClose}
              title={t('common.close')}
              aria-label={t('common.close')}
              className="w-8 h-8 rounded-full hover:bg-gray-100 text-gray-500 hover:text-gray-800 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-700"
            >
              <XIcon size={16} />
            </button>
          </div>
        </div>

        {/* Bottom row: Native Range Slider */}
        <div className="flex items-center gap-2">
          <label htmlFor={sliderId} className="sr-only">
            {t('timeline.scrubberLabel')}
          </label>
          <span className="text-[10px] font-semibold text-gray-400 tabular-nums shrink-0">
            0 km
          </span>
          <input
            ref={sliderRef}
            id={sliderId}
            type="range"
            min={0}
            max={safeTotalKm}
            step={0.01}
            value={clampedKm}
            aria-valuetext={ariaValueText}
            onChange={(e) => onSeek(parseFloat(e.target.value))}
            className="route-timeline-slider"
          />
          <span className="text-[10px] font-semibold text-gray-400 tabular-nums shrink-0">
            {safeTotalKm.toFixed(1)} km
          </span>
        </div>
      </div>
    </div>
  );
};
