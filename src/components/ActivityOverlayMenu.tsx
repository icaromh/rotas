import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/Button';
import { RefreshIcon } from './icons';
import { useAppStore } from '../store/useAppStore';
import { MAP_THEME_OPTIONS } from '../utils/mapThemes';
import {
  activitiesToFeatureCollection,
  parseActivityFiles,
  type ActivityFeatureCollection,
  type LocalActivity,
} from '../utils/activityParser';
import {
  clearStoredActivities,
  loadStoredActivities,
  saveStoredActivities,
} from '../utils/activityStorage';
import {
  clearCloudActivities,
  fetchCloudActivities,
  fetchCurrentUser,
  logoutUser,
  uploadCloudActivities,
} from '../api/auth';

interface Props {
  onPathsFetched?: (paths: ActivityFeatureCollection) => void;
  showPaths?: boolean;
  setShowPaths?: (show: boolean) => void;
  onOpenAuth?: () => void;
}

export const ActivityOverlayMenu: React.FC<Props> = ({
  onPathsFetched,
  showPaths = false,
  setShowPaths,
  onOpenAuth,
}) => {
  const { t } = useTranslation();
  const user = useAppStore((state) => state.user);
  const setUser = useAppStore((state) => state.setUser);
  const [activities, setActivities] = useState<LocalActivity[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isConfirmingClear, setIsConfirmingClear] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const stravaColor = useAppStore((state) => state.stravaColor);
  const stravaOpacity = useAppStore((state) => state.stravaOpacity);
  const setStravaColor = useAppStore((state) => state.setStravaColor);
  const setStravaOpacity = useAppStore((state) => state.setStravaOpacity);
  const fogMode = useAppStore((state) => state.fogMode);
  const setFogMode = useAppStore((state) => state.setFogMode);
  const mapTheme = useAppStore((state) => state.mapTheme);
  const setMapTheme = useAppStore((state) => state.setMapTheme);
  const liveExplore = useAppStore((state) => state.liveExplore);
  const setLiveExplore = useAppStore((state) => state.setLiveExplore);

  // Check session on mount & close dropdown on outside click
  useEffect(() => {
    fetchCurrentUser()
      .then((u) => {
        if (u) setUser(u);
      })
      .catch(() => {});

    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setIsConfirmingClear(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Load activities (from cloud when signed in, or IndexedDB when guest) and auto-show on map
  useEffect(() => {
    let cancelled = false;

    const syncActivities = async () => {
      try {
        const local = await loadStoredActivities();
        if (user) {
          if (local.length > 0) {
            await uploadCloudActivities(local).catch((err) =>
              console.warn('Failed to migrate local activities to cloud:', err)
            );
          }
          const cloud = await fetchCloudActivities();
          if (cancelled) return;
          setActivities(cloud);
          if (cloud.length > 0) {
            onPathsFetched?.(activitiesToFeatureCollection(cloud));
            setShowPaths?.(true);
          }
        } else {
          if (cancelled) return;
          setActivities(local);
          if (local.length > 0) {
            onPathsFetched?.(activitiesToFeatureCollection(local));
            setShowPaths?.(true);
          }
        }
      } catch (err) {
        console.warn('Failed to load activities:', err);
      }
    };

    syncActivities();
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

        if (onPathsFetched) {
          onPathsFetched(activitiesToFeatureCollection(updated));
        }
        if (setShowPaths) {
          setShowPaths(true);
        }
      }
    } catch (err) {
      console.error('Failed to import activities:', err);
      setStatusMessage(t('activities.importError'));
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setTimeout(() => setStatusMessage(null), 5000);
    }
  };

  const handleTogglePaths = () => {
    const next = !showPaths;
    if (next) {
      onPathsFetched?.(activitiesToFeatureCollection(activities));
    }
    setShowPaths?.(next);
  };

  const handleClear = async () => {
    setIsConfirmingClear(false);
    await clearStoredActivities();
    if (user) {
      await clearCloudActivities();
    }
    setActivities([]);
    onPathsFetched?.({ type: 'FeatureCollection', features: [] });
    setShowPaths?.(false);
    setStatusMessage(t('activities.cleared'));
    setTimeout(() => setStatusMessage(null), 3000);
  };

  const handleLogout = async () => {
    await logoutUser();
    setUser(null);
    setIsOpen(false);
  };

  return (
    <div className="relative" ref={menuRef}>
      <button
        onClick={() => {
          setIsOpen((prev) => {
            if (prev) setIsConfirmingClear(false);
            return !prev;
          });
        }}
        className="flex items-center justify-center w-8 h-8 rounded-full bg-gray-200 hover:bg-gray-300 transition outline-none overflow-hidden border border-gray-300 shrink-0 relative"
        title={t('activities.title')}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={activities.length > 0 ? 'text-[#fc4c02]' : 'text-gray-600'}
        >
          <path d="M3 17l6-6 4 4 8-8" />
          <path d="M17 7h4v4" />
        </svg>
      </button>

      {isOpen && (
        <div className="absolute top-full mt-2 right-0 w-72 bg-white rounded-xl shadow-lg border border-gray-200 p-4 z-[9999] flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-gray-100 pb-2">
            <span className="font-semibold text-gray-700 text-sm">{t('activities.title')}</span>
            {activities.length > 0 && (
              <span className="text-xs font-medium text-gray-500">
                {t('activities.storedCount', { count: activities.length })}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-gray-50 border border-gray-100 text-xs">
            {user ? (
              <>
                <span className="truncate font-medium text-gray-700" title={user.email}>
                  {user.email}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="text-gray-500 hover:text-gray-800 font-bold shrink-0 cursor-pointer"
                >
                  {t('auth.signOut')}
                </button>
              </>
            ) : (
              <>
                <span className="text-gray-500">{t('auth.guestNotice')}</span>
                {onOpenAuth && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      onOpenAuth();
                    }}
                    className="text-[#4a6b46] hover:underline font-bold shrink-0 cursor-pointer"
                  >
                    {t('auth.signInShort')}
                  </button>
                )}
              </>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".gpx,.tcx,.geojson,.json,.zip,.gz"
            onChange={handleFileChange}
            className="hidden"
          />

          <div className="flex flex-col gap-2">
            <p className="text-xs text-gray-500 leading-relaxed">{t('activities.description')}</p>
            <Button
              onClick={() => fileInputRef.current?.click()}
              disabled={isImporting}
              variant="primary"
              size="sm"
              className="w-full justify-center bg-[#4a6b46] text-white hover:bg-[#3d593a]"
            >
              {isImporting ? t('activities.importing') : t('activities.importButton')}
            </Button>
            {statusMessage && (
              <div className="p-2 bg-gray-50 rounded text-xs text-center border border-gray-100 text-gray-600">
                {statusMessage}
              </div>
            )}
          </div>

          {activities.length > 0 && (
            <div className="flex flex-col gap-3 text-sm border-t border-gray-100 pt-3">
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                  {t('activities.mapOverlay')}
                </span>
                <label className="flex items-center justify-between cursor-pointer p-2 bg-gray-50 hover:bg-gray-100 rounded border border-gray-200 transition-colors">
                  <span className="font-medium text-gray-700 text-sm">
                    {t('activities.showMyPaths')}
                  </span>
                  <div className="relative">
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={showPaths}
                      onChange={handleTogglePaths}
                    />
                    <div
                      className={`block w-10 h-6 rounded-full transition-colors ${
                        showPaths ? 'bg-[#fc4c02]' : 'bg-gray-300'
                      }`}
                    />
                    <div
                      className={`absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform ${
                        showPaths ? 'transform translate-x-4' : ''
                      }`}
                    />
                  </div>
                </label>

                {showPaths && !fogMode && (
                  <div className="flex flex-col gap-2 p-2 bg-gray-50 border border-gray-200 rounded">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-gray-600">
                        {t('activities.color')}
                      </span>
                      <div className="flex items-center gap-2">
                        {stravaColor !== '#fc4c02' && (
                          <button
                            onClick={() => setStravaColor('#fc4c02')}
                            className="text-gray-400 hover:text-gray-600 transition-colors outline-none"
                            title={t('activities.resetColor')}
                          >
                            <RefreshIcon size={14} />
                          </button>
                        )}
                        <input
                          type="color"
                          value={stravaColor}
                          onChange={(e) => setStravaColor(e.target.value)}
                          className="w-6 h-6 p-0 border-0 rounded cursor-pointer"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-gray-600">
                        {t('activities.opacity')}
                      </span>
                      <input
                        type="range"
                        min="0.1"
                        max="1"
                        step="0.1"
                        value={stravaOpacity}
                        onChange={(e) => setStravaOpacity(parseFloat(e.target.value))}
                        className="w-24 accent-[#fc4c02]"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-gray-100 pt-2">
                {!isConfirmingClear ? (
                  <Button
                    type="button"
                    onClick={() => setIsConfirmingClear(true)}
                    variant="ghost"
                    size="sm"
                    className="w-full justify-center text-red-500 hover:text-red-600 hover:bg-red-50"
                  >
                    {t('activities.clearAll')}
                  </Button>
                ) : (
                  <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 flex flex-col gap-2">
                    <p className="text-xs font-semibold text-red-800 text-center">
                      {t('activities.clearConfirmPrompt', { count: activities.length })}
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setIsConfirmingClear(false)}
                        className="w-full flex items-center justify-center rounded-full bg-white border border-gray-200 text-gray-700 hover:bg-gray-100 text-xs font-semibold py-1.5 px-3 transition-colors cursor-pointer"
                      >
                        {t('draw.cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={handleClear}
                        className="w-full flex items-center justify-center rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-semibold py-1.5 px-3 transition-colors cursor-pointer shadow-xs"
                      >
                        {t('activities.clearConfirmAction')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Fog of War & Ephemeral Live GPS Explore controls */}
          <div className="flex flex-col gap-2 border-t border-gray-100 pt-3">
            <label className="flex items-center justify-between cursor-pointer p-2 bg-gray-50 hover:bg-gray-100 rounded border border-gray-200 transition-colors">
              <div className="flex flex-col">
                <span className="font-semibold text-gray-800 text-xs">
                  {t('activities.fogOfWar')}
                </span>
                <span className="text-[10px] text-gray-500">
                  {t('activities.fogOfWarHelp')}
                </span>
              </div>
              <div className="relative shrink-0 ml-2">
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={fogMode}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setFogMode(next);
                    if (next) {
                      onPathsFetched?.(activitiesToFeatureCollection(activities));
                      setShowPaths?.(true);
                    }
                  }}
                />
                <div
                  className={`block w-10 h-6 rounded-full transition-colors ${
                    fogMode ? 'bg-gray-900' : 'bg-gray-300'
                  }`}
                />
                <div
                  className={`absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform ${
                    fogMode ? 'transform translate-x-4' : ''
                  }`}
                />
              </div>
            </label>

            <label className="flex items-center justify-between cursor-pointer p-2 bg-gray-50 hover:bg-gray-100 rounded border border-gray-200 transition-colors">
              <div className="flex flex-col">
                <span className="font-semibold text-gray-800 text-xs">
                  {t('activities.liveExplore')}
                </span>
                <span className="text-[10px] text-gray-500">
                  {t('activities.liveExploreHelp')}
                </span>
              </div>
              <div className="relative shrink-0 ml-2">
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={liveExplore}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setLiveExplore(next);
                    if (next) {
                      setFogMode(true);
                      onPathsFetched?.(activitiesToFeatureCollection(activities));
                      setShowPaths?.(true);
                    }
                  }}
                />
                <div
                  className={`block w-10 h-6 rounded-full transition-colors ${
                    liveExplore ? 'bg-blue-600' : 'bg-gray-300'
                  }`}
                />
                <div
                  className={`absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform ${
                    liveExplore ? 'transform translate-x-4' : ''
                  }`}
                />
              </div>
            </label>
          </div>

          {/* Fantasy / Map Theme Switcher */}
          <div className="flex flex-col gap-1.5 border-t border-gray-100 pt-3">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              {t('mapTheme.title')}
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {MAP_THEME_OPTIONS.map((opt) => {
                const active = mapTheme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMapTheme(opt.id)}
                    className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border text-left transition-all cursor-pointer ${
                      active
                        ? 'border-[#4a6b46] bg-[#4a6b46]/10 text-gray-900'
                        : 'border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-700'
                    }`}
                  >
                    <span className="flex -space-x-1 shrink-0">
                      {opt.swatches.map((hex, idx) => (
                        <span
                          key={idx}
                          className="w-3 h-3 rounded-full border border-white"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                    <span className="text-[11px] font-bold truncate">{t(opt.labelKey)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
