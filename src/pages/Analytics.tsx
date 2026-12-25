import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useTranslation } from 'react-i18next';
import { TopNav } from '../components/TopNav';
import { AboutModal } from '../components/AboutModal';
import { Button } from '../components/ui/Button';
import { BikeIcon, WalkIcon } from '../components/icons';
import { useAppStore } from '../store/useAppStore';
import { getMapTileUrl } from '../utils/mapThemes';
import {
  fetchCitiesForPoints,
  fetchRoadNetworkBbox,
  type DiscoveredCity,
} from '../api/overpass';
import {
  fetchCloudCoverage,
  saveCloudCoverage,
  type DivisionProgress,
} from '../api/auth';
import { buildActivitySegmentGrid } from '../utils/coverageMatcher';
import {
  createDivisionCoverageAccumulator,
  extractActivityPolylines,
  sampleActivityPoints,
  splitBboxIntoRoadChunks,
  type BboxTuple,
  type PolygonGeometry,
} from '../utils/divisionCoverage';
import type { ActivityFeatureCollection } from '../utils/activityParser';

interface AnalyzedCity extends DivisionProgress {
  geometry?: PolygonGeometry;
  bbox?: BboxTuple;
  coveredSegments?: [[number, number], [number, number]][];
  uncoveredSegments?: [[number, number], [number, number]][];
}

const LOCAL_STORAGE_KEY = 'rotas_city_progress_v2';
const COMPLETED_THRESHOLD_PCT = 90;
const ROAD_CHUNK_CONCURRENCY = 3;

function completionColor(pct: number): string {
  if (pct >= COMPLETED_THRESHOLD_PCT) return '#15803d'; // completed deep green
  if (pct >= 50) return '#22c55e'; // green
  if (pct >= 25) return '#84cc16'; // lime
  if (pct >= 5) return '#f59e0b';  // amber
  return '#64748b';                // slate gray
}

function getCityPct(item: DivisionProgress): number {
  return item.totalMeters > 0 ? (item.coveredMeters / item.totalMeters) * 100 : 0;
}

export const Analytics: React.FC = () => {
  const { t } = useTranslation();
  const user = useAppStore((state) => state.user);
  const sportMode = useAppStore((state) => state.sportMode);
  const setSportMode = useAppStore((state) => state.setSportMode);
  const stravaColor = useAppStore((state) => state.stravaColor);
  const stravaOpacity = useAppStore((state) => state.stravaOpacity);
  const mapTheme = useAppStore((state) => state.mapTheme);

  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [stravaPaths, setStravaPaths] = useState<ActivityFeatureCollection | null>(null);
  const [showStravaPaths, setShowStravaPaths] = useState(true);

  const [items, setItems] = useState<AnalyzedCity[]>([]);
  const [hasLoadedSaved, setHasLoadedSaved] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'completed'>('all');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [isScanning, setIsScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const currentTileUrlRef = useRef<string>('');
  const stravaLayerRef = useRef<L.GeoJSON | null>(null);
  const cityLayerRef = useRef<L.LayerGroup | null>(null);
  const streetLayerRef = useRef<L.LayerGroup | null>(null);
  const hasFittedActivitiesRef = useRef(false);
  const autoScanTriggeredRef = useRef<Record<string, boolean>>({});
  const scanAbortRef = useRef<number>(0);

  // Initialize Leaflet map
  useEffect(() => {
    if (!mapRef.current || mapInstance.current) return;

    const map = L.map(mapRef.current, { zoomControl: true }).setView([41.3874, 2.1686], 12);
    mapInstance.current = map;

    const tileUrl = getMapTileUrl(useAppStore.getState().mapTheme);
    currentTileUrlRef.current = tileUrl;

    tileLayerRef.current = L.tileLayer(tileUrl, {
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
      subdomains: 'abcd',
      maxZoom: 20,
    }).addTo(map);

    return () => {
      map.remove();
      mapInstance.current = null;
      tileLayerRef.current = null;
      currentTileUrlRef.current = '';
    };
  }, []);

  // Switch basemap tiles ONLY when the tile URL actually changes
  useEffect(() => {
    const nextUrl = getMapTileUrl(mapTheme);
    if (tileLayerRef.current && nextUrl !== currentTileUrlRef.current) {
      currentTileUrlRef.current = nextUrl;
      tileLayerRef.current.setUrl(nextUrl);
    }
  }, [mapTheme]);

  // Load saved city-only coverage from cloud or localStorage
  useEffect(() => {
    let cancelled = false;
    setHasLoadedSaved(false);

    const loadLocal = (): AnalyzedCity[] => {
      try {
        const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (!saved) return [];
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed) ? parsed.filter((r: any) => r?.subtype === 'city') : [];
      } catch {
        return [];
      }
    };

    if (user) {
      fetchCloudCoverage()
        .then((rows) => {
          if (cancelled) return;
          const cityRows = rows.filter((r) => r.subtype === 'city');
          const localRows = loadLocal();
          const bboxByKey = new Map<string, BboxTuple>();
          for (const lr of localRows) {
            if (lr.bbox) bboxByKey.set(`${lr.divisionId}:${lr.sport}`, lr.bbox);
          }
          setItems(
            cityRows.map((r) => ({
              ...r,
              bbox: bboxByKey.get(`${r.divisionId}:${r.sport}`),
            }))
          );
          setHasLoadedSaved(true);
        })
        .catch(() => {
          if (cancelled) return;
          setItems(loadLocal());
          setHasLoadedSaved(true);
        });
    } else {
      setItems(loadLocal());
      setHasLoadedSaved(true);
    }

    return () => {
      cancelled = true;
    };
  }, [user]);

  // City items filtered to the active sport mode only (no duplicate BIKE/WALK cards)
  const sportCities = useMemo(() => {
    return items.filter((it) => it.subtype === 'city' && it.sport === sportMode);
  }, [items, sportMode]);

  const completedCities = useMemo(() => {
    return sportCities.filter((it) => getCityPct(it) >= COMPLETED_THRESHOLD_PCT);
  }, [sportCities]);

  const displayedCities = useMemo(() => {
    const base = filterMode === 'completed' ? completedCities : sportCities;
    return [...base].sort((a, b) => {
      const pctA = getCityPct(a);
      const pctB = getCityPct(b);
      if (pctA !== pctB) {
        return sortOrder === 'desc' ? pctB - pctA : pctA - pctB;
      }
      return b.coveredMeters - a.coveredMeters;
    });
  }, [sportCities, completedCities, filterMode, sortOrder]);

  const summary = useMemo(() => {
    let totalMeters = 0;
    let coveredMeters = 0;
    for (const item of sportCities) {
      totalMeters += item.totalMeters;
      coveredMeters += item.coveredMeters;
    }
    const pct = totalMeters > 0 ? (coveredMeters / totalMeters) * 100 : 0;
    return {
      totalCities: sportCities.length,
      completedCount: completedCities.length,
      totalKm: totalMeters / 1000,
      coveredKm: coveredMeters / 1000,
      pct,
    };
  }, [sportCities, completedCities]);

  // Render user's synced tracks cleanly on the map (without Fog of War blocking the view)
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (stravaLayerRef.current) {
      map.removeLayer(stravaLayerRef.current);
      stravaLayerRef.current = null;
    }

    if (showStravaPaths && stravaPaths && stravaPaths.features?.length > 0) {
      stravaLayerRef.current = L.geoJSON(stravaPaths as any, {
        style: {
          color: stravaColor,
          weight: 2,
          opacity: Math.min(0.5, stravaOpacity),
        },
        interactive: false,
      }).addTo(map);

      if (!hasFittedActivitiesRef.current && stravaLayerRef.current.getBounds().isValid()) {
        hasFittedActivitiesRef.current = true;
        map.fitBounds(stravaLayerRef.current.getBounds(), { padding: [40, 40], maxZoom: 13 });
      }
    }
  }, [stravaPaths, showStravaPaths, stravaColor, stravaOpacity]);

  // Render city completion polygons + % badges on map
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (cityLayerRef.current) {
      map.removeLayer(cityLayerRef.current);
      cityLayerRef.current = null;
    }

    const withGeom = sportCities.filter((it) => it.geometry);
    if (withGeom.length === 0) return;

    const group = L.layerGroup().addTo(map);
    cityLayerRef.current = group;

    for (const item of withGeom) {
      const pct = getCityPct(item);
      const color = completionColor(pct);
      const key = `${item.divisionId}:${item.sport}`;
      const isSelected = key === selectedId;

      const geoLayer = L.geoJSON(item.geometry as any, {
        style: {
          color: isSelected ? '#111827' : color,
          weight: isSelected ? 3 : 2,
          fillColor: color,
          fillOpacity: isSelected ? 0.08 : 0.2,
        },
      }).addTo(group);

      geoLayer.bindTooltip(
        `<div style="font-weight:700">${item.divisionName}</div><div>${pct.toFixed(1)}% (${(
          item.coveredMeters / 1000
        ).toFixed(1)} / ${(item.totalMeters / 1000).toFixed(1)} km)</div>`,
        { sticky: true, className: 'custom-black-tooltip' }
      );

      geoLayer.on('click', () => {
        setSelectedId(key);
      });

      const bounds = geoLayer.getBounds();
      if (bounds.isValid()) {
        const center = bounds.getCenter();
        L.marker(center, {
          interactive: false,
          icon: L.divIcon({
            className: '',
            iconSize: [120, 24],
            iconAnchor: [60, 12],
            html: `<div style="display:inline-flex;align-items:center;justify-content:center;gap:4px;background:${color};color:#ffffff;font-size:11px;font-weight:800;border-radius:999px;padding:2px 8px;box-shadow:0 2px 6px rgba(0,0,0,0.28);border:1.5px solid #ffffff;white-space:nowrap;">${item.divisionName} · ${pct.toFixed(
              1
            )}%</div>`,
          }),
        }).addTo(group);
      }
    }
  }, [sportCities, selectedId]);

  // Render completed (emerald) vs remaining (red) street segments for the selected city
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (streetLayerRef.current) {
      map.removeLayer(streetLayerRef.current);
      streetLayerRef.current = null;
    }

    const selected = sportCities.find((it) => `${it.divisionId}:${it.sport}` === selectedId);
    if (!selected || (!selected.coveredSegments?.length && !selected.uncoveredSegments?.length)) {
      return;
    }

    const group = L.layerGroup().addTo(map);
    streetLayerRef.current = group;

    const renderer = L.canvas({ padding: 0.5 });

    if (selected.uncoveredSegments?.length) {
      L.polyline(selected.uncoveredSegments as any, {
        renderer,
        color: '#ef4444',
        weight: 2,
        opacity: 0.45,
        interactive: false,
      }).addTo(group);
    }

    if (selected.coveredSegments?.length) {
      L.polyline(selected.coveredSegments as any, {
        renderer,
        color: '#16a34a',
        weight: 3.5,
        opacity: 0.95,
        interactive: false,
      }).addTo(group);
    }
  }, [sportCities, selectedId]);

  const mergeAndPersist = useCallback((base: AnalyzedCity[], incoming: AnalyzedCity[]) => {
    const mergedMap = new Map<string, AnalyzedCity>();
    for (const existing of base) {
      mergedMap.set(`${existing.divisionId}:${existing.sport}`, existing);
    }
    for (const next of incoming) {
      mergedMap.set(`${next.divisionId}:${next.sport}`, next);
    }
    const merged = Array.from(mergedMap.values());
    try {
      const serializable = merged.map(
        ({ geometry: _g, coveredSegments: _c, uncoveredSegments: _u, ...rest }) => rest
      );
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // ignore storage quota errors
    }
    return merged;
  }, []);

  const analyzeCity = async (
    city: DiscoveredCity,
    activityGrid: ReturnType<typeof buildActivitySegmentGrid>,
    mode: 'bike' | 'walk',
    onChunkProgress: (done: number, total: number) => void
  ): Promise<AnalyzedCity | null> => {
    const chunks = splitBboxIntoRoadChunks(city.bbox, city.geometry, 4);
    if (chunks.length === 0) return null;

    const accumulator = createDivisionCoverageAccumulator(city.geometry, activityGrid, 15);
    let completedChunks = 0;

    for (let i = 0; i < chunks.length; i += ROAD_CHUNK_CONCURRENCY) {
      const batch = chunks.slice(i, i + ROAD_CHUNK_CONCURRENCY);
      const results = await Promise.all(
        batch.map((chunk) =>
          fetchRoadNetworkBbox(chunk, mode, 'any', 'overture').catch(() => ({ elements: [] }))
        )
      );
      for (const roadData of results) {
        accumulator.addRoadData(roadData);
      }
      completedChunks += batch.length;
      onChunkProgress(completedChunks, chunks.length);
    }

    const res = accumulator.getResult();
    if (res.totalMeters <= 0) return null;

    return {
      divisionId: city.id,
      divisionName: city.name,
      subtype: 'city',
      sport: mode,
      totalMeters: res.totalMeters,
      coveredMeters: res.coveredMeters,
      geometry: city.geometry,
      bbox: city.bbox,
      coveredSegments: res.coveredSegments,
      uncoveredSegments: res.uncoveredSegments,
    };
  };

  const handleAnalyzeCities = useCallback(async () => {
    const polylines = extractActivityPolylines(stravaPaths);
    if (polylines.length === 0) {
      setError(t('coverage.noActivities'));
      return;
    }

    const runId = ++scanAbortRef.current;
    setIsScanning(true);
    setError(null);
    setScanStatus(t('coverage.discoveringCities'));

    try {
      const samplePoints = sampleActivityPoints(polylines, 0.015, 60);
      const cities = await fetchCitiesForPoints(samplePoints);

      if (runId !== scanAbortRef.current) return;

      if (cities.length === 0) {
        setError(t('coverage.noCitiesFound'));
        return;
      }

      const activityGrid = buildActivitySegmentGrid(polylines);
      const computed: AnalyzedCity[] = [];

      // Replace previous entries for this sportMode with fresh city results
      let workingItems = items.filter((it) => !(it.subtype === 'city' && it.sport === sportMode));

      for (let i = 0; i < cities.length; i++) {
        if (runId !== scanAbortRef.current) return;
        const city = cities[i];

        setScanStatus(
          t('coverage.scanningCity', { current: i + 1, total: cities.length, name: city.name })
        );

        try {
          const entry = await analyzeCity(city, activityGrid, sportMode, (done, total) => {
            if (runId !== scanAbortRef.current) return;
            if (total > 1) {
              setScanStatus(
                t('coverage.scanningCityChunks', {
                  current: i + 1,
                  total: cities.length,
                  name: city.name,
                  done,
                  chunks: total,
                })
              );
            }
          });

          if (runId !== scanAbortRef.current) return;

          if (entry && entry.coveredMeters > 0) {
            computed.push(entry);
            workingItems = mergeAndPersist(workingItems, [entry]);
            setItems(workingItems);
          }
        } catch (err) {
          console.warn(`[Analytics] Skipping city "${city.name}":`, err);
        }
      }

      if (runId !== scanAbortRef.current) return;

      if (computed.length === 0) {
        setError(t('coverage.noRoadsInCities'));
      } else {
        // Select the city with the highest coverage percentage
        const top = [...computed].sort((a, b) => getCityPct(b) - getCityPct(a))[0];
        if (top) {
          setSelectedId(`${top.divisionId}:${top.sport}`);
        }

        if (user) {
          await saveCloudCoverage(
            computed.map(
              ({ geometry: _g, bbox: _b, coveredSegments: _c, uncoveredSegments: _u, ...rest }) =>
                rest
            )
          ).catch(() => {});
        }
      }
    } catch (err: any) {
      if (runId === scanAbortRef.current) {
        setError(err?.message || t('coverage.scanFailed'));
      }
    } finally {
      if (runId === scanAbortRef.current) {
        setIsScanning(false);
        setScanStatus(null);
      }
    }
  }, [stravaPaths, sportMode, items, mergeAndPersist, user, t]);

  // Automatically analyze cities from synced activities when none are cached for the current sport
  useEffect(() => {
    if (!hasLoadedSaved || isScanning) return;
    if (!stravaPaths || stravaPaths.features.length === 0) return;
    if (sportCities.length > 0) return;
    if (autoScanTriggeredRef.current[sportMode]) return;

    autoScanTriggeredRef.current[sportMode] = true;
    void handleAnalyzeCities();
  }, [hasLoadedSaved, isScanning, stravaPaths, sportCities.length, sportMode, handleAnalyzeCities]);

  const handleFocusCity = (item: AnalyzedCity) => {
    setSelectedId(`${item.divisionId}:${item.sport}`);
    const map = mapInstance.current;
    if (!map) return;

    if (item.geometry) {
      const layer = L.geoJSON(item.geometry as any);
      if (layer.getBounds().isValid()) {
        map.fitBounds(layer.getBounds(), { padding: [40, 40], maxZoom: 14 });
        return;
      }
    }

    if (item.bbox) {
      const [minLat, minLng, maxLat, maxLng] = item.bbox;
      map.fitBounds(
        [
          [minLat, minLng],
          [maxLat, maxLng],
        ],
        { padding: [40, 40], maxZoom: 14 }
      );
    }
  };

  const activityCount = stravaPaths?.features?.length ?? 0;

  return (
    <>
      <TopNav
        onOpenAbout={() => setIsAboutOpen(true)}
        onStravaPathsFetched={setStravaPaths}
        stravaPaths={stravaPaths}
        showStravaPaths={showStravaPaths}
        setShowStravaPaths={setShowStravaPaths}
      />

      <div className="flex-1 flex flex-col-reverse md:flex-row overflow-hidden bg-gray-100">
        {/* Left / Bottom City Analytics Panel */}
        <aside className="w-full md:w-96 h-[48vh] md:h-full bg-white border-t md:border-t-0 md:border-r border-gray-200 flex flex-col shrink-0 z-10 shadow-lg">
          <div className="p-4 border-b border-gray-100 flex flex-col gap-3 shrink-0 bg-[#f8f7f5]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h1 className="text-lg font-extrabold text-gray-900">{t('coverage.title')}</h1>
                <p className="text-xs text-gray-500">{t('coverage.subtitle')}</p>
              </div>
              <div className="grid grid-cols-2 gap-1 p-1 bg-gray-200/70 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => setSportMode('bike')}
                  aria-label={t('preferences.sport.cycling')}
                  aria-pressed={sportMode === 'bike'}
                  className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                    sportMode === 'bike' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500'
                  }`}
                >
                  <BikeIcon size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => setSportMode('walk')}
                  aria-label={t('preferences.sport.walking')}
                  aria-pressed={sportMode === 'walk'}
                  className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                    sportMode === 'walk' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500'
                  }`}
                >
                  <WalkIcon size={15} />
                </button>
              </div>
            </div>

            {summary.totalCities > 0 && (
              <div className="grid grid-cols-2 gap-2">
                <div className="p-3 rounded-2xl bg-white border border-gray-200/80 flex flex-col gap-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {t('coverage.completedCitiesLabel')}
                  </span>
                  <div className="flex items-baseline gap-1">
                    <span className="text-xl font-extrabold text-[#15803d] tabular-nums">
                      {summary.completedCount}
                    </span>
                    <span className="text-xs font-semibold text-gray-400 tabular-nums">
                      / {summary.totalCities}
                    </span>
                  </div>
                  <span className="text-[10px] text-gray-400">
                    {t('coverage.completedThresholdHint', { pct: COMPLETED_THRESHOLD_PCT })}
                  </span>
                </div>

                <div className="p-3 rounded-2xl bg-white border border-gray-200/80 flex flex-col gap-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {t('coverage.totalCoverageLabel')}
                  </span>
                  <span className="text-xl font-extrabold text-[#4a6b46] tabular-nums">
                    {summary.pct.toFixed(1)}%
                  </span>
                  <span className="text-[10px] font-medium text-gray-500 tabular-nums truncate">
                    {summary.coveredKm.toFixed(1)} / {summary.totalKm.toFixed(1)} km
                  </span>
                </div>
              </div>
            )}

            <Button
              type="button"
              id="analytics-scan-btn"
              onClick={handleAnalyzeCities}
              disabled={isScanning || activityCount === 0}
              variant="primary"
              size="md"
              className="w-full justify-center bg-[#4a6b46] hover:bg-[#3d593a] text-white text-xs md:text-sm"
            >
              {isScanning
                ? t('coverage.scanning')
                : summary.totalCities > 0
                  ? t('coverage.refreshCitiesButton')
                  : t('coverage.scanCitiesButton')}
            </Button>

            {scanStatus && (
              <p
                role="status"
                aria-live="polite"
                className="text-xs font-medium text-[#4a6b46] bg-[#4a6b46]/10 px-3 py-2 rounded-xl"
              >
                {scanStatus}
              </p>
            )}

            {error && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700"
              >
                {error}
              </div>
            )}
          </div>

          {/* Filter Tabs + Sortable City List */}
          <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 custom-scrollbar">
            {sportCities.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex p-0.5 bg-gray-100 rounded-lg text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      filterMode === 'all'
                        ? 'bg-white text-gray-900 shadow-xs'
                        : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    {t('coverage.filterAll', { count: summary.totalCities })}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('completed')}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      filterMode === 'completed'
                        ? 'bg-white text-[#15803d] shadow-xs'
                        : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    {t('coverage.filterCompleted', { count: summary.completedCount })}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                  className="text-xs font-bold text-[#4a6b46] hover:underline cursor-pointer"
                >
                  {sortOrder === 'desc' ? t('coverage.sortHighest') : t('coverage.sortLowest')}
                </button>
              </div>
            )}

            {displayedCities.length > 0 ? (
              <div className="flex flex-col gap-2">
                {displayedCities.map((item) => {
                  const key = `${item.divisionId}:${item.sport}`;
                  const pct = getCityPct(item);
                  const isCompleted = pct >= COMPLETED_THRESHOLD_PCT;
                  const color = completionColor(pct);
                  const isSelected = key === selectedId;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleFocusCity(item)}
                      className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer flex flex-col gap-2 ${
                        isSelected
                          ? 'border-[#4a6b46] bg-[#4a6b46]/5 shadow-xs'
                          : 'border-gray-100 bg-gray-50/70 hover:bg-gray-100/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-bold text-gray-900 truncate">
                            {item.divisionName}
                          </span>
                          {isCompleted && (
                            <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 shrink-0">
                              {t('coverage.completedBadge')}
                            </span>
                          )}
                        </div>
                        <span
                          className="text-xs font-extrabold px-2 py-0.5 rounded-full text-white tabular-nums shrink-0"
                          style={{ backgroundColor: color }}
                        >
                          {pct.toFixed(1)}%
                        </span>
                      </div>

                      <progress
                        className="city-progress-bar"
                        max={100}
                        value={Math.min(100, pct)}
                        aria-label={`${item.divisionName}: ${pct.toFixed(1)}%`}
                        style={{ '--progress-bar-fill': color } as React.CSSProperties}
                      />

                      <div className="flex items-center justify-between text-[11px] text-gray-500 tabular-nums">
                        <span>
                          {(item.coveredMeters / 1000).toFixed(1)} / {(item.totalMeters / 1000).toFixed(1)} km
                        </span>
                        {isSelected && (item.coveredSegments?.length || item.uncoveredSegments?.length) ? (
                          <span className="flex items-center gap-2 text-[10px]">
                            <span className="flex items-center gap-1">
                              <span className="w-2 h-1 rounded-full bg-[#16a34a]" />
                              {t('coverage.completedStreets')}
                            </span>
                            <span className="flex items-center gap-1">
                              <span className="w-2 h-1 rounded-full bg-[#ef4444]" />
                              {t('coverage.remainingStreets')}
                            </span>
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : sportCities.length > 0 && filterMode === 'completed' ? (
              <p className="text-xs text-gray-500 text-center py-6">
                {t('coverage.noCompletedCitiesYet', { pct: COMPLETED_THRESHOLD_PCT })}
              </p>
            ) : (
              <p className="text-xs text-gray-500 text-center py-6">
                {activityCount > 0 ? t('coverage.emptyHint') : t('coverage.noActivities')}
              </p>
            )}
          </div>
        </aside>

        {/* Right / Top Interactive City Map */}
        <div className={`flex-1 relative min-h-[40vh] map-theme-${mapTheme}`}>
          <div ref={mapRef} className="absolute inset-0 z-0" />
        </div>
      </div>

      <AboutModal isOpen={isAboutOpen} onClose={() => setIsAboutOpen(false)} />
    </>
  );
};
