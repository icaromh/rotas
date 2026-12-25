import React from 'react';
import { useAppStore } from '../store/useAppStore';
import { ChevronDownIcon, SettingsIcon, RefreshIcon, RouteIcon, BikeIcon, WalkIcon } from './icons';
import { Button } from './ui/Button';
import { useTranslation } from 'react-i18next';
import { usePostHog } from 'posthog-js/react';

interface Props {
  onOpenSettings: () => void;
  onOpenGapFill: () => void;
  onGenerate: () => void;
  isDoneMode: boolean;
  isGapFillOpen?: boolean;
  isDrawingPolygon: boolean;
  draftVertexCount: number;
  hasDrawnPolygon: boolean;
  onStartDrawing: () => void;
  onPolygonAction: (action: 'undo' | 'finish' | 'cancel' | 'clear') => void;
}

export const Toolbar: React.FC<Props> = ({
  onOpenSettings,
  onOpenGapFill,
  onGenerate,
  isDoneMode,
  isGapFillOpen = false,
  isDrawingPolygon,
  draftVertexCount,
  hasDrawnPolygon,
  onStartDrawing,
  onPolygonAction,
}) => {
  const sportMode = useAppStore((state) => state.sportMode);
  const setSportMode = useAppStore((state) => state.setSportMode);
  const { t } = useTranslation();
  const posthog = usePostHog();

  return (
    <div className="flex-1 flex justify-between items-start pointer-events-none">
      {/* Left Side: Tools + Dropdown */}
      <div
        id="desktop-tools"
        className={`flex flex-col md:flex-row items-start gap-3 pointer-events-auto transition-all ${
          isDoneMode ? 'hidden' : ''
        }`}
      >
        {/* Native Polygon Draw Controls + Smart Magic Wand */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            id="draw-polygon-btn"
            onClick={() => (isDrawingPolygon ? onPolygonAction('cancel') : onStartDrawing())}
            title={t('draw.drawPolygon')}
            aria-label={t('draw.drawPolygon')}
            aria-pressed={isDrawingPolygon}
            className={`flex items-center justify-center rounded-full shadow-lg border h-11 w-11 transition-colors cursor-pointer ${
              isDrawingPolygon
                ? 'bg-[#4a6b46] border-[#4a6b46] text-white'
                : 'bg-white hover:bg-gray-50 border-gray-200 text-gray-800'
            }`}
          >
            <img
              src="/icons/draw-polygon.svg"
              width="18"
              height="18"
              alt=""
              className={isDrawingPolygon ? 'invert brightness-0' : ''}
            />
          </button>

          {isDrawingPolygon && (
            <div className="flex items-center gap-1.5 bg-gray-900/95 text-white px-2 py-1.5 rounded-full shadow-xl border border-white/10">
              {draftVertexCount >= 3 && (
                <button
                  type="button"
                  id="draw-finish-btn"
                  onClick={() => onPolygonAction('finish')}
                  className="px-2.5 py-1 rounded-full bg-[#4a6b46] hover:bg-[#5c8457] text-xs font-bold transition-colors cursor-pointer"
                >
                  {t('draw.finish')}
                </button>
              )}
              {draftVertexCount >= 1 && (
                <button
                  type="button"
                  id="draw-undo-btn"
                  onClick={() => onPolygonAction('undo')}
                  className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('draw.deleteLastPoint')}
                </button>
              )}
              <button
                type="button"
                id="draw-cancel-btn"
                onClick={() => onPolygonAction('cancel')}
                className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold transition-colors cursor-pointer"
              >
                {t('draw.cancel')}
              </button>
            </div>
          )}

          {!isDrawingPolygon && hasDrawnPolygon && (
            <button
              type="button"
              id="delete-polygon-btn"
              onClick={() => onPolygonAction('clear')}
              title={t('draw.deletePolygon')}
              aria-label={t('draw.deletePolygon')}
              className="flex items-center justify-center bg-white hover:bg-red-50 text-red-600 rounded-full shadow-lg border border-gray-200 h-11 w-11 transition-colors cursor-pointer"
            >
              <img src="/icons/delete-polygon.svg" width="18" height="18" alt="" />
            </button>
          )}

          {/* Smart Magic Wand: Auto Gap-Fill Uncovered Route */}
          <button
            type="button"
            id="gap-fill-btn"
            onClick={onOpenGapFill}
            title={t('gapFill.title')}
            aria-pressed={isGapFillOpen}
            className={`flex items-center justify-center gap-1.5 rounded-full shadow-lg border h-11 px-3 md:px-3.5 text-xs font-extrabold transition-colors cursor-pointer ${
              isGapFillOpen
                ? 'bg-[#4a6b46] text-white border-[#4a6b46]'
                : 'bg-white hover:bg-gray-50 text-gray-800 border-gray-200'
            }`}
          >
            <img
              src="/icons/magic-wand.svg"
              width="16"
              height="16"
              alt=""
              className={isGapFillOpen ? 'invert brightness-0' : ''}
            />
            <span className="hidden md:inline">{t('gapFill.toolbarButton')}</span>
          </button>
        </div>

        <div className="flex flex-col md:flex-row items-center gap-3">
          {/* Sport Dropdown */}
          <div className="flex relative bg-white rounded-full shadow-lg border border-gray-200 items-center justify-center h-11 w-11 md:w-auto md:pl-4 md:pr-3 hover:bg-gray-50 transition-colors cursor-pointer group">
            <div className="pointer-events-none flex items-center md:pr-6">
              <span className="hidden md:inline text-sm font-extrabold text-gray-800">
                {sportMode === 'bike'
                  ? t('preferences.sport.cycling')
                  : t('preferences.sport.walking')}
              </span>
              <span className="md:hidden text-gray-800 flex items-center justify-center">
                {sportMode === 'bike' ? <BikeIcon size={20} /> : <WalkIcon size={20} />}
              </span>
            </div>

            <ChevronDownIcon className="hidden md:block w-4 h-4 text-gray-500 absolute right-3 pointer-events-none" />

            <select
              id="sport-select"
              value={sportMode}
              onChange={(e) => {
                const newMode = e.target.value as 'bike' | 'walk';
                posthog.capture('sport_mode_changed', {
                  from_mode: sportMode,
                  to_mode: newMode,
                });
                setSportMode(newMode);
              }}
              className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
            >
              <option value="bike">{t('preferences.sport.cycling')}</option>
              <option value="walk">{t('preferences.sport.walking')}</option>
            </select>
          </div>

          {/* Settings Button */}
          <Button
            id="settings-btn"
            onClick={onOpenSettings}
            variant="icon"
            size="icon"
            className="flex"
          >
            <SettingsIcon size={18} />
          </Button>
        </div>
      </div>

      {/* Right Side: Generate Button (Desktop) */}
      <div id="desktop-generate-wrapper" className="pointer-events-auto ml-auto hidden md:block">
        <Button id="generate-btn" onClick={onGenerate} variant="primary" size="md" className="h-11">
          {isDoneMode ? (
            <>
              <RefreshIcon size={18} />
              {t('toolbar.newPlan')}
            </>
          ) : (
            <>
              <RouteIcon size={18} />
              {t('toolbar.plan')}
            </>
          )}
        </Button>
      </div>

      {/* Bottom Center: Generate FAB (Mobile) */}
      {!isDoneMode && !isGapFillOpen && (
        <div className="md:hidden fixed bottom-6 left-1/2 -translate-x-1/2 pointer-events-auto z-[1000] pb-env-safe">
          <Button
            id="mobile-generate-fab"
            onClick={onGenerate}
            variant="primary"
            size="lg"
            className="shadow-2xl px-8 rounded-full h-14 text-base tracking-wide"
          >
            <RouteIcon size={20} />
            {t('toolbar.plan')}
          </Button>
        </div>
      )}
    </div>
  );
};
