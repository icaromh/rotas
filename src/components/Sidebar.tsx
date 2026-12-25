import React, { useState } from 'react';
import { useAppStore } from '../store/useAppStore';
import { StopCircleIcon, PlayCircleIcon, ShareIcon, RefreshIcon, BikeIcon, WalkIcon, SettingsIcon, ChevronDownIcon } from './icons';
import { Button } from './ui/Button';
import { ExportGpxButton } from './ExportGpxButton';
import { encodeRoute } from '../utils/routeSharing';
import { Link, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { usePostHog } from 'posthog-js/react';

interface Props {
  onPreviewToggle: () => void;
  isPreviewing: boolean;
  isDoneMode: boolean;
  isSharedView: boolean;
  currentDistanceKm: number;
  newDistanceKm?: number;
  repeatedDistanceKm?: number;
  currentNeighborhoodName: string | null;
  currentPathData: { lat: number; lng: number }[];
  onReset?: () => void;
  onSportChange?: (mode: 'bike' | 'walk') => void;
  onTweakRegenerate?: (overrides: {
    bufferMeters?: number;
    avoidCompleted?: boolean;
    closeLoop?: boolean;
  }) => void;
}

export const Sidebar: React.FC<Props> = ({
  onPreviewToggle,
  isPreviewing,
  isDoneMode,
  isSharedView,
  currentDistanceKm,
  newDistanceKm,
  repeatedDistanceKm,
  currentNeighborhoodName,
  currentPathData,
  onReset,
  onSportChange,
  onTweakRegenerate
}) => {
  const sportMode = useAppStore(state => state.sportMode);
  const bufferMeters = useAppStore(state => state.bufferMeters);
  const setBufferMeters = useAppStore(state => state.setBufferMeters);
  const avoidCompleted = useAppStore(state => state.avoidCompleted);
  const setAvoidCompleted = useAppStore(state => state.setAvoidCompleted);
  const closeLoop = useAppStore(state => state.closeLoop);
  const setCloseLoop = useAppStore(state => state.setCloseLoop);
  const setActiveLiveRoute = useAppStore(state => state.setActiveLiveRoute);
  const setLiveExplore = useAppStore(state => state.setLiveExplore);
  const [isTuneOpen, setIsTuneOpen] = useState(false);
  const [isMobileExpanded, setIsMobileExpanded] = useState(false);
  const { t } = useTranslation();
  const posthog = usePostHog();
  const navigate = useNavigate();

  const handleFollowLive = () => {
    if (currentPathData.length < 2) return;
    setActiveLiveRoute({
      path: currentPathData,
      name: currentNeighborhoodName,
      distanceKm: currentDistanceKm,
    });
    setLiveExplore(true);
    void navigate({ to: '/live' });
  };

  if (!isDoneMode && !isSharedView) return null;

  const PACE_WALK = 10; // min/km
  const SPEED_BIKE = 17; // km/h

  let totalMinutes = 0;
  if (sportMode === 'bike') {
    totalMinutes = (currentDistanceKm / SPEED_BIKE) * 60;
  } else {
    totalMinutes = currentDistanceKm * PACE_WALK;
  }
  const h = Math.floor(totalMinutes / 60);
  const m = Math.round(totalMinutes % 60);

  const handleShare = async () => {
    if (currentPathData.length === 0) return;
    const encoded = encodeRoute(currentPathData);
    const url = new URL(window.location.origin + '/preview');
    url.searchParams.set('route', encoded);

    if (currentNeighborhoodName) {
      url.searchParams.set('name', currentNeighborhoodName);
    }
    url.searchParams.set('mode', sportMode);
    url.searchParams.set('distance', currentDistanceKm.toFixed(2));

    const shareUrl = url.toString();
    const shareMethod = 'share' in navigator ? 'native' : 'clipboard';

    posthog.capture('route_shared', {
      sport_mode: sportMode,
      distance_km: currentDistanceKm,
      neighborhood_name: currentNeighborhoodName,
      share_method: shareMethod,
    });

    if (navigator.share) {
      try {
        await navigator.share({ url: shareUrl });
        console.log(t('sidebar.alerts.shareSuccess'));
      } catch (err) {
        console.log(t('sidebar.alerts.shareFailed'), err);
      }
    } else {
      navigator.clipboard.writeText(shareUrl).then(() => {
        alert(t('sidebar.alerts.linkCopied'));
      }).catch(err => {
        console.error(t('sidebar.alerts.linkFailed'), err);
        alert(t('sidebar.alerts.linkFailed'));
      });
    }
  };

  return (
    <aside
      id="sidebar"
      className={`${
        isPreviewing ? 'hidden md:flex' : 'flex'
      } fixed bottom-3 inset-x-3 md:inset-auto md:relative md:w-80 bg-white shadow-2xl md:shadow-xl flex-col pointer-events-auto h-auto max-h-[68vh] md:max-h-[calc(100vh-7rem)] rounded-3xl overflow-hidden z-[1002] md:z-50 border border-gray-200/70`}
    >
      {/* Mobile Compact Summary Bar (collapsed by default so 85% of map stays visible) */}
      <div className="md:hidden px-3.5 py-2.5 bg-white flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setIsMobileExpanded((v) => !v)}
          className="flex items-center gap-2 min-w-0 text-left cursor-pointer flex-1"
          aria-expanded={isMobileExpanded}
        >
          <span className="bg-[#4a6b46] text-white text-[10px] px-2 py-0.5 rounded-md uppercase tracking-wider font-extrabold shrink-0">
            {sportMode === 'bike' ? t('sidebar.sport.bike') : t('sidebar.sport.walk')}
          </span>
          <span className="text-sm font-extrabold text-gray-900 tabular-nums shrink-0">
            {currentDistanceKm.toFixed(1)} km
          </span>
          <span className="text-xs font-medium text-gray-500 tabular-nums truncate">
            · {h > 0 ? `${h}h ${m}m` : `${m} min`}
          </span>
          <ChevronDownIcon
            size={15}
            className={`text-gray-400 shrink-0 transition-transform ${
              isMobileExpanded ? 'rotate-180' : ''
            }`}
          />
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleFollowLive}
            className="flex items-center gap-1 bg-blue-600 text-white text-xs font-bold px-2.5 py-1.5 rounded-full shadow-xs cursor-pointer"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="3 11 22 2 13 21 11 13 3 11" />
            </svg>
            {t('live.followShort')}
          </button>
          <button
            type="button"
            onClick={() => {
              posthog.capture('route_preview_toggled', {
                action: isPreviewing ? 'stopped' : 'started',
                sport_mode: sportMode,
                distance_km: currentDistanceKm,
              });
              onPreviewToggle();
            }}
            className="flex items-center gap-1 bg-[#4a6b46] text-white text-xs font-bold px-2.5 py-1.5 rounded-full shadow-xs cursor-pointer"
          >
            <PlayCircleIcon className="w-3.5 h-3.5" />
            {t('sidebar.actions.preview')}
          </button>
        </div>
      </div>

      {/* Desktop Header */}
      <div className="hidden md:flex px-4 py-3 bg-white border-b border-gray-100 shrink-0 items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 id="neighborhood-name" className="text-base font-extrabold text-gray-900 truncate">
            {currentNeighborhoodName || t('sidebar.customRoute')}
          </h2>
          <span id="sport-tag" className="bg-[#4a6b46] text-white text-[10px] px-2 py-0.5 rounded-md uppercase tracking-wider font-extrabold shrink-0">
            {sportMode === 'bike' ? t('sidebar.sport.bike') : t('sidebar.sport.walk')}
          </span>
        </div>
        {!isSharedView && onReset && (
          <Button
            id="new-plan-btn"
            onClick={onReset}
            variant="ghost"
            size="sm"
            className="text-xs font-bold text-gray-600 hover:text-gray-900 flex items-center gap-1 bg-gray-100 hover:bg-gray-200 rounded-full px-2.5 py-1 shrink-0"
          >
            <RefreshIcon size={13} />
            {t('toolbar.newPlan')}
          </Button>
        )}
      </div>

      <div
        className={`${
          isMobileExpanded ? 'flex' : 'hidden md:flex'
        } p-3.5 md:p-4 flex-grow overflow-y-auto flex-col gap-3 bg-[#f8f7f5] custom-scrollbar relative border-t border-gray-100 md:border-t-0`}
      >
        {/* Mobile New Plan button inside expanded sheet */}
        {!isSharedView && onReset && (
          <div className="md:hidden flex items-center justify-between gap-2">
            <span className="text-sm font-extrabold text-gray-900 truncate">
              {currentNeighborhoodName || t('sidebar.customRoute')}
            </span>
            <button
              type="button"
              onClick={onReset}
              className="text-xs font-bold text-gray-600 bg-white border border-gray-200 rounded-full px-2.5 py-1 flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <RefreshIcon size={12} />
              {t('toolbar.newPlan')}
            </button>
          </div>
        )}
        <div id="results-panel" className="flex-col gap-3 flex-grow flex">
          <div className="grid grid-cols-2 gap-2 bg-white rounded-2xl p-3 border border-gray-100">
            <div className="flex flex-col items-center text-center">
              <div className="text-xl font-extrabold text-gray-900 tabular-nums" id="result-distance">
                {currentDistanceKm.toFixed(2)} <span className="text-xs font-medium text-gray-500">km</span>
              </div>
              <div className="text-[11px] text-gray-500 font-medium">{t('sidebar.distance')}</div>
            </div>
            <div className="flex flex-col items-center text-center border-l border-gray-100">
              <div className="text-xl font-extrabold text-gray-900 tabular-nums" id="result-time">
                {h > 0 ? (
                  <>{h}<span className="text-xs font-medium text-gray-500">h</span> {m}<span className="text-xs font-medium text-gray-500">m</span></>
                ) : (
                  <>{m} <span className="text-xs font-medium text-gray-500">min</span></>
                )}
              </div>
              <div className="text-[11px] text-gray-500 font-medium">{t('sidebar.estTime')}</div>
            </div>
          </div>

          {newDistanceKm !== undefined && repeatedDistanceKm !== undefined && (
            <div className="text-center text-xs font-semibold text-[#4a6b46] bg-[#4a6b46]/10 rounded-lg py-1 px-2">
              {t('sidebar.newVsRepeated', {
                newKm: newDistanceKm.toFixed(2),
                repeatKm: repeatedDistanceKm.toFixed(2),
              })}
            </div>
          )}

          {!isSharedView && onSportChange && (
            <div
              role="group"
              aria-label={t('sidebar.switchSport')}
              className="grid grid-cols-2 gap-1 p-1 bg-gray-100 rounded-xl border border-gray-200/70 mt-1"
            >
              <button
                type="button"
                id="switch-sport-bike"
                aria-pressed={sportMode === 'bike'}
                onClick={() => onSportChange('bike')}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  sportMode === 'bike'
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                <BikeIcon size={15} />
                {t('sidebar.sport.bike')}
              </button>
              <button
                type="button"
                id="switch-sport-walk"
                aria-pressed={sportMode === 'walk'}
                onClick={() => onSportChange('walk')}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  sportMode === 'walk'
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                <WalkIcon size={15} />
                {t('sidebar.sport.walk')}
              </button>
            </div>
          )}

          {/* Live Route Tweaks Drawer */}
          {!isSharedView && onTweakRegenerate && (
            <div className="border border-gray-200/80 rounded-2xl bg-white overflow-hidden">
              <button
                type="button"
                id="toggle-tune-route-btn"
                onClick={() => setIsTuneOpen((v) => !v)}
                className="w-full px-3 py-2 flex items-center justify-between text-xs font-bold text-gray-700 hover:bg-gray-50 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <SettingsIcon size={14} className="text-[#4a6b46]" />
                  {t('sidebar.tune.title')}
                </span>
                <ChevronDownIcon
                  size={14}
                  className={`text-gray-400 transition-transform ${isTuneOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {isTuneOpen && (
                <div className="px-3 pb-3 pt-1 border-t border-gray-100 flex flex-col gap-3 text-xs">
                  {/* Avoid Completed Streets */}
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="font-semibold text-gray-700">
                      {t('preferences.avoidCompleted')}
                    </span>
                    <div className="relative shrink-0">
                      <input
                        id="preview-avoid-completed"
                        type="checkbox"
                        className="sr-only"
                        checked={avoidCompleted}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setAvoidCompleted(next);
                          onTweakRegenerate({ avoidCompleted: next });
                        }}
                      />
                      <div
                        className={`block w-9 h-5 rounded-full transition-colors ${
                          avoidCompleted ? 'bg-[#4a6b46]' : 'bg-gray-300'
                        }`}
                      />
                      <div
                        className={`absolute left-0.5 top-0.5 bg-white w-4 h-4 rounded-full transition-transform ${
                          avoidCompleted ? 'translate-x-4' : ''
                        }`}
                      />
                    </div>
                  </label>

                  {/* Close Loop / Return to Start */}
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="font-semibold text-gray-700">
                      {t('sidebar.tune.closeLoop')}
                    </span>
                    <div className="relative shrink-0">
                      <input
                        id="preview-close-loop"
                        type="checkbox"
                        className="sr-only"
                        checked={closeLoop}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setCloseLoop(next);
                          onTweakRegenerate({ closeLoop: next });
                        }}
                      />
                      <div
                        className={`block w-9 h-5 rounded-full transition-colors ${
                          closeLoop ? 'bg-[#4a6b46]' : 'bg-gray-300'
                        }`}
                      />
                      <div
                        className={`absolute left-0.5 top-0.5 bg-white w-4 h-4 rounded-full transition-transform ${
                          closeLoop ? 'translate-x-4' : ''
                        }`}
                      />
                    </div>
                  </label>

                  {/* Buffer Meters */}
                  <div className="flex flex-col gap-1">
                    <div className="flex justify-between font-semibold text-gray-700">
                      <span>{t('preferences.routeBuffer')}</span>
                      <span className="text-[#4a6b46] tabular-nums">
                        {bufferMeters}{t('preferences.meters')}
                      </span>
                    </div>
                    <input
                      id="preview-buffer-slider"
                      type="range"
                      min="0"
                      max="100"
                      step="5"
                      value={bufferMeters}
                      onChange={(e) => setBufferMeters(parseInt(e.target.value, 10))}
                      onPointerUp={(e) =>
                        onTweakRegenerate({
                          bufferMeters: parseInt((e.target as HTMLInputElement).value, 10),
                        })
                      }
                      onKeyUp={(e) =>
                        onTweakRegenerate({
                          bufferMeters: parseInt((e.target as HTMLInputElement).value, 10),
                        })
                      }
                      className="w-full accent-[#4a6b46] cursor-pointer"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div
        id="actions-footer"
        className={`${
          isMobileExpanded ? 'flex' : 'hidden md:flex'
        } shrink-0 flex-col gap-2.5 md:gap-3 p-3 md:p-5 bg-white md:bg-[#f8f7f5] border-t border-gray-100`}
      >
        <Button
          id="follow-live-btn"
          type="button"
          onClick={handleFollowLive}
          variant="primary"
          size="md"
          fullWidth
          className="bg-blue-600 hover:bg-blue-700 text-white text-sm shadow-sm"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="3 11 22 2 13 21 11 13 3 11" />
          </svg>
          {t('live.followRoute')}
        </Button>

        <div className="grid grid-cols-2 gap-2">
          <Button
            id="preview-btn"
            onClick={() => {
              posthog.capture('route_preview_toggled', {
                action: isPreviewing ? 'stopped' : 'started',
                sport_mode: sportMode,
                distance_km: currentDistanceKm,
              });
              onPreviewToggle();
            }}
            variant="secondary"
            size="md"
            className={isSharedView ? 'col-span-1' : 'col-span-2'}
          >
            {isPreviewing ? (
              <>
                <StopCircleIcon className="w-5 h-5 mr-1" />
                {t('sidebar.actions.stop')}
              </>
            ) : (
              <>
                <PlayCircleIcon className="w-5 h-5 mr-1" />
                {t('sidebar.actions.preview')}
              </>
            )}
          </Button>

          <ExportGpxButton
            path={currentPathData}
            className="col-span-1 text-sm"
          />

          {!isSharedView && (
            <Button
              id="share-btn"
              onClick={handleShare}
              variant="primary"
              size="sm"
              className="col-span-1 text-sm shadow-md"
            >
              <ShareIcon size={16} />
              {t('sidebar.actions.share')}
            </Button>
          )}
        </div>

        {isSharedView && (
          <div id="shared-notice" className={isSharedView ? "block" : "hidden"}>
            <p className="text-sm font-medium text-gray-700">{t('sidebar.sharedNotice.text')} <Link to="/" className="text-[#4a6b46] hover:underline font-bold">{t('sidebar.sharedNotice.link')}</Link>.</p>
          </div>
        )}
      </div>
    </aside>
  );
};
