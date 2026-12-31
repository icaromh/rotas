import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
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
  pointInGeometry,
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
} from '../utils/divisionCoverage';
import type { ActivityFeatureCollection } from '../utils/activityParser';
import {
  clearCachedCityAnalytics,
  loadCachedCityAnalytics,
  saveCachedCityAnalytics,
} from '../utils/activityStorage';
import {
  computeActivityDistanceKm,
  dedupeAnalyzedCities,
  mergeCloudWithLocalCities,
  normalizeCityKey,
  pickInitialFocusTarget,
  type AnalyzedCityRecord,
} from '../utils/webAnalyticsHelpers';

type AnalyzedCity = AnalyzedCityRecord;
type SortMode = 'pct' | 'distance' | 'name';

const LOCAL_STORAGE_KEY = 'rotas_city_progress_v2';
const COMPLETED_THRESHOLD_PCT = 90;
const ROAD_CHUNK_CONCURRENCY = 3;

function formatActivityDate(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleDateString(locale || 'en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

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
  const navigate = useNavigate();
  const user = useAppStore((state) => state.user);

  const [stravaPaths, setStravaPaths] = useState<ActivityFeatureCollection | null>(null);
  const [showStravaPaths, setShowStravaPaths] = useState(false);

  const [items, setItems] = useState<AnalyzedCity[]>([]);
  const [hasLoadedSaved, setHasLoadedSaved] = useState(false);
  const [activeTab, setActiveTab] = useState<'cities' | 'recent'>('cities');
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>('pct');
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
  const hasAutoFocusedRef = useRef(false);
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
        const found = sportCitiesRef.current.find(
          (c) => normalizeCityKey(c.divisionName || c.divisionId) === key,
        );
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
        setItems(dedupeAnalyzedCities(localRows));
      }

      if (user && navigator.onLine !== false) {
        try {
          const rows = await fetchCloudCoverage();
          if (cancelled) return;
          const cityRows = rows.filter((r) => r.subtype === 'city');
          if (cityRows.length > 0) {
            setItems((prev) =>
              mergeCloudWithLocalCities(cityRows, prev.length > 0 ? prev : localRows),
            );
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

  // Unified city list (all walks + rides combined, deduplicated by normalized city name while preserving geometry & segments)
  const sportCities = useMemo(() => dedupeAnalyzedCities(items), [items]);

  const sortedCities = useMemo(() => {
    return [...sportCities].sort((a, b) => {
      if (sortMode === 'name') return a.divisionName.localeCompare(b.divisionName);
      if (sortMode === 'distance') return b.coveredMeters - a.coveredMeters;
      const pctDiff = getCityPct(b) - getCityPct(a);
      if (pctDiff !== 0) return pctDiff;
      return b.coveredMeters - a.coveredMeters;
    });
  }, [sportCities, sortMode]);

  // Auto-focus ONCE on the user's current/top city (or single most recent activity) — never zoom out to the whole world
  useEffect(() => {
    const map = mapInstance.current;
    if (!map || hasAutoFocusedRef.current) return;

    const target = pickInitialFocusTarget(sportCities, stravaPaths);
    if (!target) return;

    const fit = () => {
      if (hasAutoFocusedRef.current) return;
      if (target.type === 'geometry') {
        const bounds = getGeometryBounds(target.geometry);
        if (bounds) {
          hasAutoFocusedRef.current = true;
          map.fitBounds(bounds, { padding: 40, maxZoom: 13.5, duration: 450 });
        }
      } else if (target.type === 'bbox') {
        const [minLat, minLng, maxLat, maxLng] = target.bbox;
        hasAutoFocusedRef.current = true;
        map.fitBounds(
          [
            [minLng, minLat],
            [maxLng, maxLat],
          ],
          { padding: 40, maxZoom: 13.5, duration: 450 },
        );
      } else if (target.type === 'coords') {
        const bounds = new maplibregl.LngLatBounds();
        extendBoundsFromCoords(bounds, target.coords);
        if (!bounds.isEmpty()) {
          hasAutoFocusedRef.current = true;
          map.fitBounds(bounds, { padding: 40, maxZoom: 13, duration: 450 });
        }
      }
    };

    if (mapLoadedRef.current) {
      fit();
    } else {
      map.once('load', fit);
    }
  }, [sportCities, stravaPaths]);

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
        const key = normalizeCityKey(item.divisionName || item.divisionId);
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

  // Render completed (emerald) vs remaining (gray) street segments for the selected city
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

      const selected = sportCities.find(
        (it) => normalizeCityKey(it.divisionName || it.divisionId) === selectedId,
      );
      const segmentsToFeatures = (
        segs?: [[number, number], [number, number]][],
      ): GeoJSON.Feature[] =>
        (segs || []).map(([a, b]) => ({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [
              [a[1], a[0]],
              [b[1], b[0]],
            ],
          },
        }));

      const polylinesToFeatures = (lines?: [number, number][][]): GeoJSON.Feature[] =>
        (lines || []).map((coords) => ({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: coords,
          },
        }));

      // Always keep completed (emerald) streets visible for all cached cities (preferring uncapped polylines)
      const coveredFeatures: GeoJSON.Feature[] = [];
      for (const city of sportCities) {
        if (city.coveredPolylines?.length) {
          for (const f of polylinesToFeatures(city.coveredPolylines)) coveredFeatures.push(f);
        } else if (city.coveredSegments?.length) {
          for (const f of segmentsToFeatures(city.coveredSegments)) coveredFeatures.push(f);
        }
      }

      // Render 100% of remaining (gray) streets for the clicked/selected city via uncapped polylines
      const uncoveredFeatures: GeoJSON.Feature[] = selected?.uncoveredPolylines?.length
        ? polylinesToFeatures(selected.uncoveredPolylines)
        : selected?.uncoveredSegments?.length
          ? segmentsToFeatures(selected.uncoveredSegments)
          : [];

      covSrc?.setData(
        coveredFeatures.length > 0
          ? { type: 'FeatureCollection', features: coveredFeatures }
          : EMPTY_FC,
      );
      uncovSrc?.setData(
        uncoveredFeatures.length > 0
          ? { type: 'FeatureCollection', features: uncoveredFeatures }
          : EMPTY_FC,
      );
    };

    if (mapLoadedRef.current) {
      apply();
    } else {
      map.once('load', apply);
    }
  }, [sportCities, selectedId]);

  const mergeAndPersist = useCallback((base: AnalyzedCity[], incoming: AnalyzedCity[]) => {
    const merged = dedupeAnalyzedCities([...base, ...incoming]);
    // Persist full offline geometries & street segments in IndexedDB for instant offline loads
    void saveCachedCityAnalytics(merged).catch(() => {});
    try {
      const serializable = merged.map(
        ({
          geometry: _g,
          coveredSegments: _c,
          uncoveredSegments: _u,
          coveredPolylines: _cp,
          uncoveredPolylines: _up,
          ...rest
        }) => rest,
      );
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // ignore storage quota errors
    }
    return merged;
  }, []);

  const fetchRoadChunkWithRetry = async (
    chunk: [number, number, number, number],
    mode: 'bike' | 'walk',
  ) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = await fetchRoadNetworkBbox(chunk, mode, 'any', 'overture');
        if (data?.elements?.length) return data;
      } catch {
        // retry once on transient network / worker error
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    }
    return { elements: [] };
  };

  const analyzeCity = async (
    city: DiscoveredCity,
    activityGrid: ReturnType<typeof buildActivitySegmentGrid>,
    mode: 'bike' | 'walk',
    onChunkProgress: (done: number, total: number) => void,
  ): Promise<AnalyzedCity | null> => {
    const chunks = splitBboxIntoRoadChunks(city.bbox, city.geometry, 4);
    if (chunks.length === 0) return null;

    // Match mobile parity: 24 m GPS tolerance, evenly distributed segment cap, AND 100% uncapped polylines
    const accumulator = createDivisionCoverageAccumulator(
      city.geometry,
      activityGrid,
      24,
      true,
      24_000,
      true,
    );
    let completedChunks = 0;

    for (let i = 0; i < chunks.length; i += ROAD_CHUNK_CONCURRENCY) {
      const batch = chunks.slice(i, i + ROAD_CHUNK_CONCURRENCY);
      const results = await Promise.all(batch.map((chunk) => fetchRoadChunkWithRetry(chunk, mode)));
      for (let j = 0; j < results.length; j++) {
        const remainingChunks = chunks.length - (i + j);
        accumulator.addRoadData(results[j], remainingChunks);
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
      coveredPolylines: res.coveredPolylines,
      uncoveredPolylines: res.uncoveredPolylines,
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
          setSelectedId(normalizeCityKey(top.divisionName || top.divisionId));
        }

        if (user) {
          await fetch('/api/coverage', { method: 'DELETE', credentials: 'include' }).catch(
            () => {},
          );
          await saveCloudCoverage(
            computed.map(
              ({
                geometry: _g,
                bbox: _b,
                coveredSegments: _c,
                uncoveredSegments: _u,
                coveredPolylines: _cp,
                uncoveredPolylines: _up,
                ...rest
              }) => rest,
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
      const itemKey = normalizeCityKey(item.divisionName || item.divisionId);
      if (isScanning || hydratingCityRef.current === itemKey) return;
      const polylines = extractActivityPolylines(stravaPaths);
      if (polylines.length === 0) return;

      hydratingCityRef.current = itemKey;
      setScanStatus(t('coverage.scanningCity', { current: 1, total: 1, name: item.divisionName }));
      try {
        const samplePts: [number, number][] = item.bbox
          ? [[(item.bbox[0] + item.bbox[2]) / 2, (item.bbox[1] + item.bbox[3]) / 2]]
          : sampleActivityPoints(polylines, 0.015, 60);
        const cities = await fetchCitiesForPoints(samplePts);
        const match =
          cities.find((c) => c.id === item.divisionId) ||
          cities.find((c) => normalizeCityKey(c.name) === itemKey);
        if (!match) return;

        const activityGrid = buildActivitySegmentGrid(polylines);
        const hydrated = await analyzeCity(match, activityGrid, 'bike', () => {});
        if (!hydrated) return;

        const mergedEntry: AnalyzedCity = {
          ...hydrated,
          country: hydrated.country || item.country,
        };
        setItems((prev) => mergeAndPersist(prev, [mergedEntry]));
        setSelectedId(normalizeCityKey(mergedEntry.divisionName || mergedEntry.divisionId));

        const map = mapInstance.current;
        if (map && mergedEntry.geometry) {
          const bounds = getGeometryBounds(mergedEntry.geometry);
          if (bounds) {
            hasAutoFocusedRef.current = true;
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
    hasAutoFocusedRef.current = true;
    setSelectedId(normalizeCityKey(item.divisionName || item.divisionId));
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

    // If this city was loaded from saved cache without geometry or uncapped polylines, fetch them on demand
    if (!item.geometry || (!item.coveredPolylines?.length && !item.uncoveredPolylines?.length)) {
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
        sortedCities,
        (code) => formatCountryLabel(code, i18n.language || 'en-US'),
        countryCodeToFlag,
      ),
    [sortedCities, i18n.language],
  );

  const visibleCountryGroups = useMemo(() => {
    if (!selectedCountry) return countryGroups;
    return countryGroups.filter((g) => g.code === selectedCountry);
  }, [countryGroups, selectedCountry]);

  const ungroupedCities = useMemo(
    () => (selectedCountry ? [] : sortedCities.filter((c) => !isValidCountryCode(c.country))),
    [sortedCities, selectedCountry],
  );

  const recentActivities = useMemo(() => {
    return [...localActivities]
      .sort((a, b) => Date.parse(b.importedAt || '') - Date.parse(a.importedAt || ''))
      .slice(0, 20)
      .map((act) => ({
        ...act,
        distanceKm: computeActivityDistanceKm(act.coordinates),
      }));
  }, [localActivities]);

  const currentCity = useMemo(() => {
    if (sortedCities.length === 0) return null;
    const latestCoord = recentActivities[0]?.coordinates?.[0];
    if (latestCoord) {
      const [lng, lat] = latestCoord;
      const matched = sortedCities.find((c) => c.geometry && pointInGeometry(lat, lng, c.geometry));
      if (matched) return matched;
    }
    return sortedCities[0];
  }, [sortedCities, recentActivities]);

  const cycleSort = () => {
    setSortMode((m) => (m === 'pct' ? 'distance' : m === 'distance' ? 'name' : 'pct'));
  };

  const openShareForCity = (item: AnalyzedCity) => {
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
  };

  const handleSelectCountry = (code: string | null) => {
    const next = selectedCountry === code ? null : code;
    setSelectedCountry(next);
    if (!next) return;
    const group = countryGroups.find((g) => g.code === next);
    const firstCity = group?.cities.find((c) => c.geometry || c.bbox);
    const map = mapInstance.current;
    if (!firstCity || !map) return;

    hasAutoFocusedRef.current = true;
    if (firstCity.geometry) {
      const bounds = getGeometryBounds(firstCity.geometry);
      if (bounds) {
        map.fitBounds(bounds, { padding: 40, maxZoom: 12.5, duration: 450 });
      }
    } else if (firstCity.bbox) {
      const [minLat, minLng, maxLat, maxLng] = firstCity.bbox;
      map.fitBounds(
        [
          [minLng, minLat],
          [maxLng, maxLat],
        ],
        { padding: 40, maxZoom: 12.5, duration: 450 },
      );
    }
  };

  useEffect(() => {
    sportCitiesRef.current = sportCities;
    handleFocusCityRef.current = handleFocusCity;
  });

  const activityCount = stravaPaths?.features?.length ?? 0;

  const renderCityCard = (item: AnalyzedCity) => {
    const key = normalizeCityKey(item.divisionName || item.divisionId);
    const pct = getCityPct(item);
    const color = completionColor(pct);
    const isSelected = key === selectedId;
    return (
      <button
        key={key}
        type="button"
        onClick={() => handleFocusCity(item)}
        className={`text-left p-3 rounded-2xl border transition-all cursor-pointer flex flex-col gap-1.5 ${
          isSelected
            ? 'border-brand bg-brand-soft/60 shadow-xs'
            : 'border-border-subtle bg-surface hover:bg-surface-muted/60'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-ink truncate">{item.divisionName}</span>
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
                openShareForCity(item);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  openShareForCity(item);
                }
              }}
              className="w-7 h-7 rounded-full bg-surface-muted hover:bg-border-subtle text-ink flex items-center justify-center text-xs font-bold transition-colors"
            >
              ↗
            </span>
          </div>
        </div>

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

        <progress
          className="city-progress-bar"
          max={100}
          value={Math.min(100, pct)}
          aria-label={`${item.divisionName}: ${pct.toFixed(1)}%`}
          style={{ '--progress-bar-fill': color } as React.CSSProperties}
        />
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

          <div className="px-4 pt-1 pb-3 md:p-4 border-b border-border-subtle flex flex-col gap-2.5 shrink-0 bg-canvas">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-base md:text-lg font-extrabold text-ink truncate">
                {t('nav.analytics')}
              </h1>

              {sportCities.length > 0 && (
                <button
                  type="button"
                  id="analytics-scan-btn"
                  onClick={handleAnalyzeCities}
                  disabled={isScanning || activityCount === 0}
                  aria-label={t('coverage.refreshCitiesButton')}
                  title={t('coverage.refreshCitiesButton')}
                  className="h-8 px-2.5 rounded-full bg-surface-muted hover:bg-border-subtle/70 text-ink-secondary hover:text-ink text-xs font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={isScanning ? 'animate-spin' : ''}
                  >
                    <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                    <path d="M21 3v5h-5" />
                  </svg>
                  <span className="hidden sm:inline">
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

            {/* Cities | Recent segmented tab switcher (mobile feature parity) */}
            <div
              role="tablist"
              aria-label={t('nav.analytics')}
              className="grid grid-cols-2 p-1 rounded-full bg-surface-muted border border-border-subtle gap-1"
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  setActiveTab((prev) => (prev === 'cities' ? 'recent' : 'cities'));
                }
              }}
            >
              <button
                type="button"
                id="progress-tab-cities"
                role="tab"
                aria-selected={activeTab === 'cities'}
                onClick={() => setActiveTab('cities')}
                className={`h-8 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'cities'
                    ? 'bg-ink text-white shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {t('progress.citiesTab')} ({sortedCities.length})
              </button>
              <button
                type="button"
                id="progress-tab-recent"
                role="tab"
                aria-selected={activeTab === 'recent'}
                onClick={() => setActiveTab('recent')}
                className={`h-8 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'recent'
                    ? 'bg-ink text-white shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {t('progress.recentTab')}
              </button>
            </div>

            {sportCities.length === 0 && (
              <Button
                type="button"
                id="analytics-scan-btn"
                onClick={handleAnalyzeCities}
                disabled={isScanning || activityCount === 0}
                variant="primary"
                size="md"
                className="flex w-full justify-center text-xs md:text-sm"
              >
                {isScanning ? t('coverage.scanning') : t('coverage.scanCitiesButton')}
              </Button>
            )}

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

          {/* Scrollable Cities / Recent Tab Panel */}
          <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 custom-scrollbar">
            {activeTab === 'cities' ? (
              <div
                role="tabpanel"
                aria-labelledby="progress-tab-cities"
                className="flex flex-col gap-3"
              >
                {/* Current City Spotlight Card */}
                {currentCity && (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => handleFocusCity(currentCity)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleFocusCity(currentCity);
                      }
                    }}
                    className="p-3.5 rounded-2xl bg-brand-soft/60 border border-brand/25 hover:border-brand/50 transition-colors cursor-pointer flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-brand">
                        {t('progress.currentCity')}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openShareForCity(currentCity);
                          }}
                          aria-label={t('shareCard.title')}
                          className="w-7 h-7 rounded-full bg-surface border border-border-subtle hover:bg-surface-muted text-brand flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
                        >
                          ↗
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void navigate({ to: '/' });
                          }}
                          className="h-7 px-2.5 rounded-full bg-brand hover:bg-brand/90 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <span>{t('progress.planNearby')}</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-base font-extrabold text-ink truncate">
                        {currentCity.country && isValidCountryCode(currentCity.country)
                          ? `${countryCodeToFlag(currentCity.country)} `
                          : ''}
                        {currentCity.divisionName}
                      </span>
                      <span className="text-base font-extrabold text-brand tabular-nums shrink-0">
                        {getCityPct(currentCity).toFixed(1)}%
                      </span>
                    </div>

                    <progress
                      className="city-progress-bar"
                      max={100}
                      value={Math.min(100, getCityPct(currentCity))}
                      aria-label={`${currentCity.divisionName}: ${getCityPct(currentCity).toFixed(1)}%`}
                      style={
                        {
                          '--progress-bar-fill': completionColor(getCityPct(currentCity)),
                        } as React.CSSProperties
                      }
                    />

                    <span className="text-[11px] font-medium text-ink-secondary tabular-nums">
                      {(currentCity.coveredMeters / 1000).toFixed(1)} /{' '}
                      {(currentCity.totalMeters / 1000).toFixed(1)} km
                    </span>
                  </div>
                )}

                {/* Horizontal Country Filter Chips + List-Scoped Sort Pill */}
                {(countryGroups.length > 1 || sortedCities.length > 1) && (
                  <div className="flex items-center gap-2">
                    {countryGroups.length > 1 ? (
                      <div className="flex-1 flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                        <button
                          type="button"
                          onClick={() => setSelectedCountry(null)}
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                            selectedCountry === null
                              ? 'bg-brand text-white'
                              : 'bg-surface-muted text-ink-secondary hover:text-ink'
                          }`}
                        >
                          {t('activities.all')} ({sortedCities.length})
                        </button>
                        {countryGroups.map((g) => {
                          const active = selectedCountry === g.code;
                          return (
                            <button
                              key={g.code}
                              type="button"
                              onClick={() => handleSelectCountry(g.code)}
                              className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                                active
                                  ? 'bg-brand text-white'
                                  : 'bg-surface-muted text-ink-secondary hover:text-ink'
                              }`}
                            >
                              {g.flag} {g.label} ({g.cities.length})
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="flex-1" />
                    )}

                    {sortedCities.length > 1 && (
                      <button
                        type="button"
                        onClick={cycleSort}
                        className="h-7 px-2.5 rounded-full bg-surface-muted hover:bg-border-subtle/70 text-ink-secondary text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                      >
                        <span>⇅</span>
                        <span>
                          {sortMode === 'pct' ? '%' : sortMode === 'distance' ? 'km' : 'A–Z'}
                        </span>
                      </button>
                    )}
                  </div>
                )}

                {sortedCities.length > 0 ? (
                  <div className="flex flex-col gap-3">
                    {visibleCountryGroups.map((group) => (
                      <div key={group.code} className="flex flex-col gap-2">
                        {countryGroups.length > 1 && !selectedCountry && (
                          <div className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary px-1 pt-1">
                            {group.flag} {group.label} · {group.cities.length}
                          </div>
                        )}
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
                ) : (
                  <p className="text-xs text-ink-secondary text-center py-6">
                    {activityCount > 0 ? t('coverage.emptyHint') : t('coverage.noActivities')}
                  </p>
                )}
              </div>
            ) : (
              <div
                role="tabpanel"
                aria-labelledby="progress-tab-recent"
                className="flex flex-col gap-2"
              >
                {recentActivities.length > 0 ? (
                  recentActivities.map((act) => (
                    <div
                      key={act.id}
                      className="p-3 rounded-2xl bg-surface border border-border-subtle flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-ink truncate">{act.name}</span>
                        {act.distanceKm > 0 && (
                          <span className="text-xs font-bold text-brand tabular-nums shrink-0">
                            {act.distanceKm.toFixed(1)} km
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-ink-secondary">
                        {formatActivityDate(act.importedAt, i18n.language)}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-ink-secondary text-center py-6">
                    {t('progress.noRecentImpacts')}
                  </p>
                )}
              </div>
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
