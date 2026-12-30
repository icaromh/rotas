import React, { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { TopNav } from '../components/TopNav';
import { AuthModal } from '../components/AuthModal';
import { SyncSummaryModal } from '../components/SyncSummaryModal';
import { Button } from '../components/ui/Button';
import {
  disconnectStrava,
  fetchStravaConnectUrl,
  fetchStravaStatus,
  runStravaBackfillPage,
  type StravaConnectionStatus,
} from '../api/strava';
import { BikeIcon, ChevronDownIcon, RefreshIcon, WalkIcon } from '../components/icons';
import { useAppStore } from '../store/useAppStore';
import { parseActivityFiles, type LocalActivity } from '../utils/activityParser';
import {
  clearStoredActivities,
  loadStoredActivities,
  saveStoredActivities,
} from '../utils/activityStorage';
import {
  clearCloudActivities,
  fetchCloudActivities,
  logoutUser,
  uploadCloudActivities,
} from '../api/auth';

export const Settings: React.FC = () => {
  const { t, i18n } = useTranslation();
  const user = useAppStore((state) => state.user);
  const setUser = useAppStore((state) => state.setUser);
  const sportMode = useAppStore((state) => state.sportMode);
  const setSportMode = useAppStore((state) => state.setSportMode);
  const bufferMeters = useAppStore((state) => state.bufferMeters);
  const setBufferMeters = useAppStore((state) => state.setBufferMeters);
  const safetyPreference = useAppStore((state) => state.safetyPreference);
  const setSafetyPreference = useAppStore((state) => state.setSafetyPreference);
  const avoidCompleted = useAppStore((state) => state.avoidCompleted);
  const setAvoidCompleted = useAppStore((state) => state.setAvoidCompleted);
  const closeLoop = useAppStore((state) => state.closeLoop);
  const setCloseLoop = useAppStore((state) => state.setCloseLoop);
  const fogMode = useAppStore((state) => state.fogMode);
  const setFogMode = useAppStore((state) => state.setFogMode);
  const stravaColor = useAppStore((state) => state.stravaColor);
  const setStravaColor = useAppStore((state) => state.setStravaColor);
  const stravaOpacity = useAppStore((state) => state.stravaOpacity);
  const setStravaOpacity = useAppStore((state) => state.setStravaOpacity);

  const [activities, setActivities] = useState<LocalActivity[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isConfirmingClear, setIsConfirmingClear] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [stravaStatus, setStravaStatus] = useState<StravaConnectionStatus>({ connected: false });
  const [stravaBusy, setStravaBusy] = useState(false);
  const [backfillState, setBackfillState] = useState<{
    running: boolean;
    batch: number;
    imported: number;
    error: string | null;
  }>({ running: false, batch: 0, imported: 0, error: null });
  const [syncSummaryCount, setSyncSummaryCount] = useState<number | null>(null);
  const backfillAbortRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      backfillAbortRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void fetchStravaStatus().then((st) => {
      if (!cancelled) setStravaStatus(st);
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const handleConnectStrava = async () => {
    if (stravaBusy) return;
    setStravaBusy(true);
    try {
      const url = await fetchStravaConnectUrl();
      if (!url) throw new Error('missing url');
      window.location.assign(url);
    } catch {
      setStatusMessage(t('mobile.stravaConnectError'));
    } finally {
      setStravaBusy(false);
    }
  };

  const handleDisconnectStrava = async () => {
    if (stravaBusy) return;
    if (!window.confirm(t('mobile.stravaDisconnectBody'))) return;
    setStravaBusy(true);
    try {
      const ok = await disconnectStrava();
      if (ok) {
        setStravaStatus({ connected: false });
        setStatusMessage(t('mobile.stravaDisconnectedToast'));
      }
    } finally {
      setStravaBusy(false);
    }
  };

  const handleRunBackfill = async () => {
    if (backfillState.running) return;
    backfillAbortRef.current = false;
    setBackfillState({ running: true, batch: 1, imported: 0, error: null });
    let page = 1;
    let totalImported = 0;

    try {
      while (!backfillAbortRef.current) {
        setBackfillState({ running: true, batch: page, imported: totalImported, error: null });
        const res = await runStravaBackfillPage(page, 100);
        if (backfillAbortRef.current) return;
        if (res.rateLimited) {
          setBackfillState({
            running: false,
            batch: page,
            imported: totalImported,
            error: res.error || t('mobile.stravaRateLimited'),
          });
          return;
        }
        totalImported += res.imported;
        setBackfillState({ running: true, batch: page, imported: totalImported, error: null });
        if (!res.hasMore || res.fetched === 0) break;
        page += 1;
        await new Promise((r) => setTimeout(r, 350));
      }

      if (backfillAbortRef.current) return;
      const updated = await fetchCloudActivities().catch(() => null);
      if (backfillAbortRef.current) return;
      if (updated) setActivities(updated);
      setBackfillState({ running: false, batch: page, imported: totalImported, error: null });
      if (totalImported > 0) {
        setSyncSummaryCount(totalImported);
      } else {
        setStatusMessage(t('mobile.stravaBackfillDone', { count: 0 }));
      }
    } catch (err) {
      if (backfillAbortRef.current) return;
      setBackfillState({
        running: false,
        batch: page,
        imported: totalImported,
        error: err instanceof Error ? err.message : t('mobile.stravaConnectError'),
      });
    }
  };

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const list = user ? await fetchCloudActivities() : await loadStoredActivities();
        if (!cancelled) setActivities(list);
      } catch {
        // ignore
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsImporting(true);
    setStatusMessage(t('activities.importing'));
    try {
      const parsed = await parseActivityFiles(files);
      if (parsed.length === 0) {
        setStatusMessage(t('activities.noTracksFound'));
      } else {
        await saveStoredActivities(parsed);
        let updated: LocalActivity[];
        if (user) {
          await uploadCloudActivities(parsed);
          updated = await fetchCloudActivities();
        } else {
          updated = await loadStoredActivities();
        }
        setActivities(updated);
        setStatusMessage(t('activities.importSuccess', { count: parsed.length }));
        setSyncSummaryCount(parsed.length);
      }
    } catch {
      setStatusMessage(t('activities.importError'));
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setTimeout(() => setStatusMessage(null), 5000);
    }
  };

  const handleClear = async () => {
    setIsConfirmingClear(false);
    await clearStoredActivities();
    if (user) {
      await clearCloudActivities();
    }
    setActivities([]);
    setStatusMessage(t('activities.cleared'));
    setTimeout(() => setStatusMessage(null), 3000);
  };

  const handleLogout = async () => {
    await logoutUser();
    setUser(null);
  };

  const languages = [
    { code: 'en-US', label: 'English', flag: '🇺🇸' },
    { code: 'pt-BR', label: 'Português', flag: '🇧🇷' },
    { code: 'es-ES', label: 'Español', flag: '🇪🇸' },
  ];

  return (
    <>
      <TopNav />
      <main className="flex-1 overflow-y-auto bg-canvas px-4 py-6 md:py-10 custom-scrollbar">
        <div className="max-w-2xl mx-auto flex flex-col gap-6 pb-24 md:pb-12">
          <div>
            <h1 className="text-2xl font-extrabold text-ink tracking-tight">
              {t('settings.title')}
            </h1>
            <p className="text-sm text-ink-secondary mt-1">{t('settings.subtitle')}</p>
          </div>

          {/* Strava Auto-Sync & Historical Backfill (Signed-In Users) */}
          {user && (
            <section className="bg-surface rounded-3xl border border-border-subtle shadow-xs p-5 md:p-6 flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-extrabold text-ink">{t('mobile.stravaTitle')}</h2>
                  <p className="text-xs text-ink-secondary mt-0.5">
                    {stravaStatus.connected
                      ? t('mobile.stravaConnectedSub')
                      : t('mobile.stravaDisconnectedSub')}
                  </p>
                </div>
                {stravaStatus.connected ? (
                  <button
                    type="button"
                    disabled={stravaBusy}
                    onClick={() => void handleDisconnectStrava()}
                    className="px-3.5 py-1.5 rounded-full bg-danger-soft text-danger hover:bg-danger/15 text-xs font-extrabold shrink-0 disabled:opacity-50 cursor-pointer"
                  >
                    {t('mobile.stravaDisconnectBtn')}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={stravaBusy}
                    onClick={() => void handleConnectStrava()}
                    className="px-4 py-1.5 rounded-full bg-[#FC4C02] hover:bg-[#e04400] text-white text-xs font-extrabold shrink-0 disabled:opacity-50 cursor-pointer"
                  >
                    {t('mobile.stravaConnectBtn')}
                  </button>
                )}
              </div>

              {stravaStatus.connected && (
                <div className="pt-3 border-t border-border-subtle flex flex-col gap-2">
                  {backfillState.running ? (
                    <div className="flex items-center justify-between gap-3 bg-canvas rounded-2xl p-3 border border-border-subtle">
                      <span className="text-xs font-semibold text-ink">
                        {t('mobile.stravaBackfillProgress', {
                          imported: backfillState.imported,
                          batch: backfillState.batch,
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          backfillAbortRef.current = true;
                          setBackfillState((prev) => ({ ...prev, running: false }));
                        }}
                        className="px-3 py-1 rounded-full bg-surface-muted hover:bg-border-subtle text-ink text-xs font-bold shrink-0 cursor-pointer"
                      >
                        {t('draw.cancel')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleRunBackfill()}
                      className="self-start px-4 py-2 rounded-full bg-surface-muted hover:bg-border-subtle text-ink text-xs font-extrabold transition-colors cursor-pointer"
                    >
                      {t('mobile.stravaBackfillBtn')}
                    </button>
                  )}
                  {backfillState.error && (
                    <p className="text-xs font-semibold text-danger">{backfillState.error}</p>
                  )}
                </div>
              )}
            </section>
          )}

          {/* 1. Routing Defaults */}
          <section className="bg-white rounded-3xl border border-gray-200/80 shadow-xs p-5 md:p-6 flex flex-col gap-5">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-gray-500">
              {t('settings.routingSection')}
            </h2>

            {/* Default Sport */}
            <div className="flex items-center justify-between gap-4">
              <span className="text-sm font-bold text-gray-800">
                {t('preferences.sport.title')}
              </span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-gray-100 rounded-xl border border-gray-200/70">
                <button
                  type="button"
                  onClick={() => setSportMode('bike')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    sportMode === 'bike' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500'
                  }`}
                >
                  <BikeIcon size={14} />
                  {t('preferences.sport.cycling')}
                </button>
                <button
                  type="button"
                  onClick={() => setSportMode('walk')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    sportMode === 'walk' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500'
                  }`}
                >
                  <WalkIcon size={14} />
                  {t('preferences.sport.walking')}
                </button>
              </div>
            </div>

            {/* Polygon Expansion */}
            <div className="flex flex-col gap-2 pt-3 border-t border-gray-100">
              <label className="text-sm font-bold text-gray-800 flex justify-between">
                {t('preferences.routeBuffer')}
                <span className="text-[#4a6b46] tabular-nums">
                  {bufferMeters}
                  {t('preferences.meters')}
                </span>
              </label>
              <p className="text-xs text-gray-500">{t('preferences.bufferHelp')}</p>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={bufferMeters}
                onChange={(e) => setBufferMeters(parseInt(e.target.value, 10))}
                className="w-full accent-[#4a6b46] cursor-pointer"
              />
            </div>

            {/* Cycling Preference */}
            {sportMode !== 'walk' && (
              <div className="flex flex-col gap-2 pt-3 border-t border-gray-100">
                <label className="text-sm font-bold text-gray-800">
                  {t('preferences.safety.title')}
                </label>
                <p className="text-xs text-gray-500">{t('preferences.safety.help')}</p>
                <div className="relative bg-gray-50 rounded-xl border border-gray-200">
                  <select
                    value={safetyPreference}
                    onChange={(e) => setSafetyPreference(e.target.value as any)}
                    className="appearance-none bg-transparent w-full text-sm font-medium text-gray-800 py-2.5 pl-3 pr-8 cursor-pointer outline-none"
                  >
                    <option value="any">{t('preferences.safety.any')}</option>
                    <option value="safe">{t('preferences.safety.balanced')}</option>
                    <option value="strict">{t('preferences.safety.strict')}</option>
                  </select>
                  <ChevronDownIcon className="w-4 h-4 text-gray-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>
            )}

            {/* Avoid Completed Streets */}
            <div className="flex items-start justify-between gap-4 pt-3 border-t border-gray-100">
              <div className="flex flex-col gap-0.5">
                <label
                  htmlFor="settings-avoid-completed"
                  className="text-sm font-bold text-gray-800 cursor-pointer"
                >
                  {t('preferences.avoidCompleted')}
                </label>
                <p className="text-xs text-gray-500">{t('preferences.avoidCompletedHelp')}</p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                <input
                  id="settings-avoid-completed"
                  type="checkbox"
                  className="sr-only peer"
                  checked={avoidCompleted}
                  onChange={(e) => setAvoidCompleted(e.target.checked)}
                />
                <div className="w-11 h-6 bg-gray-200 rounded-full peer peer-checked:bg-[#4a6b46] transition-colors" />
                <div className="absolute left-0.5 top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform peer-checked:translate-x-5" />
              </label>
            </div>

            {/* Close Loop */}
            <div className="flex items-start justify-between gap-4 pt-3 border-t border-gray-100">
              <div className="flex flex-col gap-0.5">
                <label
                  htmlFor="settings-close-loop"
                  className="text-sm font-bold text-gray-800 cursor-pointer"
                >
                  {t('sidebar.tune.closeLoop')}
                </label>
                <p className="text-xs text-gray-500">{t('sidebar.tune.closeLoopHelp')}</p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                <input
                  id="settings-close-loop"
                  type="checkbox"
                  className="sr-only peer"
                  checked={closeLoop}
                  onChange={(e) => setCloseLoop(e.target.checked)}
                />
                <div className="w-11 h-6 bg-gray-200 rounded-full peer peer-checked:bg-[#4a6b46] transition-colors" />
                <div className="absolute left-0.5 top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform peer-checked:translate-x-5" />
              </label>
            </div>
          </section>

          {/* 2. Activities & Map Overlay */}
          <section className="bg-white rounded-3xl border border-gray-200/80 shadow-xs p-5 md:p-6 flex flex-col gap-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-gray-500">
                {t('settings.activitiesSection')}
              </h2>
              {activities.length > 0 && (
                <span className="text-xs font-bold text-[#4a6b46] bg-[#4a6b46]/10 px-2.5 py-0.5 rounded-full">
                  {t('activities.storedCount', { count: activities.length })}
                </span>
              )}
            </div>

            {/* Account Sync */}
            <div className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl bg-gray-50 border border-gray-100 text-xs">
              {user ? (
                <>
                  <div className="flex flex-col min-w-0">
                    {user.name && (
                      <span className="font-bold text-gray-800 truncate">{user.name}</span>
                    )}
                    <span className="text-gray-500 truncate">{user.email}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="text-red-600 hover:underline font-bold shrink-0 cursor-pointer"
                  >
                    {t('auth.signOut')}
                  </button>
                </>
              ) : (
                <>
                  <span className="text-gray-600">{t('auth.guestNotice')}</span>
                  <button
                    type="button"
                    onClick={() => setIsAuthOpen(true)}
                    className="text-[#4a6b46] hover:underline font-bold shrink-0 cursor-pointer"
                  >
                    {t('auth.signInShort')}
                  </button>
                </>
              )}
            </div>

            {/* Import Activities */}
            <div className="flex flex-col gap-2">
              <p className="text-xs text-gray-500 leading-relaxed">{t('activities.description')}</p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".gpx,.tcx,.geojson,.json,.zip,.gz"
                onChange={handleFileChange}
                className="hidden"
              />
              <Button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isImporting}
                variant="primary"
                size="md"
                className="w-full justify-center bg-[#4a6b46] hover:bg-[#3d593a] text-white text-xs md:text-sm"
              >
                {isImporting ? t('activities.importing') : t('activities.importButton')}
              </Button>
              {statusMessage && (
                <div className="p-2.5 bg-gray-50 rounded-xl text-xs text-center border border-gray-100 text-gray-700 font-medium">
                  {statusMessage}
                </div>
              )}
            </div>

            {/* Fog of War + Track Style */}
            <div className="flex items-start justify-between gap-4 pt-3 border-t border-gray-100">
              <div className="flex flex-col gap-0.5">
                <label
                  htmlFor="settings-fog-mode"
                  className="text-sm font-bold text-gray-800 cursor-pointer"
                >
                  {t('activities.fogOfWar')}
                </label>
                <p className="text-xs text-gray-500">{t('activities.fogOfWarHelp')}</p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                <input
                  id="settings-fog-mode"
                  type="checkbox"
                  className="sr-only peer"
                  checked={fogMode}
                  onChange={(e) => setFogMode(e.target.checked)}
                />
                <div className="w-11 h-6 bg-gray-200 rounded-full peer peer-checked:bg-gray-900 transition-colors" />
                <div className="absolute left-0.5 top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform peer-checked:translate-x-5" />
              </label>
            </div>

            {!fogMode && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-gray-50 border border-gray-100 rounded-2xl">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-gray-700">{t('activities.color')}</span>
                  <div className="flex items-center gap-2">
                    {stravaColor !== '#fc4c02' && (
                      <button
                        type="button"
                        onClick={() => setStravaColor('#fc4c02')}
                        className="text-gray-400 hover:text-gray-600 cursor-pointer"
                        title={t('activities.resetColor')}
                      >
                        <RefreshIcon size={14} />
                      </button>
                    )}
                    <input
                      type="color"
                      value={stravaColor}
                      onChange={(e) => setStravaColor(e.target.value)}
                      className="w-7 h-7 p-0 border-0 rounded cursor-pointer"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-bold text-gray-700">{t('activities.opacity')}</span>
                  <input
                    type="range"
                    min="0.1"
                    max="1"
                    step="0.1"
                    value={stravaOpacity}
                    onChange={(e) => setStravaOpacity(parseFloat(e.target.value))}
                    className="w-28 accent-[#fc4c02] cursor-pointer"
                  />
                </div>
              </div>
            )}

            {/* Safe 2-step Clear All Activities */}
            {activities.length > 0 && (
              <div className="pt-3 border-t border-gray-100">
                {!isConfirmingClear ? (
                  <button
                    type="button"
                    onClick={() => setIsConfirmingClear(true)}
                    className="w-full py-2 rounded-xl text-xs font-bold text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                  >
                    {t('activities.clearAll')}
                  </button>
                ) : (
                  <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 flex flex-col gap-2.5">
                    <p className="text-xs font-semibold text-red-800 text-center">
                      {t('activities.clearConfirmPrompt', { count: activities.length })}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setIsConfirmingClear(false)}
                        className="w-full rounded-full bg-white border border-gray-200 text-gray-700 hover:bg-gray-100 text-xs font-semibold py-2 transition-colors cursor-pointer"
                      >
                        {t('draw.cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={handleClear}
                        className="w-full rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-semibold py-2 transition-colors cursor-pointer shadow-xs"
                      >
                        {t('activities.clearConfirmAction')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 3. Language & About */}
          <section className="bg-white rounded-3xl border border-gray-200/80 shadow-xs p-5 md:p-6 flex flex-col gap-5">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-gray-500">
              {t('settings.appSection')}
            </h2>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-bold text-gray-800">{t('settings.language')}</span>
              <div className="grid grid-cols-3 gap-2">
                {languages.map((lang) => {
                  const active = i18n.language === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => i18n.changeLanguage(lang.code)}
                      className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                        active
                          ? 'border-[#4a6b46] bg-[#4a6b46]/10 text-gray-900'
                          : 'border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-700'
                      }`}
                    >
                      <span>{lang.flag}</span>
                      <span>{lang.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-gray-100 flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-sm font-bold text-gray-800">{t('about.title')}</span>
                <span className="text-xs text-gray-500">{t('about.openSource')}</span>
              </div>
              <Link
                to="/about"
                className="text-xs font-bold text-[#4a6b46] hover:underline px-3 py-1.5 rounded-full bg-[#4a6b46]/10"
              >
                {t('nav.about')} →
              </Link>
            </div>
          </section>
        </div>
      </main>
      <AuthModal isOpen={isAuthOpen} onClose={() => setIsAuthOpen(false)} />
      {syncSummaryCount !== null && (
        <SyncSummaryModal count={syncSummaryCount} onClose={() => setSyncSummaryCount(null)} />
      )}
    </>
  );
};
