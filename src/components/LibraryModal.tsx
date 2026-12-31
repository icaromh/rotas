import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { encodeRoute, haversineMeters, type LocalActivity } from '@rotas/core';
import { useAppStore } from '../store/useAppStore';
import { fetchCloudActivities, resetCloudActivitiesCache } from '../api/auth';
import { deleteStoredActivity, loadStoredActivities } from '../utils/activityStorage';
import { downloadGpx, exportRecordedGpx } from '../utils/gpxExport';
import {
  deleteSavedPlannedRoute,
  loadSavedPlannedRoutes,
  type SavedPlannedRoute,
} from '../utils/savedRoutesStorage';

interface Props {
  onClose: () => void;
  initialTab?: 'recorded' | 'imported' | 'saved';
}

type LibraryTab = 'recorded' | 'imported' | 'saved';

const PAGE_SIZE = 40;

function computeActivityKm(coords: [number, number][]): number {
  if (!coords || coords.length < 2) return 0;
  const step = coords.length > 400 ? Math.ceil(coords.length / 400) : 1;
  let meters = 0;
  let prev = coords[0];
  for (let i = step; i < coords.length; i += step) {
    const cur = coords[i];
    const seg = haversineMeters({ lat: prev[1], lng: prev[0] }, { lat: cur[1], lng: cur[0] });
    if (seg < 5000) meters += seg;
    prev = cur;
  }
  const last = coords[coords.length - 1];
  if (prev !== last) {
    const seg = haversineMeters({ lat: prev[1], lng: prev[0] }, { lat: last[1], lng: last[0] });
    if (seg < 5000) meters += seg;
  }
  return meters / 1000;
}

export const LibraryModal: React.FC<Props> = ({ onClose, initialTab = 'saved' }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useAppStore((s) => s.user);

  const [tab, setTab] = useState<LibraryTab>(initialTab);
  const [activities, setActivities] = useState<LocalActivity[]>([]);
  const [savedRoutes, setSavedRoutes] = useState<SavedPlannedRoute[]>(() =>
    loadSavedPlannedRoutes(),
  );
  const [loading, setLoading] = useState(true);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [exportingId, setExportingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const list = user ? await fetchCloudActivities() : await loadStoredActivities();
        if (!cancelled) setActivities(list);
      } catch {
        const fallback = await loadStoredActivities().catch(() => []);
        if (!cancelled) setActivities(fallback);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const recordedActivities = useMemo(
    () => activities.filter((a) => a.id.startsWith('live-')),
    [activities],
  );
  const importedActivities = useMemo(
    () => activities.filter((a) => !a.id.startsWith('live-')),
    [activities],
  );

  const handleExportActivity = async (act: LocalActivity) => {
    if (exportingId) return;
    setExportingId(act.id);
    try {
      const baseTs = Date.parse(act.importedAt) || Date.now();
      const points = act.coordinates.map(([lng, lat], idx) => ({
        lat,
        lng,
        ts: baseTs + idx * 1000,
      }));
      await exportRecordedGpx(points, {
        name: act.name,
        sport: act.sport === 'bike' ? 'bike' : act.sport === 'run' ? 'run' : 'walk',
        startedAt: act.importedAt,
      });
    } finally {
      setExportingId(null);
    }
  };

  const handleDeleteActivity = async (act: LocalActivity) => {
    const confirmed = window.confirm(t('library.deleteActivityConfirm', { name: act.name }));
    if (!confirmed) return;
    setActivities((prev) => prev.filter((a) => a.id !== act.id));
    await deleteStoredActivity(act.id).catch(() => {});
    if (user) {
      resetCloudActivitiesCache();
      await fetch(`/api/activities?id=${encodeURIComponent(act.id)}`, {
        method: 'DELETE',
        credentials: 'include',
      }).catch(() => {});
    }
  };

  const handleViewSaved = (route: SavedPlannedRoute) => {
    const encoded = encodeRoute(route.path);
    onClose();
    void navigate({
      to: '/preview',
      search: {
        r: encoded,
        name: route.name,
        mode: route.sport,
        distance: route.distanceKm.toFixed(2),
      },
    });
  };

  const handleDeleteSaved = (route: SavedPlannedRoute) => {
    const confirmed = window.confirm(t('library.deleteTitle'));
    if (!confirmed) return;
    setSavedRoutes(deleteSavedPlannedRoute(route.id));
  };

  const activeActivities = tab === 'recorded' ? recordedActivities : importedActivities;
  const visibleActivities = useMemo(
    () => activeActivities.slice(0, limit),
    [activeActivities, limit],
  );
  const visibleActivityKmById = useMemo(() => {
    const map = new Map<string, number>();
    for (const act of visibleActivities) {
      map.set(act.id, computeActivityKm(act.coordinates));
    }
    return map;
  }, [visibleActivities]);
  const remainingCount = Math.max(0, activeActivities.length - visibleActivities.length);

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-end md:items-center justify-center bg-ink/55 backdrop-blur-xs p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('library.title')}
      onClick={onClose}
    >
      <div
        className="w-full md:max-w-xl max-h-[88vh] bg-canvas text-ink rounded-t-3xl md:rounded-3xl border border-border-subtle shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-border-subtle shrink-0">
          <h2 className="text-lg font-extrabold tracking-tight text-ink">{t('library.title')}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-full bg-surface-muted hover:bg-border-subtle text-ink flex items-center justify-center font-bold cursor-pointer transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="px-5 pt-3 pb-2 shrink-0">
          <div className="grid grid-cols-3 gap-1.5 bg-surface-muted p-1 rounded-2xl border border-border-subtle">
            {(
              [
                ['saved', t('library.savedPlans'), savedRoutes.length],
                ['recorded', t('library.recorded'), recordedActivities.length],
                ['imported', t('library.imported'), importedActivities.length],
              ] as const
            ).map(([id, label, count]) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setTab(id);
                    setLimit(PAGE_SIZE);
                  }}
                  className={`py-2 px-2.5 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    active ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <span className="truncate">{label}</span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-surface-muted text-ink-secondary tabular-nums">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* List Body */}
        <div className="flex-1 overflow-y-auto px-5 pb-5 pt-2 space-y-2.5">
          {tab === 'saved' ? (
            savedRoutes.length === 0 ? (
              <p className="text-xs text-ink-secondary text-center py-10">
                {t('library.noSavedPlans')}
              </p>
            ) : (
              savedRoutes.map((route) => (
                <div
                  key={route.id}
                  className="bg-surface rounded-2xl border border-border-subtle p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold text-ink truncate">{route.name}</div>
                    <div className="text-xs text-ink-secondary tabular-nums mt-0.5">
                      {route.distanceKm.toFixed(1)} km ·{' '}
                      {new Date(route.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleViewSaved(route)}
                      className="px-3 py-1.5 rounded-full bg-brand text-white text-xs font-bold hover:bg-[#324c37] cursor-pointer"
                    >
                      {t('library.view')}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadGpx(route.path, `${route.name || 'rotas'}.gpx`)}
                      className="px-2.5 py-1.5 rounded-full bg-surface-muted hover:bg-border-subtle text-ink text-xs font-bold cursor-pointer"
                    >
                      GPX
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSaved(route)}
                      aria-label={t('library.deleteTitle')}
                      className="w-8 h-8 rounded-full hover:bg-danger-soft text-danger text-xs font-bold flex items-center justify-center cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))
            )
          ) : loading ? (
            <p className="text-xs text-ink-secondary text-center py-10">…</p>
          ) : visibleActivities.length === 0 ? (
            <p className="text-xs text-ink-secondary text-center py-10">
              {tab === 'recorded' ? t('library.noRecorded') : t('library.noImported')}
            </p>
          ) : (
            <>
              {visibleActivities.map((act) => {
                const km = visibleActivityKmById.get(act.id) ?? 0;
                return (
                  <div
                    key={act.id}
                    className="bg-surface rounded-2xl border border-border-subtle p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold text-ink truncate">{act.name}</div>
                      <div className="text-xs text-ink-secondary tabular-nums mt-0.5">
                        {km.toFixed(1)} km · {new Date(act.importedAt).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={exportingId !== null}
                        onClick={() => void handleExportActivity(act)}
                        className="px-3 py-1.5 rounded-full bg-surface-muted hover:bg-border-subtle text-ink text-xs font-bold disabled:opacity-50 cursor-pointer"
                      >
                        {exportingId === act.id ? '…' : 'GPX'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteActivity(act)}
                        aria-label={t('library.deleteActivityTitle')}
                        className="w-8 h-8 rounded-full hover:bg-danger-soft text-danger text-xs font-bold flex items-center justify-center cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })}

              {remainingCount > 0 && (
                <button
                  type="button"
                  onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
                  className="w-full py-2.5 rounded-2xl bg-surface-muted hover:bg-border-subtle text-xs font-extrabold text-ink cursor-pointer"
                >
                  {t('library.showMore', { count: remainingCount })}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
