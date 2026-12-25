import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import osmtogeojson from 'osmtogeojson';
import { XIcon } from './icons';
import { Button } from './ui/Button';
import { useAppStore } from '../store/useAppStore';
import { fetchNeighborhoods, fetchRoadNetwork } from '../api/overpass';
import {
  fetchCloudCoverage,
  saveCloudCoverage,
  type DivisionProgress,
} from '../api/auth';
import { buildActivitySegmentGrid } from '../utils/coverageMatcher';
import {
  computeDivisionCoverage,
  extractActivityPolylines,
  extractOuterRing,
} from '../utils/divisionCoverage';
import type { ActivityFeatureCollection } from '../utils/activityParser';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  stravaPaths?: ActivityFeatureCollection | null;
}

const LOCAL_STORAGE_KEY = 'rotas_division_progress';
const MAX_DIVISIONS_PER_SCAN = 12;

export const CoverageModal: React.FC<Props> = ({ isOpen, onClose, stravaPaths }) => {
  const { t } = useTranslation();
  const user = useAppStore((state) => state.user);
  const sportMode = useAppStore((state) => state.sportMode);

  const [items, setItems] = useState<DivisionProgress[]>([]);
  const [viewportResult, setViewportResult] = useState<{
    totalKm: number;
    coveredKm: number;
    pct: number;
  } | null>(null);
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [isScanning, setIsScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);

    if (user) {
      fetchCloudCoverage()
        .then((rows) => {
          if (rows.length > 0) setItems(rows);
        })
        .catch(() => {});
    } else {
      try {
        const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (saved) setItems(JSON.parse(saved));
      } catch {
        // ignore
      }
    }
  }, [isOpen, user]);

  const sortedItems = useMemo(() => {
    return [...items].sort((a, b) => {
      const pctA = a.totalMeters > 0 ? a.coveredMeters / a.totalMeters : 0;
      const pctB = b.totalMeters > 0 ? b.coveredMeters / b.totalMeters : 0;
      return sortOrder === 'desc' ? pctB - pctA : pctA - pctB;
    });
  }, [items, sortOrder]);

  const summary = useMemo(() => {
    let totalMeters = 0;
    let coveredMeters = 0;
    for (const item of items) {
      totalMeters += item.totalMeters;
      coveredMeters += item.coveredMeters;
    }
    const pct = totalMeters > 0 ? (coveredMeters / totalMeters) * 100 : 0;
    return { totalKm: totalMeters / 1000, coveredKm: coveredMeters / 1000, pct };
  }, [items]);

  if (!isOpen) return null;

  const mergeAndPersist = (base: DivisionProgress[], incoming: DivisionProgress[]) => {
    const mergedMap = new Map<string, DivisionProgress>();
    for (const existing of base) {
      mergedMap.set(`${existing.divisionId}:${existing.sport}`, existing);
    }
    for (const next of incoming) {
      mergedMap.set(`${next.divisionId}:${next.sport}`, next);
    }
    const merged = Array.from(mergedMap.values());
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // ignore
    }
    return merged;
  };

  const handleScanViewport = async () => {
    const map = (window as any).map;
    if (!map) {
      setError(t('coverage.noMap'));
      return;
    }

    const polylines = extractActivityPolylines(stravaPaths);
    if (polylines.length === 0) {
      setError(t('coverage.noActivities'));
      return;
    }

    setIsScanning(true);
    setError(null);
    setScanStatus(t('coverage.fetchingAreas'));

    try {
      const bounds = map.getBounds();
      const s = bounds.getSouth();
      const w = bounds.getWest();
      const n = bounds.getNorth();
      const e = bounds.getEast();
      const bbox = `${s},${w},${n},${e}`;

      const activityGrid = buildActivitySegmentGrid(polylines);

      // 1. Always compute completion for the visible map area immediately (when reasonably zoomed)
      const viewportPoly = [
        { lat: s, lng: w },
        { lat: s, lng: e },
        { lat: n, lng: e },
        { lat: n, lng: w },
      ];
      try {
        setScanStatus(t('coverage.scanningViewport'));
        const vpRoads = await fetchRoadNetwork(viewportPoly, sportMode, 0, 'any');
        const vpRes = computeDivisionCoverage(viewportPoly, vpRoads, activityGrid, 20);
        if (vpRes.totalMeters > 0) {
          setViewportResult({
            totalKm: vpRes.totalMeters / 1000,
            coveredKm: vpRes.coveredMeters / 1000,
            pct: vpRes.percentage,
          });
        }
      } catch (vpErr) {
        console.warn('[Coverage] Viewport road fetch skipped (area may be too wide):', vpErr);
      }

      // 2. Fetch neighborhoods/divisions in view (supporting both Overture GeoJSON & Overpass fallback)
      setScanStatus(t('coverage.fetchingAreas'));
      const data = await fetchNeighborhoods(bbox);
      const geojson: any =
        data && typeof data === 'object' && 'type' in data && data.type === 'FeatureCollection'
          ? data
          : osmtogeojson(data);

      const features = Array.isArray(geojson?.features)
        ? geojson.features
            .filter(
              (f: any) =>
                f?.geometry?.type === 'Polygon' || f?.geometry?.type === 'MultiPolygon'
            )
            .slice(0, MAX_DIVISIONS_PER_SCAN)
        : [];

      if (features.length === 0 && !viewportResult) {
        setError(t('coverage.noAreasFound'));
        return;
      }

      const computed: DivisionProgress[] = [];
      let currentItems = [...items];

      for (let i = 0; i < features.length; i++) {
        const feature = features[i];
        const name =
          feature?.properties?.name ||
          feature?.properties?.tags?.name ||
          feature?.properties?.['name:en'] ||
          `Area ${i + 1}`;
        const divisionId = String(feature?.properties?.id || feature?.id || name);
        const subtype = String(feature?.properties?.subtype || 'neighborhood');
        const ring = extractOuterRing(feature.geometry);
        if (ring.length < 3) continue;

        setScanStatus(
          t('coverage.scanningProgress', {
            current: i + 1,
            total: features.length,
            name,
          })
        );

        try {
          const roadData = await fetchRoadNetwork(ring, sportMode, 0, 'any');
          const res = computeDivisionCoverage(ring, roadData, activityGrid, 20);
          if (res.totalMeters > 0) {
            const entry: DivisionProgress = {
              divisionId,
              divisionName: name,
              subtype,
              sport: sportMode,
              totalMeters: res.totalMeters,
              coveredMeters: res.coveredMeters,
            };
            computed.push(entry);
            // Stream progress live into the UI as each neighborhood completes
            currentItems = mergeAndPersist(currentItems, [entry]);
            setItems(currentItems);
          }
        } catch (areaErr) {
          console.warn(`[Coverage] Skipping "${name}":`, areaErr);
        }
      }

      if (computed.length === 0 && !viewportResult) {
        setError(t('coverage.noRoadsInAreas'));
      } else if (user && computed.length > 0) {
        await saveCloudCoverage(computed).catch(() => {});
      }
    } catch (err: any) {
      setError(err?.message || t('coverage.scanFailed'));
    } finally {
      setIsScanning(false);
      setScanStatus(null);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[10000] flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl w-full max-w-lg max-h-[85vh] shadow-2xl overflow-hidden border border-gray-100 flex flex-col">
        <div className="px-6 py-4 bg-[#f8f7f5] border-b border-gray-100 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-lg font-extrabold text-gray-900">{t('coverage.title')}</h2>
            <p className="text-xs text-gray-500">{t('coverage.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-8 h-8 rounded-full hover:bg-gray-200/70 flex items-center justify-center text-gray-500 cursor-pointer"
          >
            <XIcon size={18} />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4 overflow-y-auto custom-scrollbar">
          {/* Visible Map Area Summary */}
          {viewportResult && (
            <div className="p-4 rounded-2xl bg-[#4a6b46]/10 border border-[#4a6b46]/25 flex flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#4a6b46]">
                  {t('coverage.viewportTitle')}
                </span>
                <span className="text-2xl font-extrabold text-[#4a6b46] tabular-nums">
                  {viewportResult.pct.toFixed(1)}%
                </span>
              </div>
              <div className="w-full h-2.5 bg-white rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#4a6b46] rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, viewportResult.pct)}%` }}
                />
              </div>
              <div className="text-xs font-medium text-gray-700 tabular-nums">
                {viewportResult.coveredKm.toFixed(2)} km / {viewportResult.totalKm.toFixed(2)} km
              </div>
            </div>
          )}

          {/* Overall Neighborhoods Summary Card */}
          {items.length > 0 && (
            <div className="p-4 rounded-2xl bg-[#f4f1ea] border border-[#e5e0d4] flex flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-gray-600">
                  {t('coverage.overallTitle', { count: items.length })}
                </span>
                <span className="text-2xl font-extrabold text-[#4a6b46] tabular-nums">
                  {summary.pct.toFixed(1)}%
                </span>
              </div>
              <div className="w-full h-2.5 bg-white rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#4a6b46] rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, summary.pct)}%` }}
                />
              </div>
              <div className="text-xs font-medium text-gray-600 tabular-nums">
                {summary.coveredKm.toFixed(1)} km / {summary.totalKm.toFixed(1)} km
              </div>
            </div>
          )}

          {/* Scan button */}
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              id="scan-coverage-btn"
              onClick={handleScanViewport}
              disabled={isScanning}
              variant="primary"
              size="md"
              className="w-full justify-center bg-[#4a6b46] hover:bg-[#3d593a] text-white"
            >
              {isScanning ? (scanStatus || t('coverage.scanning')) : t('coverage.scanButton')}
            </Button>
            {error && (
              <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                {error}
              </div>
            )}
          </div>

          {/* Neighborhood Breakdown */}
          {sortedItems.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                  {t('coverage.areasList')}
                </span>
                <button
                  type="button"
                  onClick={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                  className="text-xs font-bold text-[#4a6b46] hover:underline cursor-pointer"
                >
                  {sortOrder === 'desc' ? t('coverage.sortHighest') : t('coverage.sortLowest')}
                </button>
              </div>

              <div className="flex flex-col gap-2">
                {sortedItems.map((item) => {
                  const pct = item.totalMeters > 0 ? (item.coveredMeters / item.totalMeters) * 100 : 0;
                  return (
                    <div
                      key={`${item.divisionId}:${item.sport}`}
                      className="p-3 rounded-xl border border-gray-100 bg-gray-50/70 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-gray-900 truncate">
                          {item.divisionName}
                        </span>
                        <span className="text-xs font-extrabold text-[#4a6b46] tabular-nums shrink-0">
                          {pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#4a6b46] rounded-full"
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] text-gray-500 tabular-nums">
                        <span>
                          {(item.coveredMeters / 1000).toFixed(2)} / {(item.totalMeters / 1000).toFixed(2)} km
                        </span>
                        <span className="uppercase font-semibold">{item.sport}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            !viewportResult && (
              <p className="text-xs text-gray-500 text-center py-4">
                {t('coverage.emptyHint')}
              </p>
            )
          )}
        </div>
      </div>
    </div>
  );
};
