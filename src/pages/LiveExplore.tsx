import React, { useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { MapContainer } from '../components/MapContainer';
import { XIcon } from '../components/icons';
import { useAppStore } from '../store/useAppStore';
import { useLiveExplore } from '../hooks/useLiveExplore';
import { extractTurnWaypoints } from '../utils/gpxExport';
import { computeLiveNavStatus, formatCueDistance } from '../utils/liveNavigation';
import { activitiesToFeatureCollection } from '../utils/activityParser';
import { loadStoredActivities } from '../utils/activityStorage';
import { fetchCloudActivities, fetchCurrentUser } from '../api/auth';

function cueGlyph(name: string, type: string): string {
  if (type === 'Finish') return '⚑';
  const lower = name.toLowerCase();
  if (lower.includes('u-turn')) return '↶';
  if (lower.includes('left')) return '↰';
  if (lower.includes('right')) return '↱';
  return '↑';
}

export const LiveExplore: React.FC = () => {
  const { t } = useTranslation();
  const user = useAppStore((state) => state.user);
  const setUser = useAppStore((state) => state.setUser);
  const liveExplore = useAppStore((state) => state.liveExplore);
  const setLiveExplore = useAppStore((state) => state.setLiveExplore);
  const setFogMode = useAppStore((state) => state.setFogMode);
  const activeLiveRoute = useAppStore((state) => state.activeLiveRoute);
  const setActiveLiveRoute = useAppStore((state) => state.setActiveLiveRoute);

  const [stravaPaths, setStravaPaths] = useState<any>(null);
  const { position: livePosition } = useLiveExplore(liveExplore);

  // Load synced/local activities directly (no TopNav mounted in full-screen Live mode)
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        let activeUser = user;
        if (!activeUser) {
          activeUser = await fetchCurrentUser().catch(() => null);
          if (activeUser && !cancelled) setUser(activeUser);
        }
        const list = activeUser ? await fetchCloudActivities() : await loadStoredActivities();
        if (!cancelled && list.length > 0) {
          setStravaPaths(activitiesToFeatureCollection(list));
        }
      } catch {
        // ignore
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [user, setUser]);

  const routeCues = useMemo(
    () => (activeLiveRoute ? extractTurnWaypoints(activeLiveRoute.path) : []),
    [activeLiveRoute]
  );

  const navStatus = useMemo(() => {
    if (!activeLiveRoute || !livePosition) return null;
    return computeLiveNavStatus(livePosition, activeLiveRoute.path, routeCues);
  }, [activeLiveRoute, livePosition, routeCues]);

  // Enable Fog of War automatically on /live; clean up GPS watch on unmount
  useEffect(() => {
    setFogMode(true);
    return () => {
      setLiveExplore(false);
    };
  }, [setFogMode, setLiveExplore]);

  const handleToggleLive = () => {
    const next = !liveExplore;
    if (next) {
      setFogMode(true);
    }
    setLiveExplore(next);
  };

  return (
    <div className="flex-1 relative w-full h-full bg-gray-200 overflow-hidden">
      <MapContainer
        onPolygonDrawn={() => {}}
        onPolygonDeleted={() => {}}
        setGlobalLoader={() => {}}
        currentPolylineData={activeLiveRoute?.path || []}
        timelineDistanceKm={null}
        isSharedView={true}
        isDoneMode={Boolean(activeLiveRoute)}
        stravaPaths={stravaPaths}
        showStravaPaths={true}
      />

      {/* Minimal Floating Exit Button (100% full-screen Live experience, no navbar) */}
      <Link
        to="/"
        id="live-exit-btn"
        aria-label={t('nav.planner')}
        className="fixed top-3 left-3 z-[1003] pointer-events-auto flex items-center gap-1.5 bg-white/95 hover:bg-white text-gray-800 backdrop-blur-md shadow-lg border border-gray-200/80 rounded-full px-3 py-2 text-xs font-extrabold transition-colors"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="15 18 9 12 15 6" />
        </svg>
        <span>{t('nav.planner')}</span>
      </Link>

      {/* Turn-by-Turn Live Navigation Banner (when following a generated route) */}
      {activeLiveRoute && (
        <div
          id="live-nav-banner"
          className="fixed top-14 md:top-4 left-1/2 -translate-x-1/2 z-[1002] w-[92%] max-w-md pointer-events-auto"
        >
          <div
            className={`rounded-2xl shadow-2xl border px-4 py-3 flex items-center justify-between gap-3 backdrop-blur-md ${
              navStatus?.isOffRoute
                ? 'bg-amber-600/95 text-white border-amber-400/50'
                : 'bg-gray-900/95 text-white border-white/15'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-white/15 text-xl font-black flex items-center justify-center shrink-0">
                {navStatus?.isOffRoute
                  ? '!'
                  : navStatus?.nextCue
                    ? cueGlyph(navStatus.nextCue.name, navStatus.nextCue.type)
                    : '▶'}
              </span>
              <div className="flex flex-col min-w-0">
                {navStatus?.isOffRoute ? (
                  <>
                    <span className="text-sm font-extrabold truncate">{t('live.offRoute')}</span>
                    <span className="text-xs text-white/85 tabular-nums">
                      {formatCueDistance(navStatus.distanceToRouteMeters)} ·{' '}
                      {navStatus.remainingKm.toFixed(1)} km {t('live.left')}
                    </span>
                  </>
                ) : navStatus?.nextCue ? (
                  <>
                    <span className="text-sm font-extrabold truncate">
                      {navStatus.nextCue.name}{' '}
                      <span className="text-emerald-300 tabular-nums">
                        · {formatCueDistance(navStatus.nextCue.distanceMeters)}
                      </span>
                    </span>
                    <span className="text-xs text-gray-300 tabular-nums truncate">
                      {activeLiveRoute.name || t('sidebar.customRoute')} ·{' '}
                      {navStatus.remainingKm.toFixed(1)} km {t('live.left')}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-sm font-extrabold truncate">
                      {activeLiveRoute.name || t('sidebar.customRoute')}
                    </span>
                    <span className="text-xs text-gray-300 tabular-nums">
                      {activeLiveRoute.distanceKm.toFixed(1)} km · {t('live.waitingGps')}
                    </span>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveLiveRoute(null)}
              title={t('live.clearRoute')}
              aria-label={t('live.clearRoute')}
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <XIcon size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Standalone Live GPS Bottom HUD */}
      <div className="fixed bottom-4 md:bottom-6 left-1/2 -translate-x-1/2 z-[1002] w-[92%] max-w-sm pointer-events-auto">
        <div className="bg-white/95 backdrop-blur-md shadow-2xl border border-gray-200/80 rounded-3xl p-3.5 md:p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`w-3 h-3 rounded-full shrink-0 ${
                liveExplore ? 'bg-blue-500 animate-pulse' : 'bg-gray-300'
              }`}
            />
            <div className="flex flex-col min-w-0">
              <span className="text-sm font-extrabold text-gray-900 truncate">
                {liveExplore ? t('activities.liveExploreActive') : t('activities.liveExplore')}
              </span>
              <span className="text-[11px] text-gray-500 truncate">
                {t('activities.liveExploreHelp')}
              </span>
            </div>
          </div>

          <button
            type="button"
            id="live-explore-toggle-btn"
            onClick={handleToggleLive}
            className={`px-4 py-2 rounded-full text-xs font-extrabold transition-colors shrink-0 cursor-pointer shadow-xs ${
              liveExplore
                ? 'bg-red-600 hover:bg-red-700 text-white'
                : 'bg-[#4a6b46] hover:bg-[#3d593a] text-white'
            }`}
          >
            {liveExplore ? t('sidebar.actions.stop') : t('live.start')}
          </button>
        </div>
      </div>
    </div>
  );
};
