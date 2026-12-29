import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { MapContainer } from '../components/MapContainer';
import { MobileBottomNav } from '../components/MobileBottomNav';
import { BikeIcon, DownloadIcon, WalkIcon, XIcon } from '../components/icons';
import { useAppStore } from '../store/useAppStore';
import { useLiveExplore } from '../hooks/useLiveExplore';
import { exportRecordedGpx, extractTurnWaypoints } from '../utils/gpxExport';
import { computeLiveNavStatus, formatCueDistance, speakTurnCue } from '../utils/liveNavigation';
import {
  activitiesToFeatureCollection,
  simplifyCoordinates,
  type LocalActivity,
} from '../utils/activityParser';
import {
  clearActiveLiveSession,
  loadActiveLiveSession,
  loadPendingActivities,
  loadStoredActivities,
  mergeCloudAndPendingActivities,
  savePendingActivity,
  syncPendingActivitiesToCloud,
} from '../utils/activityStorage';
import { fetchCloudActivities, fetchCurrentUser } from '../api/auth';

function cueGlyph(name: string, type: string): string {
  if (type === 'Finish') return '⚑';
  const lower = name.toLowerCase();
  if (lower.includes('u-turn')) return '↶';
  if (lower.includes('left')) return '↰';
  if (lower.includes('right')) return '↱';
  return '↑';
}

function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export const LiveExplore: React.FC = () => {
  const { t, i18n } = useTranslation();
  const user = useAppStore((state) => state.user);
  const setUser = useAppStore((state) => state.setUser);
  const sportMode = useAppStore((state) => state.sportMode);
  const liveExplore = useAppStore((state) => state.liveExplore);
  const setLiveExplore = useAppStore((state) => state.setLiveExplore);
  const livePaused = useAppStore((state) => state.livePaused);
  const setLivePaused = useAppStore((state) => state.setLivePaused);
  const liveTrail = useAppStore((state) => state.liveTrail);
  const liveStartedAt = useAppStore((state) => state.liveStartedAt);
  const liveDistanceKm = useAppStore((state) => state.liveDistanceKm);
  const restoreLiveSession = useAppStore((state) => state.restoreLiveSession);
  const clearLiveSession = useAppStore((state) => state.clearLiveSession);
  const fogMode = useAppStore((state) => state.fogMode);
  const setFogMode = useAppStore((state) => state.setFogMode);
  const voiceGuidance = useAppStore((state) => state.voiceGuidance);
  const setVoiceGuidance = useAppStore((state) => state.setVoiceGuidance);
  const pendingSyncCount = useAppStore((state) => state.pendingSyncCount);
  const setPendingSyncCount = useAppStore((state) => state.setPendingSyncCount);
  const activeLiveRoute = useAppStore((state) => state.activeLiveRoute);
  const setActiveLiveRoute = useAppStore((state) => state.setActiveLiveRoute);

  const [activitiesList, setActivitiesList] = useState<LocalActivity[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isFinishSheetOpen, setIsFinishSheetOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveSport, setSaveSport] = useState<'bike' | 'walk'>(sportMode);
  const [isSaving, setIsSaving] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const lastProgressIdxRef = useRef<number | undefined>(undefined);
  const announcedCuesRef = useRef<Set<string>>(new Set());

  // Drive the single shared GPS + Wake Lock + IndexedDB checkpointing session
  const { position: livePosition } = useLiveExplore(liveExplore, true);

  const stravaPaths = useMemo(
    () => (activitiesList.length > 0 ? activitiesToFeatureCollection(activitiesList) : null),
    [activitiesList],
  );

  // Reset monotonic progress when active route changes
  useEffect(() => {
    lastProgressIdxRef.current = undefined;
    announcedCuesRef.current.clear();
  }, [activeLiveRoute]);

  // Recover any crash-checkpointed live session from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    void loadActiveLiveSession().then((saved) => {
      if (cancelled || !saved || saved.points.length < 2) return;
      if (useAppStore.getState().liveTrail.length === 0) {
        restoreLiveSession(saved.startedAt, saved.points);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [restoreLiveSession]);

  // Load synced + local pending activities (works 100% offline) & auto-sync when online
  useEffect(() => {
    let cancelled = false;
    const loadAndSync = async () => {
      try {
        const local = await loadStoredActivities();
        const pending = await loadPendingActivities();
        if (!cancelled) setPendingSyncCount(pending.length);

        let activeUser = user;
        if (!activeUser && navigator.onLine !== false) {
          activeUser = await fetchCurrentUser().catch(() => null);
          if (activeUser && !cancelled) setUser(activeUser);
        }

        if (activeUser && navigator.onLine !== false) {
          if (pending.length > 0) {
            const { remainingCount } = await syncPendingActivitiesToCloud();
            if (!cancelled) setPendingSyncCount(remainingCount);
          }
          const cloud = await fetchCloudActivities().catch(() => local);
          const stillPending = await loadPendingActivities();
          const merged = mergeCloudAndPendingActivities(cloud, stillPending);
          if (!cancelled) {
            setPendingSyncCount(stillPending.length);
            setActivitiesList(merged);
          }
        } else if (!cancelled) {
          setActivitiesList(local);
        }
      } catch {
        // Offline fallback already handled
      }
    };

    void loadAndSync();
    const handleOnline = () => {
      void loadAndSync();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
  }, [user, setUser, setPendingSyncCount]);

  // Elapsed timer while actively recording
  useEffect(() => {
    if (!liveExplore || livePaused) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [liveExplore, livePaused]);

  const routeCues = useMemo(
    () => (activeLiveRoute ? extractTurnWaypoints(activeLiveRoute.path) : []),
    [activeLiveRoute],
  );

  const [lastProgressIdx, setLastProgressIdx] = useState(0);

  const navStatus = useMemo(() => {
    if (!activeLiveRoute || !livePosition) return null;
    return computeLiveNavStatus(livePosition, activeLiveRoute.path, routeCues, lastProgressIdx);
  }, [activeLiveRoute, livePosition, routeCues, lastProgressIdx]);

  useEffect(() => {
    if (navStatus && navStatus.snappedIdx !== lastProgressIdx) {
      lastProgressIdxRef.current = navStatus.snappedIdx;
      queueMicrotask(() => setLastProgressIdx(navStatus.snappedIdx));
    }
  }, [navStatus, lastProgressIdx]);

  // Offline voice & haptic turn-by-turn announcements
  useEffect(() => {
    if (!voiceGuidance || !liveExplore || livePaused || !navStatus?.nextCue) return;
    const { cueIndex, name, distanceMeters } = navStatus.nextCue;

    if (distanceMeters <= 20) {
      const key = `${cueIndex}:now`;
      if (!announcedCuesRef.current.has(key)) {
        announcedCuesRef.current.add(key);
        speakTurnCue(name, i18n.language || 'en-US');
      }
    } else if (distanceMeters <= 65) {
      const key = `${cueIndex}:approach`;
      if (!announcedCuesRef.current.has(key)) {
        announcedCuesRef.current.add(key);
        speakTurnCue(
          t('live.voiceInDistance', {
            distance: formatCueDistance(distanceMeters),
            cue: name,
          }),
          i18n.language || 'en-US',
        );
      }
    }
  }, [voiceGuidance, liveExplore, livePaused, navStatus, i18n.language, t]);

  // Enable Fog of War automatically on /live; pause GPS watch on unmount
  useEffect(() => {
    setFogMode(true);
    return () => {
      setLiveExplore(false);
    };
  }, [setFogMode, setLiveExplore]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => setToastMessage(null), 4500);
  };

  const handleStartLive = () => {
    setFogMode(true);
    setLivePaused(false);
    setIsFinishSheetOpen(false);
    setLiveExplore(true);
  };

  const handleRequestStop = () => {
    setLivePaused(true);
    const dateStr = new Date().toLocaleDateString(i18n.language || 'en-US', {
      month: 'short',
      day: 'numeric',
    });
    setSaveTitle(activeLiveRoute?.name || t('live.defaultActivityName', { date: dateStr }));
    setSaveSport(sportMode);
    setIsFinishSheetOpen(true);
  };

  const handleCancelStop = () => {
    setIsFinishSheetOpen(false);
    if (liveExplore) {
      setLivePaused(false);
    }
  };

  const handleDiscardSession = async () => {
    setIsFinishSheetOpen(false);
    clearLiveSession();
    setElapsedSec(0);
    await clearActiveLiveSession().catch(() => {});
  };

  const handleSaveActivity = async () => {
    if (liveTrail.length < 2 || isSaving) return;
    setIsSaving(true);
    try {
      const rawCoords: [number, number][] = liveTrail.map((p) => [p.lng, p.lat]);
      const simplified = simplifyCoordinates(rawCoords);
      const nowIso = new Date().toISOString();
      const activity: LocalActivity = {
        id: `live-${Date.now()}`,
        name: saveTitle.trim() || t('live.defaultActivityName', { date: nowIso.slice(0, 10) }),
        sport: saveSport,
        coordinates: simplified,
        importedAt: liveStartedAt || nowIso,
        syncStatus: 'pending',
      };

      // 1. Always save locally first (100% offline-first)
      await savePendingActivity(activity);
      await clearActiveLiveSession().catch(() => {});

      // 2. Immediately merge into active map so Fog of War stays permanently cleared
      setActivitiesList((prev) => [activity, ...prev]);
      clearLiveSession();
      setElapsedSec(0);
      setIsFinishSheetOpen(false);

      // 3. Attempt immediate cloud sync when signed in & online
      if (user && navigator.onLine !== false) {
        const { syncedCount, remainingCount } = await syncPendingActivitiesToCloud();
        setPendingSyncCount(remainingCount);
        if (syncedCount > 0) {
          showToast(t('live.savedAndSynced'));
        } else {
          showToast(t('live.savedOffline'));
        }
      } else {
        const pending = await loadPendingActivities();
        setPendingSyncCount(pending.length);
        showToast(t('live.savedOffline'));
      }
    } finally {
      setIsSaving(false);
    }
  };

  const hasUnsavedTrail = !liveExplore && liveTrail.length >= 2 && !isFinishSheetOpen;
  const showBottomNav = !liveExplore && !isFinishSheetOpen;

  // Average pace (min/km for walk) or speed (km/h for bike)
  const paceOrSpeedLabel = useMemo(() => {
    if (liveDistanceKm < 0.02 || elapsedSec < 5) return '—';
    if (saveSport === 'bike') {
      const kmh = liveDistanceKm / (elapsedSec / 3600);
      return `${kmh.toFixed(1)} km/h`;
    }
    const minPerKm = elapsedSec / 60 / liveDistanceKm;
    const mins = Math.floor(minPerKm);
    const secs = Math.round((minPerKm - mins) * 60);
    return `${mins}:${String(secs).padStart(2, '0')} /km`;
  }, [liveDistanceKm, elapsedSec, saveSport]);

  return (
    <div className="live-explore-page flex-1 relative w-full h-full bg-gray-200 overflow-hidden">
      <MapContainer
        onPolygonDrawn={() => {}}
        onPolygonDeleted={() => {}}
        setGlobalLoader={() => {}}
        currentPolylineData={activeLiveRoute?.path || []}
        timelineDistanceKm={liveExplore && navStatus ? navStatus.progressKm : null}
        isSharedView={true}
        isDoneMode={Boolean(activeLiveRoute)}
        stravaPaths={stravaPaths}
        showStravaPaths={true}
        locateButtonClassName={
          showBottomNav
            ? 'bottom-[calc(11.25rem+env(safe-area-inset-bottom))] right-3 md:bottom-8 md:right-3'
            : 'bottom-[calc(10rem+env(safe-area-inset-bottom))] right-3 md:bottom-8 md:right-3'
        }
      />

      {/* Minimal Floating Top Bar (Safe-Area Aware, ≥44px touch targets) */}
      <div className="fixed top-[calc(env(safe-area-inset-top)+12px)] inset-x-3 z-[1003] flex items-center justify-between gap-2 pointer-events-none">
        <Link
          to="/"
          id="live-exit-btn"
          aria-label={t('nav.planner')}
          className={`${
            showBottomNav ? 'hidden md:flex' : 'flex'
          } pointer-events-auto min-h-[44px] items-center gap-1.5 bg-white/95 hover:bg-white text-gray-800 backdrop-blur-md shadow-lg border border-gray-200/80 rounded-full px-4 text-sm font-extrabold transition-colors`}
        >
          <svg
            width="16"
            height="16"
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

        <div className="flex items-center gap-2 pointer-events-auto">
          {activeLiveRoute && (
            <button
              type="button"
              onClick={() => setVoiceGuidance(!voiceGuidance)}
              aria-pressed={voiceGuidance}
              aria-label={t('live.voiceToggle')}
              title={t('live.voiceToggle')}
              className={`min-h-[44px] w-11 rounded-full backdrop-blur-md shadow-lg border flex items-center justify-center transition-colors cursor-pointer ${
                voiceGuidance
                  ? 'bg-gray-900 text-white border-gray-900'
                  : 'bg-white/95 text-gray-500 border-gray-200/80'
              }`}
            >
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                {voiceGuidance ? (
                  <>
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                  </>
                ) : (
                  <>
                    <line x1="23" y1="9" x2="17" y2="15" />
                    <line x1="17" y1="9" x2="23" y2="15" />
                  </>
                )}
              </svg>
            </button>
          )}

          <button
            type="button"
            onClick={() => setFogMode(!fogMode)}
            aria-pressed={fogMode}
            aria-label={t('activities.fogOfWar')}
            className={`min-h-[44px] px-3.5 rounded-full backdrop-blur-md shadow-lg border text-xs font-extrabold flex items-center gap-1.5 transition-colors cursor-pointer ${
              fogMode
                ? 'bg-[#4a6b46] text-white border-[#4a6b46]'
                : 'bg-white/95 text-gray-700 border-gray-200/80'
            }`}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
            </svg>
            <span>{t('activities.fogOfWar')}</span>
          </button>
        </div>
      </div>

      {/* Turn-by-Turn Live Navigation Banner (when following a generated route) */}
      {activeLiveRoute && (
        <div
          id="live-nav-banner"
          className="fixed top-[calc(env(safe-area-inset-top)+66px)] md:top-4 left-1/2 -translate-x-1/2 z-[1002] w-[92%] max-w-md pointer-events-auto"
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
                      {navStatus.followingCue
                        ? `${t('live.then')} ${navStatus.followingCue.name} · `
                        : ''}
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
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <XIcon size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Save / Sync Status Toast */}
      {toastMessage && (
        <div
          role="status"
          className="fixed top-[calc(max(12px,env(safe-area-inset-top))+120px)] left-1/2 -translate-x-1/2 z-[1005] bg-gray-900/95 text-white px-4 py-2.5 rounded-full shadow-2xl text-xs font-bold border border-white/15 whitespace-nowrap"
        >
          {toastMessage}
        </div>
      )}

      {/* Finish & Save Confirmation Modal with Route Summary */}
      {isFinishSheetOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="live-finish-title"
          className="fixed inset-0 z-[1005] bg-black/45 backdrop-blur-xs flex items-end md:items-center justify-center p-3 pb-[max(16px,env(safe-area-inset-bottom))] pointer-events-auto"
        >
          <div className="w-full max-w-md bg-white shadow-2xl border border-gray-200/80 rounded-3xl p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 id="live-finish-title" className="text-lg font-extrabold text-gray-900">
                {t('live.finishConfirmTitle')}
              </h2>
              <p className="text-xs text-gray-500">{t('live.finishConfirmSubtitle')}</p>
            </div>

            {/* Activity Summary Grid */}
            <div className="grid grid-cols-3 gap-2 bg-[#f8f7f5] p-3 rounded-2xl border border-gray-200/70 text-center">
              <div className="flex flex-col">
                <span className="text-base font-extrabold text-gray-900 tabular-nums">
                  {liveDistanceKm.toFixed(2)}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                  {t('live.summaryDistance')}
                </span>
              </div>
              <div className="flex flex-col border-x border-gray-200/80">
                <span className="text-base font-extrabold text-gray-900 tabular-nums">
                  {formatDuration(elapsedSec)}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                  {t('live.summaryDuration')}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="text-base font-extrabold text-[#4a6b46] tabular-nums">
                  {paceOrSpeedLabel}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                  {saveSport === 'bike' ? t('live.summarySpeed') : t('live.summaryPace')}
                </span>
              </div>
            </div>

            {liveTrail.length < 2 && (
              <p className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                {t('live.tooShortToSave')}
              </p>
            )}

            <input
              type="text"
              value={saveTitle}
              onChange={(e) => setSaveTitle(e.target.value)}
              placeholder={t('live.activityNamePlaceholder')}
              className="w-full h-11 px-3.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#4a6b46]"
            />

            <div className="grid grid-cols-2 gap-1.5 p-1 bg-gray-100 rounded-xl">
              <button
                type="button"
                onClick={() => setSaveSport('walk')}
                className={`h-10 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  saveSport === 'walk' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500'
                }`}
              >
                <WalkIcon size={16} />
                {t('sidebar.sport.walk')}
              </button>
              <button
                type="button"
                onClick={() => setSaveSport('bike')}
                className={`h-10 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  saveSport === 'bike' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500'
                }`}
              >
                <BikeIcon size={16} />
                {t('sidebar.sport.bike')}
              </button>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                id="live-save-activity-btn"
                onClick={handleSaveActivity}
                disabled={isSaving || liveTrail.length < 2}
                className="w-full h-11 rounded-xl bg-[#4a6b46] hover:bg-[#3d593a] text-white text-sm font-extrabold shadow-xs cursor-pointer disabled:opacity-50"
              >
                {isSaving ? t('live.saving') : t('live.saveActivity')}
              </button>

              <button
                type="button"
                id="live-export-gpx-btn"
                onClick={() =>
                  void exportRecordedGpx(liveTrail, {
                    name:
                      saveTitle.trim() ||
                      t('live.defaultActivityName', {
                        date: new Date().toISOString().slice(0, 10),
                      }),
                    sport: saveSport,
                    startedAt: liveStartedAt || undefined,
                  })
                }
                disabled={isSaving || liveTrail.length < 2}
                className="w-full h-11 rounded-xl bg-gray-50 hover:bg-gray-100 border border-gray-200 text-gray-800 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <DownloadIcon size={16} />
                <span>{t('live.exportGpx')}</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCancelStop}
                  disabled={isSaving}
                  className="h-11 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-sm font-bold cursor-pointer"
                >
                  {t('draw.cancel')}
                </button>
                <button
                  type="button"
                  onClick={handleDiscardSession}
                  disabled={isSaving}
                  className="h-11 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-sm font-bold cursor-pointer"
                >
                  {t('live.discard')}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Standalone Live GPS Bottom HUD */
        <div
          className={`fixed ${
            showBottomNav
              ? 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))]'
              : 'bottom-[max(16px,env(safe-area-inset-bottom))]'
          } md:bottom-6 left-1/2 -translate-x-1/2 z-[1002] w-[92%] max-w-md pointer-events-auto`}
        >
          <div className="bg-white/95 backdrop-blur-md shadow-2xl border border-gray-200/80 rounded-3xl p-3.5 md:p-4 flex flex-col gap-2.5">
            {liveExplore ? (
              <>
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        livePaused ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'
                      }`}
                    />
                    <span className="text-xs font-extrabold uppercase tracking-wider text-gray-500">
                      {livePaused ? t('live.paused') : t('live.recording')}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-sm font-extrabold text-gray-900 tabular-nums">
                    <span>{liveDistanceKm.toFixed(2)} km</span>
                    <span className="text-gray-300">|</span>
                    <span>{formatDuration(elapsedSec)}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setLivePaused(!livePaused)}
                    className="h-11 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-sm font-extrabold cursor-pointer"
                  >
                    {livePaused ? t('live.resume') : t('live.pause')}
                  </button>
                  <button
                    type="button"
                    id="live-explore-toggle-btn"
                    onClick={handleRequestStop}
                    className="h-11 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-extrabold shadow-xs cursor-pointer"
                  >
                    {t('sidebar.actions.stop')}
                  </button>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-3 h-3 rounded-full shrink-0 bg-red-500/80" />
                  <div className="flex flex-col min-w-0">
                    <span className="text-sm font-extrabold text-gray-900 truncate">
                      {hasUnsavedTrail ? t('live.recoverSession') : t('activities.liveExplore')}
                    </span>
                    <span className="text-[11px] text-gray-500 truncate">
                      {hasUnsavedTrail
                        ? `${liveDistanceKm.toFixed(2)} km · ${t('live.unsavedWalkHint')}`
                        : pendingSyncCount > 0
                          ? t('live.pendingSyncCount', { count: pendingSyncCount })
                          : t('live.recordOfflineHint')}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {hasUnsavedTrail && (
                    <button
                      type="button"
                      onClick={handleRequestStop}
                      className="h-11 px-3.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-extrabold cursor-pointer"
                    >
                      {t('live.saveShort')}
                    </button>
                  )}
                  <button
                    type="button"
                    id="live-explore-toggle-btn"
                    onClick={handleStartLive}
                    className="h-11 px-5 rounded-xl bg-[#4a6b46] hover:bg-[#3d593a] text-white text-sm font-extrabold transition-colors shrink-0 cursor-pointer shadow-xs"
                  >
                    {hasUnsavedTrail ? t('live.resume') : t('live.start')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {showBottomNav && <MobileBottomNav />}
    </div>
  );
};
