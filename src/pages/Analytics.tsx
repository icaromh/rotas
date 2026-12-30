import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useTranslation } from 'react-i18next';
import { TopNav } from '../components/TopNav';
import { Button } from '../components/ui/Button';
import { QuestsAndBadgesModal } from '../components/QuestsAndBadgesModal';
import { CityShareModal, type WebShareCityInput } from '../components/CityShareModal';
import { useAppStore } from '../store/useAppStore';
import { getEffectiveMapTheme } from '../utils/mapThemes';
import { getMapLibreStyle } from '../map/styles';
import {
  computeProgressStats,
  computeQuests,
  computeUnifiedXp,
  groupCitiesByCountry,
  isValidCountryCode,
  resolveLevelFromXp,
  type LocalActivity,
  type QuestItem,
} from '@rotas/core';
import {
  fetchCloudGamificationState,
  loadLocalGamificationState,
  saveCloudGamificationState,
  saveLocalGamificationState,
  type WebGamificationState,
} from '../api/gamification';

maplibregl.setWorkerUrl(maplibreWorkerUrl);

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function extendBoundsFromCoords(bounds: maplibregl.LngLatBounds, coords: any): void {
  if (!Array.isArray(coords) || coords.length === 0) return;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    bounds.extend([coords[0], coords[1]]);
    return;
  }
  for (const child of coords) {
    extendBoundsFromCoords(bounds, child);
  }
}

function getGeometryBounds(geometry: any): maplibregl.LngLatBounds | null {
  if (!geometry?.coordinates) return null;
  const bounds = new maplibregl.LngLatBounds();
  extendBoundsFromCoords(bounds, geometry.coordinates);
  return bounds.isEmpty() ? null : bounds;
}
import { fetchCitiesForPoints, fetchRoadNetworkBbox, type DiscoveredCity } from '../api/overpass';
import { fetchCloudCoverage, saveCloudCoverage, type DivisionProgress } from '../api/auth';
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
import {
  clearCachedCityAnalytics,
  loadCachedCityAnalytics,
  saveCachedCityAnalytics,
} from '../utils/activityStorage';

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
  if (pct >= 5) return '#f59e0b'; // amber
  return '#64748b'; // slate gray
}

function getCityPct(item: DivisionProgress): number {
  return item.totalMeters > 0 ? (item.coveredMeters / item.totalMeters) * 100 : 0;
}

function countryCodeToFlag(code: string): string {
  const upper = code.trim().toUpperCase();
  if (upper.length !== 2) return '🌍';
  return String.fromCodePoint(...Array.from(upper, (c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

function formatCountryLabel(code: string, locale: string): string {
  try {
    const display = new Intl.DisplayNames([locale], { type: 'region' });
    return display.of(code.toUpperCase()) || code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

function featureCollectionToLocalActivities(fc: ActivityFeatureCollection | null): LocalActivity[] {
  if (!fc?.features?.length) return [];
  const out: LocalActivity[] = [];
  for (let i = 0; i < fc.features.length; i++) {
    const f = fc.features[i];
    if (f.geometry?.type !== 'LineString' || !Array.isArray(f.geometry.coordinates)) continue;
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const sportRaw = String(props.sport ?? 'walk').toLowerCase();
    const sport: LocalActivity['sport'] =
      sportRaw === 'bike' || sportRaw === 'cycling' || sportRaw === 'ride'
        ? 'bike'
        : sportRaw === 'run' || sportRaw === 'running'
          ? 'run'
          : 'walk';
    out.push({
      id: String(props.id ?? `act-${i}`),
      name: String(props.name ?? 'Activity'),
      sport,
      coordinates: f.geometry.coordinates as [number, number][],
      importedAt: String(props.importedAt ?? props.startedAt ?? new Date().toISOString()),
    });
  }
  return out;
}

export const Analytics: React.FC = () => {
  const { t, i18n } = useTranslation();
  const user = useAppStore((state) => state.user);

  const [stravaPaths, setStravaPaths] = useState<ActivityFeatureCollection | null>(null);
  const [showStravaPaths, setShowStravaPaths] = useState(false);

  const [items, setItems] = useState<AnalyzedCity[]>([]);
  const [hasLoadedSaved, setHasLoadedSaved] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'completed'>('all');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [mobileSheetState, setMobileSheetState] = useState<'peek' | 'half' | 'expanded'>('half');
  const [isScanning, setIsScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gamification, setGamification] = useState<WebGamificationState>(() =>
    loadLocalGamificationState(),
  );
  const [isQuestsOpen, setIsQuestsOpen] = useState(false);
  const [questsInitialTab, setQuestsInitialTab] = useState<'daily' | 'weekly' | 'badges'>('daily');
  const [shareCity, setShareCity] = useState<WebShareCityInput | null>(null);

  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);
  const cityMarkersRef = useRef<maplibregl.Marker[]>([]);
  const hasFittedActivitiesRef = useRef(false);
  const autoScanTriggeredRef = useRef(false);
  const hydratingCityRef = useRef<string | null>(null);
  const scanAbortRef = useRef<number>(0);
  const sportCitiesRef = useRef<AnalyzedCity[]>([]);
  const handleFocusCityRef = useRef<(item: AnalyzedCity) => void>(() => {});

  // Initialize MapLibre GL map (unified with Planner)
  useEffect(() => {
    if (!mapRef.current || mapInstance.current) return;

    const map = new maplibregl.Map({
      container: mapRef.current,
      style: getMapLibreStyle(getEffectiveMapTheme(useAppStore.getState().mapTheme)),
      center: [2.1686, 41.3874],
      zoom: 12,
      attributionControl: { compact: true },
    });
    if (window.innerWidth >= 768) {
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    }
    mapInstance.current = map;

    const setupLayers = () => {
      mapLoadedRef.current = true;

      // Hide map's built-in black city/neighborhood place labels so city badges & streets stay clean
      if (map.getLayer('place-name')) {
        map.setLayoutProperty('place-name', 'visibility', 'none');
      }

      const ensureSource = (id: string) => {
        if (!map.getSource(id)) {
          map.addSource(id, { type: 'geojson', data: EMPTY_FC });
        }
      };

      ensureSource('analytics-cities');
      if (!map.getLayer('analytics-cities-fill')) {
        map.addLayer({
          id: 'analytics-cities-fill',
          type: 'fill',
          source: 'analytics-cities',
          paint: {
            'fill-color': ['get', 'color'],
            'fill-opacity': ['case', ['boolean', ['get', 'selected'], false], 0.1, 0.16],
          },
        });
      }
      if (!map.getLayer('analytics-cities-line')) {
        map.addLayer({
          id: 'analytics-cities-line',
          type: 'line',
          source: 'analytics-cities',
          paint: {
            'line-color': [
              'case',
              ['boolean', ['get', 'selected'], false],
              '#0f172a',
              ['get', 'color'],
            ],
            'line-width': ['case', ['boolean', ['get', 'selected'], false], 3.5, 2],
          },
        });
      }

      ensureSource('analytics-streets-uncovered');
      if (!map.getLayer('analytics-streets-uncovered-line')) {
        map.addLayer({
          id: 'analytics-streets-uncovered-line',
          type: 'line',
          source: 'analytics-streets-uncovered',
          paint: { 'line-color': '#94a3b8', 'line-width': 1.8, 'line-opacity': 0.8 },
        });
      }

      ensureSource('analytics-streets-covered');
      if (!map.getLayer('analytics-streets-covered-line')) {
        map.addLayer({
          id: 'analytics-streets-covered-line',
          type: 'line',
          source: 'analytics-streets-covered',
          paint: { 'line-color': '#16a34a', 'line-width': 3.2, 'line-opacity': 0.95 },
        });
      }

      map.on('click', 'analytics-cities-fill', (e) => {
        const key = e.features?.[0]?.properties?.key;
        if (typeof key !== 'string') return;
        const found = sportCitiesRef.current.find((c) => `${c.divisionId}:${c.sport}` === key);
        if (found) {
          handleFocusCityRef.current(found);
        } else {
          setSelectedId(key);
        }
      });
      map.on('mouseenter', 'analytics-cities-fill', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'analytics-cities-fill', () => {
        map.getCanvas().style.cursor = '';
      });
    };

    map.on('load', setupLayers);

    return () => {
      mapLoadedRef.current = false;
      for (const m of cityMarkersRef.current) m.remove();
      cityMarkersRef.current = [];
      map.remove();
      mapInstance.current = null;
    };
  }, []);

  // Load saved city-only coverage offline-first from IndexedDB (instant polygons & streets), then merge cloud counts
  useEffect(() => {
    let cancelled = false;

    const loadLegacyLocal = (): AnalyzedCity[] => {
      try {
        const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (!saved) return [];
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed) ? parsed.filter((r: any) => r?.subtype === 'city') : [];
      } catch {
        return [];
      }
    };

    const hydrateSaved = async () => {
      setHasLoadedSaved(false);
      const idbRows = await loadCachedCityAnalytics<AnalyzedCity>().catch(() => []);
      const localRows =
        idbRows.length > 0 ? idbRows.filter((r) => r?.subtype === 'city') : loadLegacyLocal();
      if (cancelled) return;

      // Immediately render offline cached polygons & street segments without waiting for network
      if (localRows.length > 0) {
        setItems(localRows);
      }

      if (user && navigator.onLine !== false) {
        try {
          const rows = await fetchCloudCoverage();
          if (cancelled) return;
          const cityRows = rows.filter((r) => r.subtype === 'city');
          const localByKey = new Map<string, AnalyzedCity>();
          for (const lr of localRows) {
            localByKey.set(`${lr.divisionId}:${lr.sport}`, lr);
          }

          if (cityRows.length > 0) {
            const merged = cityRows.map((r) => {
              const cached = localByKey.get(`${r.divisionId}:${r.sport}`);
              return {
                ...r,
                bbox: cached?.bbox,
                geometry: cached?.geometry,
                coveredSegments: cached?.coveredSegments,
                uncoveredSegments: cached?.uncoveredSegments,
              };
            });
            setItems(merged);
          }
        } catch {
          // Offline or cloud fetch error: keep local IndexedDB cache
        }
      }

      if (!cancelled) {
        setHasLoadedSaved(true);
      }
    };

    void hydrateSaved();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Unified city list (all walks + rides combined, deduplicated by divisionId)
  const sportCities = useMemo(() => {
    const byCity = new Map<string, AnalyzedCity>();
    for (const it of items) {
      if (it.subtype !== 'city') continue;
      const existing = byCity.get(it.divisionId);
      if (
        !existing ||
        (it.geometry && !existing.geometry) ||
        it.coveredMeters > existing.coveredMeters
      ) {
        byCity.set(it.divisionId, it);
      }
    }
    return Array.from(byCity.values());
  }, [items]);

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

  // Fit map bounds once when activities load (without rendering raw orange GPS paths on Analytics)
  useEffect(() => {
    const map = mapInstance.current;
    if (!map || hasFittedActivitiesRef.current || !stravaPaths?.features?.length) return;

    const fit = () => {
      if (hasFittedActivitiesRef.current) return;
      const bounds = new maplibregl.LngLatBounds();
      for (const f of stravaPaths.features) {
        extendBoundsFromCoords(bounds, f?.geometry?.coordinates);
      }
      if (!bounds.isEmpty()) {
        hasFittedActivitiesRef.current = true;
        map.fitBounds(bounds, { padding: 40, maxZoom: 13, duration: 450 });
      }
    };

    if (mapLoadedRef.current) {
      fit();
    } else {
      map.once('load', fit);
    }
  }, [stravaPaths]);

  // Render city completion polygons + % badges on MapLibre
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    const apply = () => {
      for (const m of cityMarkersRef.current) m.remove();
      cityMarkersRef.current = [];

      const withGeom = sportCities.filter((it) => it.geometry);
      const features: GeoJSON.Feature[] = [];

      for (const item of withGeom) {
        const pct = getCityPct(item);
        const color = completionColor(pct);
        const key = `${item.divisionId}:${item.sport}`;
        const isSelected = key === selectedId;

        features.push({
          type: 'Feature',
          properties: { key, color, selected: isSelected },
          geometry: item.geometry as any,
        });

        const bounds = getGeometryBounds(item.geometry);
        if (bounds) {
          const center = bounds.getCenter();
          const badge = document.createElement('button');
          badge.type = 'button';
          badge.style.cssText = `display:inline-flex;align-items:center;justify-content:center;gap:4px;background:${color};color:#ffffff;font-size:11px;font-weight:800;border-radius:999px;padding:2px 8px;box-shadow:0 2px 6px rgba(0,0,0,0.28);border:1.5px solid #ffffff;white-space:nowrap;cursor:pointer;`;
          badge.textContent = `${item.divisionName} · ${pct.toFixed(1)}%`;
          badge.onclick = () => handleFocusCityRef.current(item);

          cityMarkersRef.current.push(
            new maplibregl.Marker({ element: badge, anchor: 'center' })
              .setLngLat(center)
              .addTo(map),
          );
        }
      }

      const src = map.getSource('analytics-cities') as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData({ type: 'FeatureCollection', features });
    };

    if (mapLoadedRef.current) {
      apply();
    } else {
      map.once('load', apply);
    }
  }, [sportCities, selectedId]);

  // Render completed (emerald) vs remaining (red) street segments for the selected city
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    const apply = () => {
      const uncovSrc = map.getSource('analytics-streets-uncovered') as
        | maplibregl.GeoJSONSource
        | undefined;
      const covSrc = map.getSource('analytics-streets-covered') as
        | maplibregl.GeoJSONSource
        | undefined;

      const selected = sportCities.find((it) => `${it.divisionId}:${it.sport}` === selectedId);
      const toFC = (segs?: [[number, number], [number, number]][]): GeoJSON.FeatureCollection => ({
        type: 'FeatureCollection',
        features: (segs || []).map(([a, b]) => ({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [
              [a[1], a[0]],
              [b[1], b[0]],
            ],
          },
        })),
      });

      // Always keep completed (emerald) streets visible for all cached cities, plus remaining (gray) streets for the clicked/selected city
      const allCovered: [[number, number], [number, number]][] = [];
      for (const city of sportCities) {
        if (city.coveredSegments?.length) {
          for (const seg of city.coveredSegments) allCovered.push(seg);
        }
      }

      covSrc?.setData(allCovered.length > 0 ? toFC(allCovered) : EMPTY_FC);
      uncovSrc?.setData(
        selected?.uncoveredSegments?.length ? toFC(selected.uncoveredSegments) : EMPTY_FC,
      );
    };

    if (mapLoadedRef.current) {
      apply();
    } else {
      map.once('load', apply);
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
    // Persist full offline geometries & street segments in IndexedDB for instant offline loads
    void saveCachedCityAnalytics(merged).catch(() => {});
    try {
      const serializable = merged.map(
        ({ geometry: _g, coveredSegments: _c, uncoveredSegments: _u, ...rest }) => rest,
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
    onChunkProgress: (done: number, total: number) => void,
  ): Promise<AnalyzedCity | null> => {
    const chunks = splitBboxIntoRoadChunks(city.bbox, city.geometry, 4);
    if (chunks.length === 0) return null;

    const accumulator = createDivisionCoverageAccumulator(city.geometry, activityGrid, 15);
    let completedChunks = 0;

    for (let i = 0; i < chunks.length; i += ROAD_CHUNK_CONCURRENCY) {
      const batch = chunks.slice(i, i + ROAD_CHUNK_CONCURRENCY);
      const results = await Promise.all(
        batch.map((chunk) =>
          fetchRoadNetworkBbox(chunk, mode, 'any', 'overture').catch(() => ({ elements: [] })),
        ),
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
      country: city.country,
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

      // Replace previous city entries with fresh unified discovery results (all streets: walk + bike)
      let workingItems: AnalyzedCity[] = [];
      await clearCachedCityAnalytics().catch(() => {});

      for (let i = 0; i < cities.length; i++) {
        if (runId !== scanAbortRef.current) return;
        const city = cities[i];

        setScanStatus(
          t('coverage.scanningCity', { current: i + 1, total: cities.length, name: city.name }),
        );

        try {
          // Use 'bike' + 'any' which includes all walkable + rideable roads (residential, pedestrian, cycleway, etc.)
          const entry = await analyzeCity(city, activityGrid, 'bike', (done, total) => {
            if (runId !== scanAbortRef.current) return;
            if (total > 1) {
              setScanStatus(
                t('coverage.scanningCityChunks', {
                  current: i + 1,
                  total: cities.length,
                  name: city.name,
                  done,
                  chunks: total,
                }),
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
          await fetch('/api/coverage', { method: 'DELETE', credentials: 'include' }).catch(
            () => {},
          );
          await saveCloudCoverage(
            computed.map(
              ({ geometry: _g, bbox: _b, coveredSegments: _c, uncoveredSegments: _u, ...rest }) =>
                rest,
            ),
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
  }, [stravaPaths, mergeAndPersist, user, t]);

  // Automatically analyze cities from synced activities when none are cached
  useEffect(() => {
    if (!hasLoadedSaved || isScanning) return;
    if (!stravaPaths || stravaPaths.features.length === 0) return;
    if (sportCities.length > 0) return;
    if (autoScanTriggeredRef.current) return;

    autoScanTriggeredRef.current = true;
    void handleAnalyzeCities();
  }, [hasLoadedSaved, isScanning, stravaPaths, sportCities.length, handleAnalyzeCities]);

  // Hydrate boundary polygon + gray remaining streets on demand when clicking a saved city
  const hydrateCityOnDemand = useCallback(
    async (item: AnalyzedCity) => {
      if (isScanning || hydratingCityRef.current === item.divisionId) return;
      const polylines = extractActivityPolylines(stravaPaths);
      if (polylines.length === 0) return;

      hydratingCityRef.current = item.divisionId;
      setScanStatus(t('coverage.scanningCity', { current: 1, total: 1, name: item.divisionName }));
      try {
        const samplePts: [number, number][] = item.bbox
          ? [[(item.bbox[0] + item.bbox[2]) / 2, (item.bbox[1] + item.bbox[3]) / 2]]
          : sampleActivityPoints(polylines, 0.015, 60);
        const cities = await fetchCitiesForPoints(samplePts);
        const match =
          cities.find((c) => c.id === item.divisionId) ||
          cities.find((c) => c.name.toLowerCase() === item.divisionName.toLowerCase());
        if (!match) return;

        const activityGrid = buildActivitySegmentGrid(polylines);
        const hydrated = await analyzeCity(match, activityGrid, 'bike', () => {});
        if (!hydrated) return;

        setItems((prev) => mergeAndPersist(prev, [hydrated]));
        setSelectedId(`${hydrated.divisionId}:${hydrated.sport}`);

        const map = mapInstance.current;
        if (map && hydrated.geometry) {
          const bounds = getGeometryBounds(hydrated.geometry);
          if (bounds) {
            map.fitBounds(bounds, { padding: 40, maxZoom: 14, duration: 450 });
          }
        }
      } catch (err) {
        console.warn(`[Analytics] Could not hydrate boundary for "${item.divisionName}":`, err);
      } finally {
        hydratingCityRef.current = null;
        setScanStatus(null);
      }
    },
    [isScanning, stravaPaths, mergeAndPersist, t],
  );

  const handleFocusCity = (item: AnalyzedCity) => {
    setSelectedId(`${item.divisionId}:${item.sport}`);
    setMobileSheetState('peek');
    const map = mapInstance.current;

    if (item.geometry && map) {
      const bounds = getGeometryBounds(item.geometry);
      if (bounds) {
        map.fitBounds(bounds, { padding: 40, maxZoom: 14, duration: 450 });
      }
    } else if (item.bbox && map) {
      const [minLat, minLng, maxLat, maxLng] = item.bbox;
      map.fitBounds(
        [
          [minLng, minLat],
          [maxLng, maxLat],
        ],
        { padding: 40, maxZoom: 14, duration: 450 },
      );
    }

    // If this city was loaded from saved cache without geometry/streets, fetch them on demand
    if (!item.geometry || (!item.coveredSegments?.length && !item.uncoveredSegments?.length)) {
      void hydrateCityOnDemand(item);
    }
  };

  useEffect(() => {
    let cancelled = false;
    if (!user) return;
    void fetchCloudGamificationState().then((cloud) => {
      if (cancelled || !cloud) return;
      setGamification((local) => {
        const mergedKeys = Array.from(
          new Set([...Object.keys(local.claimedQuests), ...Object.keys(cloud.claimedQuests)]),
        );
        const claimedQuests: Record<string, string[]> = {};
        for (const k of mergedKeys) {
          claimedQuests[k] = Array.from(
            new Set([...(local.claimedQuests[k] ?? []), ...(cloud.claimedQuests[k] ?? [])]),
          );
        }
        const merged: WebGamificationState = {
          questXp: Math.max(local.questXp, cloud.questXp),
          claimedQuests,
          streakFreezes: Math.max(local.streakFreezes, cloud.streakFreezes),
          updatedAt: cloud.updatedAt ?? local.updatedAt,
        };
        saveLocalGamificationState(merged);
        return merged;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const localActivities = useMemo(
    () => featureCollectionToLocalActivities(stravaPaths),
    [stravaPaths],
  );

  const progressStats = useMemo(
    () => computeProgressStats(localActivities, sportCities, 0),
    [localActivities, sportCities],
  );

  const xpBreakdown = useMemo(
    () =>
      computeUnifiedXp({
        activities: localActivities,
        coveredCityMeters: progressStats.coveredCityMeters,
        badges: progressStats.badges,
        questXp: gamification.questXp,
        catCounts: { cappuccino: 0, limoncello: 0 },
      }),
    [localActivities, progressStats, gamification.questXp],
  );

  const levelState = useMemo(() => resolveLevelFromXp(xpBreakdown.totalXp), [xpBreakdown.totalXp]);

  const quests = useMemo(
    () =>
      computeQuests({
        activities: localActivities,
        recentImpacts: [],
        catEncounters: [],
        currentStreakDays: progressStats.currentStreakDays,
        claimedQuests: gamification.claimedQuests,
      }),
    [localActivities, progressStats.currentStreakDays, gamification.claimedQuests],
  );

  const totalClaimableQuests = useMemo(
    () =>
      quests.daily.filter((q) => q.status === 'claimable').length +
      quests.weekly.filter((q) => q.status === 'claimable').length,
    [quests],
  );

  const persistGamification = useCallback(
    async (next: WebGamificationState) => {
      setGamification(next);
      saveLocalGamificationState(next);
      if (user) {
        const synced = await saveCloudGamificationState(next);
        if (synced) {
          setGamification(synced);
          saveLocalGamificationState(synced);
        }
      }
    },
    [user],
  );

  const handleClaimQuest = useCallback(
    async (quest: QuestItem, periodKey: string) => {
      const existing = gamification.claimedQuests[periodKey] ?? [];
      if (existing.includes(quest.id)) return;
      const next: WebGamificationState = {
        ...gamification,
        questXp: gamification.questXp + quest.rewardXp,
        claimedQuests: {
          ...gamification.claimedQuests,
          [periodKey]: [...existing, quest.id],
        },
      };
      await persistGamification(next);
    },
    [gamification, persistGamification],
  );

  const handleClaimAll = useCallback(
    async (batch: QuestItem[], periodKey: string) => {
      const existing = new Set(gamification.claimedQuests[periodKey] ?? []);
      let addedXp = 0;
      const newlyClaimed: string[] = [];
      for (const q of batch) {
        if (!existing.has(q.id)) {
          existing.add(q.id);
          newlyClaimed.push(q.id);
          addedXp += q.rewardXp;
        }
      }
      if (newlyClaimed.length === 0) return;
      const next: WebGamificationState = {
        ...gamification,
        questXp: gamification.questXp + addedXp,
        claimedQuests: {
          ...gamification.claimedQuests,
          [periodKey]: Array.from(existing),
        },
      };
      await persistGamification(next);
    },
    [gamification, persistGamification],
  );

  const countryGroups = useMemo(
    () =>
      groupCitiesByCountry(
        displayedCities,
        (code) => formatCountryLabel(code, i18n.language || 'en-US'),
        countryCodeToFlag,
      ),
    [displayedCities, i18n.language],
  );

  const ungroupedCities = useMemo(
    () => displayedCities.filter((c) => !isValidCountryCode(c.country)),
    [displayedCities],
  );

  useEffect(() => {
    sportCitiesRef.current = sportCities;
    handleFocusCityRef.current = handleFocusCity;
  });

  const activityCount = stravaPaths?.features?.length ?? 0;

  const renderCityCard = (item: AnalyzedCity) => {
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
        className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer flex flex-col gap-2 ${
          isSelected
            ? 'border-brand bg-brand-soft/60 shadow-xs'
            : 'border-border-subtle bg-surface hover:bg-surface-muted/60'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-sm font-bold text-ink truncate">{item.divisionName}</span>
            {isCompleted && (
              <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md bg-brand-soft text-brand shrink-0">
                {t('coverage.completedBadge')}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className="text-xs font-extrabold px-2 py-0.5 rounded-full text-white tabular-nums shrink-0"
              style={{ backgroundColor: color }}
            >
              {pct.toFixed(1)}%
            </span>
            <span
              role="button"
              tabIndex={0}
              aria-label={t('shareCard.title')}
              onClick={(e) => {
                e.stopPropagation();
                const code = item.country && isValidCountryCode(item.country) ? item.country : '';
                setShareCity({
                  divisionName: item.divisionName,
                  countryFlag: code ? countryCodeToFlag(code) : '🌍',
                  countryName: code ? formatCountryLabel(code, i18n.language || 'en-US') : '',
                  coveredMeters: item.coveredMeters,
                  totalMeters: item.totalMeters,
                  explorerLevel: levelState.level,
                  geometry: item.geometry,
                  bbox: item.bbox,
                  coveredSegments: item.coveredSegments,
                  uncoveredSegments: item.uncoveredSegments,
                });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  const code = item.country && isValidCountryCode(item.country) ? item.country : '';
                  setShareCity({
                    divisionName: item.divisionName,
                    countryFlag: code ? countryCodeToFlag(code) : '🌍',
                    countryName: code ? formatCountryLabel(code, i18n.language || 'en-US') : '',
                    coveredMeters: item.coveredMeters,
                    totalMeters: item.totalMeters,
                    explorerLevel: levelState.level,
                    geometry: item.geometry,
                    bbox: item.bbox,
                    coveredSegments: item.coveredSegments,
                    uncoveredSegments: item.uncoveredSegments,
                  });
                }
              }}
              className="w-7 h-7 rounded-full bg-surface-muted hover:bg-border-subtle text-ink flex items-center justify-center text-xs font-bold transition-colors"
            >
              ↗
            </span>
          </div>
        </div>

        <progress
          className="city-progress-bar"
          max={100}
          value={Math.min(100, pct)}
          aria-label={`${item.divisionName}: ${pct.toFixed(1)}%`}
          style={{ '--progress-bar-fill': color } as React.CSSProperties}
        />

        <div className="flex items-center justify-between text-[11px] text-ink-secondary tabular-nums">
          <span>
            {(item.coveredMeters / 1000).toFixed(1)} / {(item.totalMeters / 1000).toFixed(1)} km
          </span>
          {isSelected && (item.coveredSegments?.length || item.uncoveredSegments?.length) ? (
            <span className="flex items-center gap-2 text-[10px]">
              <span className="flex items-center gap-1">
                <span className="w-2 h-1 rounded-full bg-brand" />
                {t('coverage.completedStreets')}
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-1 rounded-full bg-ink-tertiary" />
                {t('coverage.remainingStreets')}
              </span>
            </span>
          ) : null}
        </div>
      </button>
    );
  };

  return (
    <>
      <TopNav
        onStravaPathsFetched={setStravaPaths}
        stravaPaths={stravaPaths}
        showStravaPaths={showStravaPaths}
        setShowStravaPaths={setShowStravaPaths}
        hideFogToggle={true}
        hideLayersButton={true}
        floatingMobile={true}
      />

      <div className="flex-1 flex flex-col-reverse md:flex-row overflow-hidden bg-canvas relative pb-16 md:pb-0">
        {/* Left (Desktop) / 3-State Bottom Sheet (Mobile) City Analytics Panel */}
        <aside
          className={`fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] inset-x-0 md:static md:inset-auto w-full md:w-[400px] ${
            mobileSheetState === 'peek'
              ? 'h-[116px]'
              : mobileSheetState === 'expanded'
                ? 'h-[78vh]'
                : 'h-[50vh]'
          } md:h-full bg-canvas border-t md:border-t-0 md:border-r border-border-subtle rounded-t-3xl md:rounded-none flex flex-col shrink-0 z-20 md:z-10 shadow-2xl md:shadow-lg transition-[height] duration-300 ease-out`}
        >
          {/* Mobile Sheet Handle */}
          <button
            type="button"
            onClick={() =>
              setMobileSheetState((prev) =>
                prev === 'half' ? 'expanded' : prev === 'expanded' ? 'peek' : 'half',
              )
            }
            aria-label="Toggle sheet height"
            className="md:hidden w-full pt-2.5 pb-1 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <span className="w-10 h-1.5 rounded-full bg-border-subtle" />
          </button>

          <div className="px-4 pt-1 pb-3 md:p-4 border-b border-border-subtle flex flex-col gap-2.5 md:gap-3 shrink-0 bg-canvas">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h1 className="text-base md:text-lg font-extrabold text-ink truncate">
                  {t('coverage.title')}
                </h1>
                <p className="hidden md:block text-xs text-ink-secondary">
                  {t('coverage.subtitle')}
                </p>
              </div>

              {/* Compact Mobile Refresh Button (saves vertical height) */}
              {summary.totalCities > 0 && (
                <button
                  type="button"
                  onClick={handleAnalyzeCities}
                  disabled={isScanning || activityCount === 0}
                  aria-label={t('coverage.refreshCitiesButton')}
                  className="md:hidden min-h-[40px] px-3 rounded-full bg-brand-soft active:bg-brand/20 text-brand text-xs font-extrabold flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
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
                    className={isScanning ? 'animate-spin' : ''}
                  >
                    <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                    <path d="M21 3v5h-5" />
                  </svg>
                  <span>
                    {isScanning
                      ? t('coverage.scanning')
                      : t('coverage.refreshCitiesButton').split(' ')[0]}
                  </span>
                </button>
              )}
            </div>

            {/* Cartógrafo de Bolso Explorer Level & Quests HUD Card */}
            <div className="bg-ink text-white rounded-2xl p-3.5 shadow-sm space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-2.5 py-0.5 rounded-full bg-gold text-ink text-xs font-extrabold shrink-0">
                    {t('progress.explorerLevel', { level: levelState.level })}
                  </span>
                  <span className="text-xs font-bold truncate">
                    {t(`progression.ranks.${levelState.rank.id}`)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQuestsInitialTab(totalClaimableQuests > 0 ? 'daily' : 'badges');
                    setIsQuestsOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-white text-[11px] font-extrabold shrink-0 transition-colors cursor-pointer"
                >
                  <span>{t('quests.title')}</span>
                  {totalClaimableQuests > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-gold text-ink text-[10px] font-extrabold leading-none">
                      {totalClaimableQuests}
                    </span>
                  )}
                </button>
              </div>
              <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gold transition-all"
                  style={{ width: `${Math.round(levelState.progress * 100)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-white/75 tabular-nums">
                <span>
                  {levelState.xpInCurrentLevel.toLocaleString()} /{' '}
                  {levelState.xpForNextLevel.toLocaleString()} XP
                </span>
                <span>
                  🔥{' '}
                  {t('progression.weeklyStreakPill', {
                    weeks: progressStats.weeklyStreak.currentWeeks,
                  })}
                </span>
              </div>
            </div>

            {/* Compact Mobile Inline KPI Strip */}
            {summary.totalCities > 0 && (
              <div className="md:hidden flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-surface border border-border-subtle text-xs">
                <div className="flex items-baseline gap-1">
                  <span className="text-sm font-extrabold text-brand tabular-nums">
                    {summary.completedCount}/{summary.totalCities}
                  </span>
                  <span className="text-[11px] font-semibold text-ink-secondary">
                    {t('coverage.completedCitiesLabel')}
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-sm font-extrabold text-brand">
                    {summary.pct.toFixed(1)}%
                  </span>
                  <span className="text-[11px] text-ink-secondary">
                    ({summary.coveredKm.toFixed(0)}/{summary.totalKm.toFixed(0)} km)
                  </span>
                </div>
              </div>
            )}

            {/* Desktop Full KPI Cards */}
            {summary.totalCities > 0 && (
              <div className="hidden md:grid grid-cols-2 gap-2">
                <div className="p-3 rounded-2xl bg-surface border border-border-subtle flex flex-col gap-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-ink-secondary">
                    {t('coverage.completedCitiesLabel')}
                  </span>
                  <div className="flex items-baseline gap-1">
                    <span className="text-xl font-extrabold text-brand tabular-nums">
                      {summary.completedCount}
                    </span>
                    <span className="text-xs font-semibold text-ink-tertiary tabular-nums">
                      / {summary.totalCities}
                    </span>
                  </div>
                  <span className="text-[10px] text-ink-tertiary">
                    {t('coverage.completedThresholdHint', { pct: COMPLETED_THRESHOLD_PCT })}
                  </span>
                </div>

                <div className="p-3 rounded-2xl bg-surface border border-border-subtle flex flex-col gap-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-ink-secondary">
                    {t('coverage.totalCoverageLabel')}
                  </span>
                  <span className="text-xl font-extrabold text-brand tabular-nums">
                    {summary.pct.toFixed(1)}%
                  </span>
                  <span className="text-[10px] font-medium text-ink-secondary tabular-nums truncate">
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
              className={`${
                summary.totalCities > 0 ? 'hidden md:flex' : 'flex'
              } w-full justify-center text-xs md:text-sm`}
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
                className="text-xs font-medium text-brand bg-brand-soft px-3 py-2 rounded-xl"
              >
                {scanStatus}
              </p>
            )}

            {error && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-danger-soft border border-danger/30 text-xs font-medium text-danger"
              >
                {error}
              </div>
            )}
          </div>

          {/* Filter Tabs + Country-Grouped City List */}
          <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 custom-scrollbar">
            {sportCities.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex p-0.5 bg-surface-muted rounded-xl border border-border-subtle text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                      filterMode === 'all'
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {t('coverage.filterAll', { count: summary.totalCities })}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('completed')}
                    className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                      filterMode === 'completed'
                        ? 'bg-surface text-brand shadow-xs'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {t('coverage.filterCompleted', { count: summary.completedCount })}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                  className="text-xs font-bold text-brand hover:underline cursor-pointer"
                >
                  {sortOrder === 'desc' ? t('coverage.sortHighest') : t('coverage.sortLowest')}
                </button>
              </div>
            )}

            {displayedCities.length > 0 ? (
              <div className="flex flex-col gap-4">
                {countryGroups.map((group) => (
                  <div key={group.code} className="flex flex-col gap-2">
                    <div className="flex items-center justify-between px-1">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-ink-secondary">
                        <span>{group.flag}</span>
                        <span>{group.label}</span>
                      </div>
                      <span className="text-[11px] font-bold text-ink-tertiary tabular-nums">
                        {group.cities.length}
                      </span>
                    </div>
                    <div className="flex flex-col gap-2">
                      {group.cities.map((item) => renderCityCard(item))}
                    </div>
                  </div>
                ))}

                {ungroupedCities.length > 0 && (
                  <div className="flex flex-col gap-2">
                    {ungroupedCities.map((item) => renderCityCard(item))}
                  </div>
                )}
              </div>
            ) : sportCities.length > 0 && filterMode === 'completed' ? (
              <p className="text-xs text-ink-secondary text-center py-6">
                {t('coverage.noCompletedCitiesYet', { pct: COMPLETED_THRESHOLD_PCT })}
              </p>
            ) : (
              <p className="text-xs text-ink-secondary text-center py-6">
                {activityCount > 0 ? t('coverage.emptyHint') : t('coverage.noActivities')}
              </p>
            )}
          </div>
        </aside>

        {/* Right / Top Interactive City Map */}
        <div className="flex-1 relative min-h-[40vh] h-full">
          <div ref={mapRef} className="w-full h-full" />
        </div>
      </div>

      {isQuestsOpen && (
        <QuestsAndBadgesModal
          onClose={() => setIsQuestsOpen(false)}
          stats={progressStats}
          levelState={levelState}
          xpBreakdown={xpBreakdown}
          dailyQuests={quests.daily}
          weeklyQuests={quests.weekly}
          streakFreezes={gamification.streakFreezes}
          onClaimQuest={handleClaimQuest}
          onClaimAll={handleClaimAll}
          initialTab={questsInitialTab}
        />
      )}

      {shareCity && <CityShareModal city={shareCity} onClose={() => setShareCity(null)} />}
    </>
  );
};
