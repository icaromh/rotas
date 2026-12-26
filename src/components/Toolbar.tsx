import React from 'react';
import { useAppStore } from '../store/useAppStore';
import { RouteIcon, BikeIcon, WalkIcon } from './icons';
import { useTranslation } from 'react-i18next';
import { usePostHog } from 'posthog-js/react';

interface Props {
  onOpenGapFill: () => void;
  onOpenNavigate: () => void;
  onGenerate: () => void;
  isDoneMode: boolean;
  isGapFillOpen?: boolean;
  isNavigateOpen?: boolean;
  isDrawingPolygon: boolean;
  draftVertexCount: number;
  hasDrawnPolygon: boolean;
  onStartDrawing: () => void;
  onPolygonAction: (action: 'undo' | 'finish' | 'cancel' | 'clear') => void;
}

export const Toolbar: React.FC<Props> = ({
  onOpenGapFill,
  onOpenNavigate,
  onGenerate,
  isDoneMode,
  isGapFillOpen = false,
  isNavigateOpen = false,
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

  if (isDoneMode) return null;

  const handleSportChange = (newMode: 'bike' | 'walk') => {
    if (newMode === sportMode) return;
    posthog.capture('sport_mode_changed', {
      from_mode: sportMode,
      to_mode: newMode,
    });
    setSportMode(newMode);
  };

  return (
    <div className="flex-1 flex flex-col items-center pointer-events-none gap-2">
      {/* Desktop Unified Centered Planning Dock */}
      <div
        id="desktop-tools"
        className="hidden md:flex pointer-events-auto bg-white/95 backdrop-blur-md shadow-xl border border-gray-200/80 rounded-full p-1.5 items-center gap-1.5 max-w-full"
      >
        {/* Draw Area */}
        <button
          type="button"
          id="draw-polygon-btn"
          onClick={() => (isDrawingPolygon ? onPolygonAction('cancel') : onStartDrawing())}
          title={t('draw.drawPolygon')}
          aria-label={t('draw.drawPolygon')}
          aria-pressed={isDrawingPolygon}
          className={`flex items-center justify-center gap-1.5 rounded-full h-9 px-3 text-xs font-bold transition-colors cursor-pointer ${
            isDrawingPolygon
              ? 'bg-[#4a6b46] text-white shadow-xs'
              : 'hover:bg-gray-100 text-gray-700'
          }`}
        >
          <img
            src="/icons/draw-polygon.svg"
            width="16"
            height="16"
            alt=""
            className={isDrawingPolygon ? 'invert brightness-0' : ''}
          />
          <span className="hidden sm:inline">{t('toolbar.drawArea')}</span>
        </button>

        {/* Delete drawn polygon */}
        {!isDrawingPolygon && hasDrawnPolygon && (
          <button
            type="button"
            id="delete-polygon-btn"
            onClick={() => onPolygonAction('clear')}
            title={t('draw.deletePolygon')}
            aria-label={t('draw.deletePolygon')}
            className="flex items-center justify-center hover:bg-red-50 text-red-600 rounded-full h-9 w-9 transition-colors cursor-pointer"
          >
            <img src="/icons/delete-polygon.svg" width="16" height="16" alt="" />
          </button>
        )}

        {/* Smart Magic Wand (Gap-Fill) */}
        <button
          type="button"
          id="gap-fill-btn"
          onClick={onOpenGapFill}
          title={t('gapFill.title')}
          aria-pressed={isGapFillOpen}
          className={`flex items-center justify-center gap-1.5 rounded-full h-9 px-3 text-xs font-bold transition-colors cursor-pointer ${
            isGapFillOpen
              ? 'bg-[#4a6b46] text-white shadow-xs'
              : 'hover:bg-gray-100 text-gray-700'
          }`}
        >
          <img
            src="/icons/magic-wand.svg"
            width="15"
            height="15"
            alt=""
            className={isGapFillOpen ? 'invert brightness-0' : ''}
          />
          <span className="hidden sm:inline">{t('gapFill.toolbarButton')}</span>
        </button>

        {/* Explore Navigation (A -> B avoiding walked streets) */}
        <button
          type="button"
          id="navigate-ab-btn"
          onClick={onOpenNavigate}
          title={t('navigate.title')}
          aria-pressed={isNavigateOpen}
          className={`flex items-center justify-center gap-1.5 rounded-full h-9 px-3 text-xs font-bold transition-colors cursor-pointer ${
            isNavigateOpen
              ? 'bg-[#4a6b46] text-white shadow-xs'
              : 'hover:bg-gray-100 text-gray-700'
          }`}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polygon points="3 11 22 2 13 21 11 13 3 11" />
          </svg>
          <span className="hidden sm:inline">{t('navigate.toolbarButton')}</span>
        </button>

        <div className="w-px h-5 bg-gray-200 mx-0.5" />

        {/* Compact Sport Switcher */}
        <div
          role="group"
          aria-label={t('preferences.sport.title')}
          className="flex items-center bg-gray-100 rounded-full p-0.5"
        >
          <button
            type="button"
            onClick={() => handleSportChange('bike')}
            title={t('preferences.sport.cycling')}
            aria-label={t('preferences.sport.cycling')}
            aria-pressed={sportMode === 'bike'}
            className={`flex items-center justify-center h-8 w-8 rounded-full transition-all cursor-pointer ${
              sportMode === 'bike'
                ? 'bg-white text-gray-900 shadow-xs'
                : 'text-gray-500 hover:text-gray-800'
            }`}
          >
            <BikeIcon size={16} />
          </button>
          <button
            type="button"
            onClick={() => handleSportChange('walk')}
            title={t('preferences.sport.walking')}
            aria-label={t('preferences.sport.walking')}
            aria-pressed={sportMode === 'walk'}
            className={`flex items-center justify-center h-8 w-8 rounded-full transition-all cursor-pointer ${
              sportMode === 'walk'
                ? 'bg-white text-gray-900 shadow-xs'
                : 'text-gray-500 hover:text-gray-800'
            }`}
          >
            <WalkIcon size={16} />
          </button>
        </div>

        <div className="w-px h-5 bg-gray-200 mx-0.5" />

        {/* Primary Plan CTA right in the unified bar */}
        <button
          type="button"
          id="generate-btn"
          onClick={onGenerate}
          className={`flex items-center justify-center gap-1.5 rounded-full h-9 px-4 text-xs font-extrabold transition-all cursor-pointer ${
            hasDrawnPolygon
              ? 'bg-[#4a6b46] hover:bg-[#3d593a] text-white shadow-sm'
              : 'bg-gray-900 hover:bg-gray-800 text-white'
          }`}
        >
          <RouteIcon size={15} />
          <span>{t('toolbar.plan')}</span>
        </button>
      </div>

      {/* Desktop Inline Drawing Controls Pill (only while actively drawing) */}
      {isDrawingPolygon && (
        <div className="hidden md:flex pointer-events-auto items-center gap-1.5 bg-gray-900/95 text-white px-2.5 py-1.5 rounded-full shadow-xl border border-white/10">
          {draftVertexCount >= 3 && (
            <button
              type="button"
              id="draw-finish-btn"
              onClick={() => onPolygonAction('finish')}
              className="px-3 py-1 rounded-full bg-[#4a6b46] hover:bg-[#5c8457] text-xs font-bold transition-colors cursor-pointer"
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

      {/* Mobile Bottom-Anchored Thumb-Zone Planning Dock */}
      {!isGapFillOpen && !isNavigateOpen && (
        <div className="md:hidden fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] inset-x-3 z-[1002] pointer-events-auto">
          {isDrawingPolygon ? (
            <div className="bg-gray-900/95 backdrop-blur-md text-white p-2.5 rounded-2xl shadow-2xl border border-white/10 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onPolygonAction('cancel')}
                className="min-h-[44px] px-3.5 rounded-xl bg-white/10 active:bg-white/20 text-xs font-bold cursor-pointer"
              >
                {t('draw.cancel')}
              </button>
              {draftVertexCount >= 1 && (
                <button
                  type="button"
                  onClick={() => onPolygonAction('undo')}
                  className="min-h-[44px] px-3.5 rounded-xl bg-white/15 active:bg-white/25 text-xs font-bold cursor-pointer"
                >
                  {t('draw.deleteLastPoint')}
                </button>
              )}
              {draftVertexCount >= 3 && (
                <button
                  type="button"
                  onClick={() => onPolygonAction('finish')}
                  className="min-h-[44px] flex-1 px-4 rounded-xl bg-[#4a6b46] active:bg-[#3d593a] text-xs font-extrabold cursor-pointer"
                >
                  {t('draw.finish')}
                </button>
              )}
            </div>
          ) : (
            <div className="bg-white/95 backdrop-blur-md shadow-2xl border border-gray-200/80 rounded-3xl p-2.5 flex flex-col gap-2">
              {/* Row 1: Clear labeled planning modes (≥44px each) */}
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={onStartDrawing}
                  className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-2xl bg-gray-100/90 active:bg-gray-200 text-gray-800 text-xs font-bold px-2 cursor-pointer"
                >
                  <img src="/icons/draw-polygon.svg" width="16" height="16" alt="" />
                  <span className="truncate">{t('toolbar.drawArea')}</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenGapFill}
                  className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-2xl bg-gray-100/90 active:bg-gray-200 text-gray-800 text-xs font-bold px-2 cursor-pointer"
                >
                  <img src="/icons/magic-wand.svg" width="15" height="15" alt="" />
                  <span className="truncate">{t('gapFill.toolbarButton')}</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenNavigate}
                  className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-2xl bg-gray-100/90 active:bg-gray-200 text-gray-800 text-xs font-bold px-2 cursor-pointer"
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polygon points="3 11 22 2 13 21 11 13 3 11" />
                  </svg>
                  <span className="truncate">{t('navigate.toolbarButton')}</span>
                </button>
              </div>

              {/* Row 2: Sport switcher + Delete (if drawn) + Primary Plan CTA */}
              <div className="flex items-center gap-2">
                <div
                  role="group"
                  aria-label={t('preferences.sport.title')}
                  className="flex items-center bg-gray-100 rounded-2xl p-1 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => handleSportChange('bike')}
                    aria-label={t('preferences.sport.cycling')}
                    aria-pressed={sportMode === 'bike'}
                    className={`flex items-center justify-center h-9 w-11 rounded-xl transition-all cursor-pointer ${
                      sportMode === 'bike'
                        ? 'bg-white text-gray-900 shadow-xs'
                        : 'text-gray-500'
                    }`}
                  >
                    <BikeIcon size={18} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSportChange('walk')}
                    aria-label={t('preferences.sport.walking')}
                    aria-pressed={sportMode === 'walk'}
                    className={`flex items-center justify-center h-9 w-11 rounded-xl transition-all cursor-pointer ${
                      sportMode === 'walk'
                        ? 'bg-white text-gray-900 shadow-xs'
                        : 'text-gray-500'
                    }`}
                  >
                    <WalkIcon size={18} />
                  </button>
                </div>

                {hasDrawnPolygon && (
                  <button
                    type="button"
                    onClick={() => onPolygonAction('clear')}
                    aria-label={t('draw.deletePolygon')}
                    className="h-11 w-11 rounded-2xl bg-red-50 active:bg-red-100 text-red-600 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <img src="/icons/delete-polygon.svg" width="17" height="17" alt="" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={onGenerate}
                  className={`flex-1 min-h-[44px] flex items-center justify-center gap-2 rounded-2xl px-4 text-sm font-extrabold transition-all cursor-pointer ${
                    hasDrawnPolygon
                      ? 'bg-[#4a6b46] active:bg-[#3d593a] text-white shadow-sm'
                      : 'bg-gray-900 active:bg-gray-800 text-white'
                  }`}
                >
                  <RouteIcon size={17} />
                  <span>{t('toolbar.plan')}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
