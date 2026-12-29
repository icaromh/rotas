import React, { useState, useEffect, useRef } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../store/useAppStore';
import {
  activitiesToFeatureCollection,
  type ActivityFeatureCollection,
  type LocalActivity,
} from '../utils/activityParser';
import {
  loadPendingActivities,
  loadStoredActivities,
  mergeCloudAndPendingActivities,
  syncPendingActivitiesToCloud,
} from '../utils/activityStorage';
import { fetchCloudActivities, fetchCurrentUser, uploadCloudActivities } from '../api/auth';

interface Props {
  onPathsFetched?: (paths: ActivityFeatureCollection) => void;
  showPaths?: boolean;
  setShowPaths?: (show: boolean) => void;
  onOpenAuth?: () => void;
  hideFogToggle?: boolean;
}

export const ActivityOverlayMenu: React.FC<Props> = ({
  onPathsFetched,
  showPaths = false,
  setShowPaths,
  hideFogToggle = false,
}) => {
  const { t } = useTranslation();
  const user = useAppStore((state) => state.user);
  const setUser = useAppStore((state) => state.setUser);
  const fogMode = useAppStore((state) => state.fogMode);
  const setFogMode = useAppStore((state) => state.setFogMode);

  const [activities, setActivities] = useState<LocalActivity[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchCurrentUser()
      .then((u) => {
        if (u) setUser(u);
      })
      .catch(() => {});

    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [setUser]);

  const setPendingSyncCount = useAppStore((state) => state.setPendingSyncCount);
  const onPathsFetchedRef = useRef(onPathsFetched);
  const setShowPathsRef = useRef(setShowPaths);

  useEffect(() => {
    onPathsFetchedRef.current = onPathsFetched;
    setShowPathsRef.current = setShowPaths;
  }, [onPathsFetched, setShowPaths]);

  // Automatically load synced or local activities and flush any offline pending uploads
  useEffect(() => {
    let cancelled = false;

    const syncActivities = async () => {
      try {
        const local = await loadStoredActivities();
        if (user) {
          const pending = await loadPendingActivities();
          if (pending.length > 0) {
            const { remainingCount } = await syncPendingActivitiesToCloud();
            if (!cancelled) setPendingSyncCount(remainingCount);
          } else if (local.length > 0) {
            await uploadCloudActivities(local).catch((err) =>
              console.warn('Failed to migrate local activities to cloud:', err),
            );
          }
          const cloud = await fetchCloudActivities().catch(() => local);
          const stillPending = await loadPendingActivities();
          const merged = mergeCloudAndPendingActivities(cloud, stillPending);
          if (cancelled) return;
          setPendingSyncCount(stillPending.length);
          setActivities(merged);
          if (merged.length > 0) {
            onPathsFetchedRef.current?.(activitiesToFeatureCollection(merged));
            setShowPathsRef.current?.(true);
          }
        } else {
          if (cancelled) return;
          setActivities(local);
          if (local.length > 0) {
            onPathsFetchedRef.current?.(activitiesToFeatureCollection(local));
            setShowPathsRef.current?.(true);
          }
        }
      } catch (err) {
        console.warn('Failed to load activities:', err);
      }
    };

    void syncActivities();
    const handleOnline = () => {
      if (user) void syncActivities();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
  }, [user, setPendingSyncCount]);

  const handleTogglePaths = () => {
    const next = !showPaths;
    if (next) {
      onPathsFetched?.(activitiesToFeatureCollection(activities));
    }
    setShowPaths?.(next);
  };

  if (!onPathsFetched) return null;

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`flex items-center gap-1.5 h-8 px-2.5 rounded-full border text-xs font-semibold transition cursor-pointer ${
          showPaths || fogMode
            ? 'bg-white border-[#4a6b46]/40 text-gray-800 shadow-2xs'
            : 'bg-gray-200/80 hover:bg-gray-200 border-gray-300 text-gray-700'
        }`}
        title={t('activities.mapOverlay')}
        aria-label={t('activities.mapOverlay')}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={activities.length > 0 ? 'text-[#4a6b46]' : 'text-gray-600'}
        >
          <polygon points="12 2 2 7 12 12 22 7 12 2" />
          <polyline points="2 17 12 22 22 17" />
          <polyline points="2 12 12 17 22 12" />
        </svg>
        <span className="hidden sm:inline">{t('activities.layersButton')}</span>
      </button>

      {isOpen && (
        <div className="absolute top-full mt-2 right-0 w-64 bg-white rounded-2xl shadow-xl border border-gray-200 p-3.5 z-[9999] flex flex-col gap-2.5">
          <div className="flex items-center justify-between pb-1.5 border-b border-gray-100">
            <span className="text-xs font-extrabold uppercase tracking-wider text-gray-500">
              {t('activities.mapOverlay')}
            </span>
            {activities.length > 0 && (
              <span className="text-[11px] font-semibold text-gray-400">
                {t('activities.storedCount', { count: activities.length })}
              </span>
            )}
          </div>

          {activities.length > 0 && (
            <label className="flex items-center justify-between cursor-pointer p-2 bg-gray-50 hover:bg-gray-100 rounded-xl border border-gray-100 transition-colors">
              <span className="font-semibold text-gray-700 text-xs">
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
                  className={`block w-9 h-5 rounded-full transition-colors ${
                    showPaths ? 'bg-[#fc4c02]' : 'bg-gray-300'
                  }`}
                />
                <div
                  className={`absolute left-0.5 top-0.5 bg-white w-4 h-4 rounded-full transition-transform ${
                    showPaths ? 'translate-x-4' : ''
                  }`}
                />
              </div>
            </label>
          )}

          {!hideFogToggle && (
            <label className="flex items-center justify-between cursor-pointer p-2 bg-gray-50 hover:bg-gray-100 rounded-xl border border-gray-100 transition-colors">
              <div className="flex flex-col">
                <span className="font-semibold text-gray-700 text-xs">
                  {t('activities.fogOfWar')}
                </span>
                <span className="text-[10px] text-gray-500">{t('activities.fogOfWarHelp')}</span>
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
                  className={`block w-9 h-5 rounded-full transition-colors ${
                    fogMode ? 'bg-gray-900' : 'bg-gray-300'
                  }`}
                />
                <div
                  className={`absolute left-0.5 top-0.5 bg-white w-4 h-4 rounded-full transition-transform ${
                    fogMode ? 'translate-x-4' : ''
                  }`}
                />
              </div>
            </label>
          )}

          <Link
            to="/settings"
            onClick={() => setIsOpen(false)}
            className="text-center text-xs font-bold text-[#4a6b46] hover:bg-[#4a6b46]/10 py-2 rounded-xl transition-colors"
          >
            {t('activities.manageInSettings')} →
          </Link>
        </div>
      )}
    </div>
  );
};
