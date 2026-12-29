import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import Reanimated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { useRouter, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  buildActivitySegmentGrid,
  computeGeometryBbox,
  createDivisionCoverageAccumulator,
  filterValidCities,
  groupCitiesByCountry,
  isValidCountryCode,
  pointInGeometry,
  splitBboxIntoRoadChunks,
  type LocalActivity,
} from '@rotas/core';
import { RotasMap, type CityBadgeMarker, type FocusTarget } from '../../src/map/RotasMap';
import {
  loadCachedCities,
  saveCachedCities,
  type CachedCityAnalyticsRow,
} from '../../src/storage/db';
import { fetchCloudCoverage, saveCloudCoverage } from '../../src/api/client';
import { API_BASE } from '../../src/api/config';
import { useMobileStore } from '../../src/store/useMobileStore';
import { computeProgressStats, getTierVisuals } from '../../src/utils/achievements';
import {
  BadgeCelebrationModal,
  masteryBadgesToSlides,
} from '../../src/components/BadgeCelebrationModal';
import {
  loadRecentActivityImpacts,
  type RecentActivityImpact,
} from '../../src/utils/cityProgressUpdater';
import { GlassSurface } from '../../src/components/GlassSurface';
import { getCurrentFix, subscribeDeviceHeading } from '../../src/location/backgroundGps';
import {
  clearCityStreetsTiles,
  isNativeFogTilesAvailable,
  setCityStreetsTiles,
} from '../../modules/rotas-fog-tiles';

type SortMode = 'pct' | 'distance' | 'name';

function getPct(c: CachedCityAnalyticsRow): number {
  return c.totalMeters > 0 ? (c.coveredMeters / c.totalMeters) * 100 : 0;
}

function colorForPct(pct: number): string {
  if (pct >= 90) return '#15803d';
  if (pct >= 50) return '#22c58e';
  if (pct >= 25) return '#84cc16';
  if (pct >= 5) return '#f59e0b';
  return '#64748b';
}

function formatImpactDate(iso: string, locale: string): string {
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

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function countryFlag(code?: string): string {
  if (!code || code.length !== 2) return '🌍';
  const upper = code.toUpperCase();
  const a = upper.charCodeAt(0) - 65 + 0x1f1e6;
  const b = upper.charCodeAt(1) - 65 + 0x1f1e6;
  return String.fromCodePoint(a, b);
}

const COUNTRY_FALLBACK: Record<string, string> = {
  ES: 'Spain',
  PT: 'Portugal',
  BR: 'Brazil',
  AT: 'Austria',
  HR: 'Croatia',
  FR: 'France',
  IT: 'Italy',
  DE: 'Germany',
  GB: 'United Kingdom',
  US: 'United States',
  NL: 'Netherlands',
  CH: 'Switzerland',
};

function countryLabel(code: string | undefined, locale: string): string {
  if (!code || code.length !== 2) return 'Other';
  const upper = code.toUpperCase();
  try {
    const dn = new Intl.DisplayNames([locale || 'en-US'], { type: 'region' });
    return dn.of(upper) || COUNTRY_FALLBACK[upper] || upper;
  } catch {
    return COUNTRY_FALLBACK[upper] || upper;
  }
}

interface ActivityRegionCluster {
  bbox: [number, number, number, number]; // [minLat, minLng, maxLat, maxLng]
  activities: LocalActivity[];
}

/**
 * Clusters all activities (even 2,000+ across Barcelona, Lisbon, Vienna) into tight ~25 km
 * regional bboxes so Overture Maps division queries never exceed tile limits.
 */
function clusterActivityRegions(activities: LocalActivity[]): ActivityRegionCluster[] {
  const CELL_DEG = 0.25;
  const buckets = new Map<
    string,
    {
      minLat: number;
      maxLat: number;
      minLng: number;
      maxLng: number;
      activities: LocalActivity[];
    }
  >();

  for (const act of activities) {
    if (!act.coordinates || act.coordinates.length < 2) continue;
    let aMinLat = 90;
    let aMaxLat = -90;
    let aMinLng = 180;
    let aMaxLng = -180;
    for (const [lng, lat] of act.coordinates) {
      if (lat < aMinLat) aMinLat = lat;
      if (lat > aMaxLat) aMaxLat = lat;
      if (lng < aMinLng) aMinLng = lng;
      if (lng > aMaxLng) aMaxLng = lng;
    }
    if (aMinLat > aMaxLat) continue;
    const cLat = (aMinLat + aMaxLat) * 0.5;
    const cLng = (aMinLng + aMaxLng) * 0.5;
    const key = `${Math.floor(cLat / CELL_DEG)}:${Math.floor(cLng / CELL_DEG)}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.minLat = Math.min(existing.minLat, aMinLat);
      existing.maxLat = Math.max(existing.maxLat, aMaxLat);
      existing.minLng = Math.min(existing.minLng, aMinLng);
      existing.maxLng = Math.max(existing.maxLng, aMaxLng);
      existing.activities.push(act);
    } else {
      buckets.set(key, {
        minLat: aMinLat,
        maxLat: aMaxLat,
        minLng: aMinLng,
        maxLng: aMaxLng,
        activities: [act],
      });
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => b.activities.length - a.activities.length)
    .map((b) => {
      const cLat = (b.minLat + b.maxLat) * 0.5;
      const cLng = (b.minLng + b.maxLng) * 0.5;
      const halfLat = Math.min(0.22, (b.maxLat - b.minLat) * 0.5 + 0.015);
      const halfLng = Math.min(0.22, (b.maxLng - b.minLng) * 0.5 + 0.015);
      return {
        bbox: [cLat - halfLat, cLng - halfLng, cLat + halfLat, cLng + halfLng],
        activities: b.activities,
      };
    });
}

/**
 * Fetches Overture city polygons inside a [minLat, minLng, maxLat, maxLng] bbox in a single fast call.
 */
async function fetchOvertureCityPolygons(bbox: [number, number, number, number]): Promise<
  Array<{
    id: string;
    name: string;
    country?: string;
    geometry: any;
    bbox: [number, number, number, number];
  }>
> {
  try {
    const res = await fetch(`${API_BASE}/api/neighborhoods`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bbox, mode: 'cities' }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: any[] };
    const out: Array<{
      id: string;
      name: string;
      country?: string;
      geometry: any;
      bbox: [number, number, number, number];
    }> = [];
    for (const feat of data.features || []) {
      const geom = feat?.geometry;
      if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) continue;
      const subtype = feat.properties?.subtype;
      const country =
        typeof feat.properties?.country === 'string'
          ? feat.properties.country.toUpperCase()
          : undefined;
      if (country === 'PT') {
        if (subtype !== 'county') continue;
      } else if (
        subtype &&
        subtype !== 'locality' &&
        subtype !== 'localadmin' &&
        subtype !== 'city'
      ) {
        continue;
      }
      const name = feat.properties?.name;
      if (!name) continue;
      const gb = computeGeometryBbox(geom);
      if (!gb) continue;
      const [s, w, n, e] = gb;
      out.push({
        id: String(feat.properties?.id || name),
        name,
        country,
        geometry: geom,
        bbox: [w, s, e, n],
      });
    }
    // Sort larger municipalities first (e.g. Lisboa 85 km² before small 2 km² freguesias)
    out.sort((a, b) => {
      const areaA = (a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1]);
      const areaB = (b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1]);
      return areaB - areaA;
    });
    return out;
  } catch {
    return [];
  }
}

/**
 * Fallback boundary lookup via Nominatim when a city falls outside the recent activities bbox.
 */
async function fetchCityBoundaryFallback(
  cityName: string,
): Promise<{ geometry: any; bbox: [number, number, number, number] } | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=geojson&polygon_geojson=1&polygon_threshold=0.0003&limit=3&q=${encodeURIComponent(cityName)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'RotasMobile/2.29 (https://www.rotas.cc)' },
    });
    if (!res.ok) return null;
    const fc = (await res.json()) as { features?: any[] };
    const poly = (fc.features || []).find(
      (f) => f?.geometry?.type === 'Polygon' || f?.geometry?.type === 'MultiPolygon',
    );
    if (!poly?.geometry) return null;
    const gb = computeGeometryBbox(poly.geometry);
    if (!gb) return null;
    const [s, w, n, e] = gb;
    return { geometry: poly.geometry, bbox: [w, s, e, n] };
  } catch {
    return null;
  }
}

/**
 * Converts LocalActivity GeoJSON `[lng, lat]` coordinates to `[lat, lng]` polylines
 * as required by `buildActivitySegmentGrid`.
 */
function toLatLngPolylines(acts: LocalActivity[]): [number, number][][] {
  return acts
    .filter((a) => Array.isArray(a.coordinates) && a.coordinates.length >= 2)
    .map((a) => a.coordinates.map(([lng, lat]) => [lat, lng] as [number, number]));
}

/**
 * Fetches the street network for a [w, s, e, n] city bbox from our Overture Maps PMTiles Worker,
 * automatically splitting large cities (Lisboa, Porto Alegre, Vienna, Barcelona) into <=16-tile chunks.
 */
async function computeCityCoverageChunked(
  geometry: any,
  bbox: [number, number, number, number],
  sport: string,
  grid: ReturnType<typeof buildActivitySegmentGrid>,
  collectSegments = false,
  collectPolylines = false,
) {
  const [w, s, e, n] = bbox;
  const chunks = splitBboxIntoRoadChunks([s, w, n, e], geometry, 4);
  const acc = createDivisionCoverageAccumulator(
    geometry,
    grid,
    24,
    collectSegments,
    24_000,
    collectPolylines,
  );
  let loadedAny = false;
  const slicedChunks = chunks.slice(0, 16);
  for (let i = 0; i < slicedChunks.length; i++) {
    const chunk = slicedChunks[i];
    const res = await fetch(`${API_BASE}/api/roads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bbox: chunk,
        mode: sport === 'bike' ? 'bike' : 'walk',
        safety: 'any',
      }),
    }).catch(() => null);
    if (!res || !res.ok) continue;
    const json = (await res.json()) as { elements?: any[] };
    if (json.elements && json.elements.length > 0) {
      acc.addRoadData(json, slicedChunks.length - i);
      loadedAny = true;
    }
  }
  return loadedAny ? acc.getResult() : null;
}

function dedupeCities(rows: CachedCityAnalyticsRow[]): CachedCityAnalyticsRow[] {
  const map = new Map<string, CachedCityAnalyticsRow>();
  for (const row of rows) {
    const k = normalizeName(row.divisionName || row.divisionId);
    const existing = map.get(k);
    if (!existing) {
      map.set(k, row);
    } else {
      // Prefer the entry with geometry/segments or higher covered meters
      const existingScore =
        (existing.geometry ? 100000 : 0) +
        ((existing.coveredSegments?.length || 0) > 0 ? 50000 : 0) +
        existing.coveredMeters;
      const nextScore =
        (row.geometry ? 100000 : 0) +
        ((row.coveredSegments?.length || 0) > 0 ? 50000 : 0) +
        row.coveredMeters;
      if (nextScore > existingScore) {
        map.set(k, {
          ...row,
          geometry: row.geometry ?? existing.geometry,
          bbox: row.bbox ?? existing.bbox,
          coveredSegments:
            (row.coveredSegments?.length || 0) > 0 ? row.coveredSegments : existing.coveredSegments,
          uncoveredSegments:
            (row.uncoveredSegments?.length || 0) > 0
              ? row.uncoveredSegments
              : existing.uncoveredSegments,
        });
      }
    }
  }
  return Array.from(map.values());
}

export default function AnalyticsScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const user = useMobileStore((s) => s.user);
  const activities = useMobileStore((s) => s.activities);
  const catEncounters = useMobileStore((s) => s.catEncounters);
  const livePosition = useMobileStore((s) => s.livePosition);
  const setLivePosition = useMobileStore((s) => s.setLivePosition);
  const lastKnownCenter = useMobileStore((s) => s.lastKnownCenter);
  const showToast = useMobileStore((s) => s.showToast);

  const [cities, setCities] = useState<CachedCityAnalyticsRow[]>([]);
  const [activeTab, setActiveTab] = useState<'cities' | 'recent'>('cities');
  const [badgesModalOpen, setBadgesModalOpen] = useState(false);
  const [celebrationIndex, setCelebrationIndex] = useState<number | null>(null);
  const [recentImpacts, setRecentImpacts] = useState<RecentActivityImpact[]>([]);
  const [deviceHeading, setDeviceHeading] = useState<number | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedStreets, setSelectedStreets] = useState<{
    cityKey: string;
    covered: [[number, number], [number, number]][];
    uncovered: [[number, number], [number, number]][];
  } | null>(null);
  const [cityStreetsTile, setCityStreetsTile] = useState<{
    cityKey: string;
    url: string;
    gen: number;
  } | null>(null);
  const cityStreetsGenRef = useRef(0);
  const sheetRef = useRef<BottomSheet>(null);
  const snapPoints = useMemo(() => ['22%', '58%'], []);
  const sheetPos = useSharedValue(Dimensions.get('window').height * 0.42);
  const locateAnimStyle = useAnimatedStyle(() => ({
    top: Math.max(110, sheetPos.value - 58),
  }));
  const [sortMode, setSortMode] = useState<SortMode>('pct');
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [loadingCityName, setLoadingCityName] = useState<string | null>(null);
  const hasAutoFocusedRef = useRef(false);
  const mountedRef = useRef(true);
  const activitiesRef = useRef(activities);
  useEffect(() => {
    activitiesRef.current = activities;
  }, [activities]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void clearCityStreetsTiles();
    };
  }, []);

  useEffect(() => {
    const unsub = subscribeDeviceHeading((deg) => {
      setDeviceHeading(deg);
    });
    return unsub;
  }, []);

  useEffect(() => {
    let active = true;
    void loadRecentActivityImpacts()
      .then((items) => {
        if (active) setRecentImpacts(items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activities.length]);

  const handleLocateMe = useCallback(async () => {
    if (isLocating) return;
    void Haptics.selectionAsync();
    setIsLocating(true);
    try {
      const fix = await getCurrentFix();
      if (!mountedRef.current) return;
      if (fix) {
        setLivePosition(fix);
        setFocusTarget({
          lat: fix.lat,
          lng: fix.lng,
          zoom: 14.5,
          nonce: Date.now(),
        });
      } else {
        showToast(t('mobile.gpsDenied'), 'error');
      }
    } finally {
      if (mountedRef.current) setIsLocating(false);
    }
  }, [isLocating, setLivePosition, showToast, t]);

  const discoverCitiesFromActivities = useCallback(async (): Promise<CachedCityAnalyticsRow[]> => {
    const acts = activitiesRef.current;
    const clusters = clusterActivityRegions(acts);
    if (clusters.length === 0) return [];

    const discoveredByName = new Map<string, CachedCityAnalyticsRow>();

    try {
      for (const cluster of clusters.slice(0, 15)) {
        if (!mountedRef.current) break;
        const features = await fetchOvertureCityPolygons(cluster.bbox);
        if (features.length === 0) continue;

        const samplePts: [number, number][] = [];
        for (const act of cluster.activities) {
          const step = Math.max(1, Math.floor(act.coordinates.length / 25));
          for (let i = 0; i < act.coordinates.length; i += step) {
            samplePts.push(act.coordinates[i]);
          }
        }

        // Only evaluate cities that actually contain at least one GPS sample point
        const visitedFeatures = features.filter(
          (feat) =>
            !discoveredByName.has(normalizeName(feat.name)) &&
            samplePts.some(([lng, lat]) => pointInGeometry(lat, lng, feat.geometry)),
        );
        if (visitedFeatures.length === 0) continue;

        const grid = buildActivitySegmentGrid(toLatLngPolylines(cluster.activities));
        for (const feat of visitedFeatures.slice(0, 6)) {
          if (!mountedRef.current) break;
          const normKey = normalizeName(feat.name);
          if (discoveredByName.has(normKey)) continue;

          setLoadingCityName(feat.name);
          const result = await computeCityCoverageChunked(
            feat.geometry,
            feat.bbox,
            'walk',
            grid,
            false,
          );
          if (result && result.totalMeters > 0 && result.coveredMeters > 50) {
            const row: CachedCityAnalyticsRow = {
              divisionId: feat.id,
              divisionName: feat.name,
              subtype: 'city',
              sport: 'all',
              country: feat.country,
              totalMeters: result.totalMeters,
              coveredMeters: result.coveredMeters,
              geometry: feat.geometry,
              bbox: feat.bbox,
            };
            discoveredByName.set(normKey, row);

            // Stream each discovered city immediately into UI, SQLite, and D1 cloud
            if (mountedRef.current) {
              setCities((prev) => dedupeCities([row, ...prev]));
            }
            await saveCachedCities([row]).catch(() => {});
            if (user) {
              await saveCloudCoverage([
                {
                  divisionId: row.divisionId,
                  divisionName: row.divisionName,
                  subtype: row.subtype,
                  sport: row.sport,
                  totalMeters: row.totalMeters,
                  coveredMeters: row.coveredMeters,
                  bbox: row.bbox,
                },
              ]).catch(() => {});
            }
          }
        }
      }
    } finally {
      if (mountedRef.current) setLoadingCityName(null);
    }

    return Array.from(discoveredByName.values());
  }, [user]);

  const hydrate = useCallback(async () => {
    try {
      const local = await loadCachedCities().catch(() => []);
      if (!mountedRef.current) return;
      let latestRows = dedupeCities(local);
      if (latestRows.length > 0) {
        setCities(latestRows);
      }

      if (user) {
        const cloud = await fetchCloudCoverage().catch(() => []);
        if (!mountedRef.current) return;
        if (cloud.length > 0) {
          const byName = new Map(local.map((l) => [normalizeName(l.divisionName), l]));
          const merged = cloud
            .filter((r) => r.subtype === 'city')
            .map((r) => {
              const cached = byName.get(normalizeName(r.divisionName));
              return {
                ...r,
                country: cached?.country ?? r.country,
                geometry: cached?.geometry ?? r.geometry,
                bbox: cached?.bbox ?? r.bbox,
              };
            });
          latestRows = dedupeCities(merged);
          setCities(latestRows);
        }
      }

      if (latestRows.length === 0 && activitiesRef.current.length > 0) {
        const discovered = await discoverCitiesFromActivities();
        if (!mountedRef.current) return;
        if (discovered.length > 0) {
          latestRows = dedupeCities([...discovered, ...latestRows]);
          setCities(latestRows);
        }
      }

      // Hydrate missing city polygons, bboxes & country codes across all regional activity clusters
      const missingGeom = latestRows.filter((r) => !r.geometry || !r.bbox || !r.country);
      if (missingGeom.length > 0) {
        void (async () => {
          const clusters = clusterActivityRegions(activitiesRef.current);
          const byNormName = new Map<
            string,
            {
              id: string;
              name: string;
              country?: string;
              geometry: any;
              bbox: [number, number, number, number];
            }
          >();
          for (const cluster of clusters.slice(0, 10)) {
            const polys = await fetchOvertureCityPolygons(cluster.bbox);
            for (const p of polys) {
              const k = normalizeName(p.name);
              if (!byNormName.has(k)) byNormName.set(k, p);
            }
          }

          const hydrated: CachedCityAnalyticsRow[] = [];
          for (const row of missingGeom) {
            if (!mountedRef.current) return;
            const match = byNormName.get(normalizeName(row.divisionName));
            let geometry = row.geometry ?? match?.geometry ?? null;
            let bbox = row.bbox ?? match?.bbox ?? undefined;
            const country = row.country ?? match?.country;
            if (!isValidCountryCode(country)) {
              // Skip legacy/sub-municipal rows (e.g. old freguesias/comarcas) that do not match any valid Overture city
              continue;
            }
            if (!geometry || !bbox) {
              const fb = await fetchCityBoundaryFallback(row.divisionName);
              if (fb) {
                geometry = fb.geometry;
                bbox = fb.bbox;
              }
            }
            if (geometry && bbox) {
              const updated: CachedCityAnalyticsRow = { ...row, geometry, bbox, country };
              hydrated.push(updated);
              if (mountedRef.current) {
                setCities((prev) =>
                  prev.map((c) =>
                    normalizeName(c.divisionName) === normalizeName(row.divisionName)
                      ? { ...c, geometry, bbox, country }
                      : c,
                  ),
                );
              }
            }
          }
          if (hydrated.length > 0) {
            await saveCachedCities(hydrated).catch(() => {});
            if (
              !hasAutoFocusedRef.current &&
              !useMobileStore.getState().sharedMapCamera &&
              hydrated[0].bbox &&
              mountedRef.current
            ) {
              hasAutoFocusedRef.current = true;
              const [w, s, e, n] = hydrated[0].bbox;
              setFocusTarget({
                lat: (s + n) / 2,
                lng: (w + e) / 2,
                zoom: 11.8,
                nonce: Date.now(),
              });
            }
          }
        })();
      } else if (
        latestRows[0]?.bbox &&
        !hasAutoFocusedRef.current &&
        !useMobileStore.getState().sharedMapCamera
      ) {
        hasAutoFocusedRef.current = true;
        const [w, s, e, n] = latestRows[0].bbox;
        setFocusTarget({ lat: (s + n) / 2, lng: (w + e) / 2, zoom: 11.8, nonce: Date.now() });
      }
    } catch {
      // Non-fatal: keep cached rows visible
    }
  }, [user, discoverCitiesFromActivities]);

  useEffect(() => {
    queueMicrotask(() => {
      void hydrate();
    });
  }, [hydrate]);

  const handleSelectCity = async (city: CachedCityAnalyticsRow) => {
    await Haptics.selectionAsync();
    const key = normalizeName(city.divisionName || city.divisionId);
    setSelectedId(key);
    sheetRef.current?.snapToIndex(0);

    let geometry = city.geometry;
    let bbox = city.bbox;

    if (Array.isArray(bbox) && bbox.length === 4) {
      const [w, s, e, n] = bbox;
      setFocusTarget({
        lat: (s + n) / 2,
        lng: (w + e) / 2,
        zoom: 12.6,
        nonce: Date.now(),
      });
    }

    if (
      geometry &&
      bbox &&
      ((isNativeFogTilesAvailable && cityStreetsTile?.cityKey === key && cityStreetsTile.url) ||
        (!isNativeFogTilesAvailable &&
          selectedStreets?.cityKey === key &&
          (selectedStreets.covered.length > 0 || selectedStreets.uncovered.length > 0)))
    ) {
      return;
    }

    setLoadingCityName(city.divisionName);
    try {
      // Ensure geometry & bbox exist even for cloud-synced rows that arrived without bbox
      if (!geometry || !bbox) {
        const clusters = clusterActivityRegions(activitiesRef.current);
        for (const cluster of clusters.slice(0, 10)) {
          const polys = await fetchOvertureCityPolygons(cluster.bbox);
          const match = polys.find(
            (p) => normalizeName(p.name) === normalizeName(city.divisionName),
          );
          if (match) {
            geometry = match.geometry;
            bbox = match.bbox;
            break;
          }
        }
        if (!geometry || !bbox) {
          const fb = await fetchCityBoundaryFallback(city.divisionName);
          if (fb) {
            geometry = fb.geometry;
            bbox = fb.bbox;
          }
        }
      }

      if (!geometry || !bbox) return;

      const [w, s, e, n] = bbox;
      setFocusTarget({
        lat: (s + n) / 2,
        lng: (w + e) / 2,
        zoom: 12.6,
        nonce: Date.now(),
      });

      const grid = buildActivitySegmentGrid(toLatLngPolylines(activitiesRef.current));
      if (isNativeFogTilesAvailable) {
        const cov = await computeCityCoverageChunked(geometry, bbox, city.sport, grid, false, true);
        if (cov && mountedRef.current) {
          const url = await setCityStreetsTiles(
            cov.coveredPolylines ?? [],
            cov.uncoveredPolylines ?? [],
          );
          if (mountedRef.current) {
            cityStreetsGenRef.current += 1;
            setCityStreetsTile(url ? { cityKey: key, url, gen: cityStreetsGenRef.current } : null);
          }
        }
      } else {
        const cov = await computeCityCoverageChunked(geometry, bbox, city.sport, grid, true, false);
        if (cov && mountedRef.current) {
          setSelectedStreets({
            cityKey: key,
            covered: cov.coveredSegments,
            uncovered: cov.uncoveredSegments,
          });
        }
      }

      const updatedRow: CachedCityAnalyticsRow = {
        ...city,
        geometry,
        bbox,
      };

      setCities((prev) =>
        prev.map((c) => (normalizeName(c.divisionName || c.divisionId) === key ? updatedRow : c)),
      );
      await saveCachedCities([updatedRow]).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load city streets.';
      Alert.alert(city.divisionName, msg);
    } finally {
      setLoadingCityName(null);
    }
  };

  const sortedCities = useMemo(() => {
    return filterValidCities(cities).sort((a, b) => {
      if (sortMode === 'name') return a.divisionName.localeCompare(b.divisionName);
      if (sortMode === 'distance') return b.coveredMeters - a.coveredMeters;
      return getPct(b) - getPct(a);
    });
  }, [cities, sortMode]);

  const cityPolygons = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: 'FeatureCollection',
      features: sortedCities
        .filter((c) => c.geometry)
        .map((c) => ({
          type: 'Feature',
          properties: { color: colorForPct(getPct(c)) },
          geometry: c.geometry,
        })),
    };
  }, [sortedCities]);

  const cityBadges = useMemo<CityBadgeMarker[]>(() => {
    return sortedCities
      .filter((c) => Array.isArray(c.bbox) && c.bbox.length === 4)
      .map((c) => {
        const [w, s, e, n] = c.bbox!;
        const pct = getPct(c);
        return {
          id: normalizeName(c.divisionName || c.divisionId),
          label: `${c.divisionName} · ${pct.toFixed(1)}%`,
          coord: [(w + e) / 2, (s + n) / 2],
          color: colorForPct(pct),
        };
      });
  }, [sortedCities]);

  const coveredStreets = useMemo<GeoJSON.FeatureCollection>(() => {
    const segs = selectedStreets?.cityKey === selectedId ? selectedStreets.covered : [];
    return {
      type: 'FeatureCollection',
      features: segs.map(([a, b]) => ({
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
    };
  }, [selectedStreets, selectedId]);

  const uncoveredStreets = useMemo<GeoJSON.FeatureCollection>(() => {
    const segs = selectedStreets?.cityKey === selectedId ? selectedStreets.uncovered : [];
    return {
      type: 'FeatureCollection',
      features: segs.map(([a, b]) => ({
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
    };
  }, [selectedStreets, selectedId]);

  const countryGroups = useMemo(() => {
    return groupCitiesByCountry(
      sortedCities,
      (code) => countryLabel(code, i18n.language),
      (code) => countryFlag(code),
    );
  }, [sortedCities, i18n.language]);

  const visibleCountryGroups = useMemo(() => {
    if (!selectedCountry) return countryGroups;
    return countryGroups.filter((g) => g.code === selectedCountry);
  }, [countryGroups, selectedCountry]);

  const progressStats = useMemo(
    () => computeProgressStats(activities, cities, catEncounters.length),
    [activities, cities, catEncounters.length],
  );

  const catCounts = useMemo(() => {
    let cappuccino = 0;
    let limoncello = 0;
    for (const e of catEncounters) {
      if (e.catId === 'limoncello') limoncello++;
      else cappuccino++;
    }
    return { cappuccino, limoncello };
  }, [catEncounters]);

  const currentCity = useMemo(() => {
    if (sortedCities.length === 0) return null;
    const refPoint = livePosition
      ? { lat: livePosition.lat, lng: livePosition.lng }
      : lastKnownCenter
        ? { lat: lastKnownCenter[1], lng: lastKnownCenter[0] }
        : null;
    if (refPoint) {
      const matched = sortedCities.find(
        (c) => c.geometry && pointInGeometry(refPoint.lat, refPoint.lng, c.geometry),
      );
      if (matched) return matched;
    }
    return sortedCities[0];
  }, [sortedCities, livePosition, lastKnownCenter]);

  const recentFallbackActivities = useMemo(() => {
    return [...activities]
      .sort((a, b) => Date.parse(b.importedAt || '') - Date.parse(a.importedAt || ''))
      .slice(0, 15);
  }, [activities]);

  const cycleSort = () => {
    void Haptics.selectionAsync();
    setSortMode((m) => (m === 'pct' ? 'distance' : m === 'distance' ? 'name' : 'pct'));
  };

  return (
    <View style={styles.root}>
      <RotasMap
        isAnalyticsMode={true}
        livePosition={livePosition}
        deviceHeading={deviceHeading}
        cityPolygons={cityPolygons}
        cityBadges={cityBadges}
        onCityBadgePress={(key) => {
          const found = sortedCities.find(
            (c) => normalizeName(c.divisionName || c.divisionId) === key,
          );
          if (found) void handleSelectCity(found);
        }}
        coveredStreets={coveredStreets}
        uncoveredStreets={uncoveredStreets}
        cityStreetsTileUrl={cityStreetsTile?.url ?? null}
        cityStreetsGen={cityStreetsTile?.gen ?? 0}
        focusTarget={focusTarget}
      />

      {/* Floating top HUD: Trophy/Badges glass button (left) + Streak & Weekly km pills */}
      <SafeAreaView style={styles.topHud} edges={['top']} pointerEvents="box-none">
        <View style={styles.topHudRow} pointerEvents="box-none">
          <GlassSurface isInteractive style={styles.trophyGlass}>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setBadgesModalOpen(true);
              }}
              style={styles.trophyBtn}
              accessibilityLabel={t('progress.badgesTab')}
            >
              <Ionicons name="trophy" size={19} color="#d97706" />
            </Pressable>
          </GlassSurface>

          <View style={styles.floatingStatsRow} pointerEvents="box-none">
            <GlassSurface style={styles.floatingStatGlass}>
              <View style={styles.floatingStatPill}>
                <Ionicons name="flame" size={13} color="#ea580c" />
                <Text style={styles.floatingStatText} numberOfLines={1}>
                  {t('progress.streakDays', { count: progressStats.currentStreakDays })}
                </Text>
              </View>
            </GlassSurface>
            <GlassSurface style={styles.floatingStatGlass}>
              <View style={styles.floatingStatPill}>
                <Ionicons name="compass-outline" size={13} color="#4a6b46" />
                <Text style={styles.floatingStatText} numberOfLines={1}>
                  {t('progress.thisWeek', { km: progressStats.weeklyKm.toFixed(1) })}
                </Text>
              </View>
            </GlassSurface>
          </View>
        </View>
      </SafeAreaView>

      {loadingCityName && (
        <View style={styles.loadingPill}>
          <ActivityIndicator size="small" color="#4a6b46" />
          <Text style={styles.loadingText}>
            {t('mobile.loadingCity', { city: loadingCityName })}
          </Text>
        </View>
      )}

      {/* Thumb-zone Locate Me glass button — smoothly glides 12px above the draggable Progress sheet */}
      <Reanimated.View style={[styles.locateWrap, locateAnimStyle]} pointerEvents="box-none">
        <GlassSurface isInteractive style={styles.locateGlass}>
          <Pressable
            onPress={() => void handleLocateMe()}
            disabled={isLocating}
            style={styles.locateBtn}
            accessibilityLabel={t('map.locateMe')}
          >
            {isLocating ? (
              <ActivityIndicator size="small" color="#1c1917" />
            ) : (
              <Ionicons name="locate" size={20} color="#1c1917" />
            )}
          </Pressable>
        </GlassSurface>
      </Reanimated.View>

      <BottomSheet
        ref={sheetRef}
        index={1}
        snapPoints={snapPoints}
        animatedPosition={sheetPos}
        detached={true}
        bottomInset={98}
        style={styles.sheetOuter}
        backgroundStyle={styles.sheetBg}
        handleIndicatorStyle={styles.sheetHandle}
      >
        <View style={styles.sheetHeader}>
          <Text style={styles.title}>{t('nav.analytics')}</Text>

          {/* Cities | Recent switcher */}
          <View style={styles.tabSegWrap}>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setActiveTab('cities');
              }}
              style={[styles.tabSegBtn, activeTab === 'cities' && styles.tabSegBtnActive]}
            >
              <Text
                style={[styles.tabSegText, activeTab === 'cities' && styles.tabSegTextActive]}
                numberOfLines={1}
              >
                {t('progress.citiesTab')} ({sortedCities.length})
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setActiveTab('recent');
              }}
              style={[styles.tabSegBtn, activeTab === 'recent' && styles.tabSegBtnActive]}
            >
              <Text
                style={[styles.tabSegText, activeTab === 'recent' && styles.tabSegTextActive]}
                numberOfLines={1}
              >
                {t('progress.recentTab')}
              </Text>
            </Pressable>
          </View>
        </View>

        <BottomSheetScrollView
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        >
          {activeTab === 'cities' ? (
            <>
              {currentCity && (
                <Pressable
                  onPress={() => void handleSelectCity(currentCity)}
                  style={styles.spotlightCard}
                >
                  <View style={styles.spotlightHeader}>
                    <Text style={styles.spotlightCaption}>{t('progress.currentCity')}</Text>
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        void Haptics.selectionAsync();
                        router.push('/(tabs)/planner' as Href);
                      }}
                      style={styles.planNearbyPill}
                      hitSlop={6}
                    >
                      <Ionicons name="navigate-outline" size={12} color="#ffffff" />
                      <Text style={styles.planNearbyText}>{t('progress.planNearby')}</Text>
                    </Pressable>
                  </View>
                  <View style={styles.spotlightTitleRow}>
                    <Text style={styles.spotlightCityName} numberOfLines={1}>
                      {countryFlag(currentCity.country)} {currentCity.divisionName}
                    </Text>
                    <Text style={styles.spotlightPct}>{getPct(currentCity).toFixed(1)}%</Text>
                  </View>
                  <View style={styles.spotlightBarTrack}>
                    <View
                      style={[
                        styles.spotlightBarFill,
                        {
                          width: `${Math.max(0, Math.min(100, getPct(currentCity)))}%`,
                          backgroundColor: colorForPct(getPct(currentCity)),
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.spotlightSub}>
                    {(currentCity.coveredMeters / 1000).toFixed(1)} /{' '}
                    {(currentCity.totalMeters / 1000).toFixed(1)} km
                  </Text>
                </Pressable>
              )}

              <View style={styles.citiesToolbarRow}>
                {countryGroups.length > 1 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.countryChipRow}
                    style={{ flex: 1 }}
                  >
                    <Pressable
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedCountry(null);
                      }}
                      style={[
                        styles.countryChip,
                        selectedCountry === null && styles.countryChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.countryChipText,
                          selectedCountry === null && styles.countryChipTextActive,
                        ]}
                      >
                        {t('activities.all')} ({sortedCities.length})
                      </Text>
                    </Pressable>
                    {countryGroups.map((g) => {
                      const active = selectedCountry === g.code;
                      return (
                        <Pressable
                          key={g.code}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setSelectedCountry(active ? null : g.code);
                            const firstBbox = g.cities.find((c) => c.bbox)?.bbox;
                            if (!active && firstBbox) {
                              const [w, s, e, n] = firstBbox;
                              setFocusTarget({
                                lat: (s + n) / 2,
                                lng: (w + e) / 2,
                                zoom: 11.4,
                                nonce: Date.now(),
                              });
                            }
                          }}
                          style={[styles.countryChip, active && styles.countryChipActive]}
                        >
                          <Text
                            style={[styles.countryChipText, active && styles.countryChipTextActive]}
                          >
                            {g.flag} {g.label} ({g.cities.length})
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : (
                  <View style={{ flex: 1 }} />
                )}
                {sortedCities.length > 1 && (
                  <Pressable onPress={cycleSort} style={styles.sortPill}>
                    <Ionicons name="swap-vertical" size={12} color="#57534e" />
                    <Text style={styles.sortText}>
                      {sortMode === 'pct' ? '%' : sortMode === 'distance' ? 'km' : 'A–Z'}
                    </Text>
                  </Pressable>
                )}
              </View>

              {visibleCountryGroups.map((group) => (
                <View key={group.code} style={{ gap: 8 }}>
                  {countryGroups.length > 1 && !selectedCountry && (
                    <Text style={styles.countrySectionHeader}>
                      {group.flag} {group.label} · {group.cities.length}
                    </Text>
                  )}
                  {group.cities.map((c) => {
                    const key = normalizeName(c.divisionName || c.divisionId);
                    const pct = getPct(c);
                    const active = key === selectedId;
                    return (
                      <Pressable
                        key={key}
                        onPress={() => void handleSelectCity(c)}
                        style={[styles.card, active && styles.cardActive]}
                      >
                        <View style={styles.cardTop}>
                          <Text style={styles.cityName}>{c.divisionName}</Text>
                          <Text style={[styles.pctPill, { backgroundColor: colorForPct(pct) }]}>
                            {pct.toFixed(1)}%
                          </Text>
                        </View>
                        <Text style={styles.cardSub}>
                          {(c.coveredMeters / 1000).toFixed(1)} /{' '}
                          {(c.totalMeters / 1000).toFixed(1)} km
                        </Text>
                        <View style={styles.cityBarTrack}>
                          <View
                            style={[
                              styles.cityBarFill,
                              {
                                width: `${Math.max(0, Math.min(100, pct))}%`,
                                backgroundColor: colorForPct(pct),
                              },
                            ]}
                          />
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </>
          ) : (
            <View style={{ gap: 8 }}>
              {recentImpacts.length > 0 ? (
                recentImpacts.map((item) => (
                  <View key={item.id} style={styles.recentCard}>
                    <View style={styles.recentTopRow}>
                      <Text style={styles.recentTitle} numberOfLines={1}>
                        {item.title}
                      </Text>
                      {item.newKm > 0 && (
                        <View style={styles.newKmPill}>
                          <Text style={styles.newKmPillText}>
                            {t('progress.newKmTag', { km: item.newKm.toFixed(2) })}
                          </Text>
                        </View>
                      )}
                    </View>
                    <View style={styles.recentMetaRow}>
                      <Text style={styles.recentMetaText}>
                        {formatImpactDate(item.dateIso, i18n.language)}
                        {' · '}
                        {item.distanceKm.toFixed(1)} km
                      </Text>
                      {item.cityName ? (
                        <Text style={styles.recentCityDelta} numberOfLines={1}>
                          {item.cityName}
                          {typeof item.deltaPct === 'number' && item.deltaPct > 0
                            ? ` +${item.deltaPct < 0.1 ? item.deltaPct.toFixed(3) : item.deltaPct.toFixed(2)}%`
                            : ''}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ))
              ) : recentFallbackActivities.length > 0 ? (
                <>
                  <Text style={styles.recentHint}>{t('progress.noRecentImpacts')}</Text>
                  {recentFallbackActivities.map((act) => (
                    <View key={act.id} style={styles.recentCard}>
                      <Text style={styles.recentTitle} numberOfLines={1}>
                        {act.name}
                      </Text>
                      <Text style={styles.recentMetaText}>
                        {formatImpactDate(act.importedAt, i18n.language)}
                      </Text>
                    </View>
                  ))}
                </>
              ) : (
                <View style={styles.emptyRecentCard}>
                  <Ionicons name="footsteps-outline" size={24} color="#78716c" />
                  <Text style={styles.recentHint}>{t('progress.noRecentImpacts')}</Text>
                </View>
              )}
            </View>
          )}
        </BottomSheetScrollView>
      </BottomSheet>

      {/* Native iOS pageSheet modal for RPG Mastery Badges (launched from floating Trophy button) */}
      <Modal
        visible={badgesModalOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setBadgesModalOpen(false)}
      >
        <SafeAreaView style={styles.badgesModalRoot} edges={['top', 'bottom']}>
          <View style={styles.badgesModalHeader}>
            <Text style={styles.badgesModalTitle}>{t('progress.badgesTab')}</Text>
            <Pressable
              onPress={() => setBadgesModalOpen(false)}
              style={styles.badgesModalCloseBtn}
              hitSlop={8}
            >
              <Ionicons name="close" size={18} color="#1c1917" />
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={styles.badgesModalScroll}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.explorerBanner}>
              <View style={styles.explorerBannerTop}>
                <View style={styles.explorerCrest}>
                  <Ionicons name="shield-checkmark" size={18} color="#fbbf24" />
                  <Text style={styles.explorerLevelText}>
                    {t('progress.explorerLevel', { level: progressStats.explorerLevel })}
                  </Text>
                </View>
                <Text style={styles.explorerSubCount}>
                  {progressStats.explorerLevel}/{progressStats.maxExplorerLevel}
                </Text>
              </View>
              <View style={styles.explorerBarTrack}>
                <View
                  style={[
                    styles.explorerBarFill,
                    {
                      width: `${Math.round(
                        (progressStats.explorerLevel /
                          Math.max(1, progressStats.maxExplorerLevel)) *
                          100,
                      )}%`,
                    },
                  ]}
                />
              </View>
            </View>

            {/* Cappuccino & Limoncello Street Encounters collection */}
            <View style={styles.catCollectionCard}>
              <View style={styles.catCollectionHeader}>
                <Ionicons name="paw" size={16} color="#d97706" />
                <Text style={styles.catCollectionTitle}>{t('encounters.collectionTitle')}</Text>
              </View>
              <View style={styles.catCollectionRow}>
                <View style={styles.catTile}>
                  <Image
                    source={require('../../assets/mascot/splash-mascot.png')}
                    style={styles.catTileImg}
                    resizeMode="contain"
                  />
                  <Text style={styles.catTileName}>Cappuccino</Text>
                  <Text style={styles.catTileCount}>× {catCounts.cappuccino}</Text>
                </View>
                <View style={styles.catTile}>
                  <Image
                    source={require('../../assets/mascot/limoncello.png')}
                    style={styles.catTileImg}
                    resizeMode="contain"
                  />
                  <Text style={styles.catTileName}>Limoncello</Text>
                  <Text style={[styles.catTileCount, { color: '#b45309' }]}>
                    × {catCounts.limoncello}
                  </Text>
                </View>
              </View>
            </View>

            <View style={styles.badgeGrid}>
              {progressStats.badges.map((b, idx) => {
                const visuals = getTierVisuals(b.tier);
                return (
                  <Pressable
                    key={b.id}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setBadgesModalOpen(false);
                      setTimeout(() => setCelebrationIndex(idx), 180);
                    }}
                    style={[
                      styles.badgeCard,
                      b.unlocked
                        ? { borderColor: visuals.border, borderWidth: 1.5 }
                        : styles.badgeCardLocked,
                    ]}
                  >
                    <View style={styles.badgeTopRow}>
                      <View
                        style={[
                          styles.badgeIconCircle,
                          {
                            backgroundColor: b.unlocked ? visuals.bg : '#e7e5e4',
                            borderWidth: b.unlocked ? 1.5 : 0,
                            borderColor: visuals.border,
                          },
                        ]}
                      >
                        <Ionicons
                          name={b.icon}
                          size={18}
                          color={b.unlocked ? visuals.text : '#78716c'}
                        />
                      </View>
                      <View
                        style={[
                          styles.badgeLvPill,
                          {
                            backgroundColor: b.unlocked
                              ? 'rgba(28, 25, 23, 0.08)'
                              : 'rgba(120, 113, 108, 0.12)',
                          },
                        ]}
                      >
                        <Text style={styles.badgeLvText}>Lv.{b.level}</Text>
                      </View>
                    </View>
                    <Text
                      style={[styles.badgeName, !b.unlocked && styles.badgeNameLocked]}
                      numberOfLines={1}
                    >
                      {t(`progress.mastery.${b.id}`)}
                    </Text>
                    <Text style={styles.badgeTierLabel} numberOfLines={1}>
                      {t(`progress.tiers.${b.tier}`)}
                    </Text>
                    <View style={styles.badgeBarBg}>
                      <View
                        style={[
                          styles.badgeBarFill,
                          {
                            width: `${Math.round(b.progress * 100)}%`,
                            backgroundColor: b.unlocked ? visuals.bgInner : '#a8a29e',
                          },
                        ]}
                      />
                    </View>
                    <Text style={styles.badgeMeta}>
                      {b.nextThreshold === null
                        ? t('progress.maxLevel')
                        : `${b.currentText} / ${b.targetText}`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <BadgeCelebrationModal
        visible={celebrationIndex !== null}
        slides={masteryBadgesToSlides(progressStats.badges)}
        initialIndex={celebrationIndex ?? 0}
        onClose={() => setCelebrationIndex(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  loadingPill: {
    position: 'absolute',
    top: 112,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(246,244,238,0.96)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 4,
  },
  loadingText: { fontSize: 12, fontWeight: '700', color: '#1c1917' },
  sheetOuter: {
    marginHorizontal: 14,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  sheetBg: {
    backgroundColor: '#f6f4ee',
    borderRadius: 26,
  },
  sheetHandle: {
    backgroundColor: '#d6d1c6',
    width: 38,
  },
  sheetHeader: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 10,
  },
  statsStrip: {
    flexDirection: 'row',
    gap: 6,
  },
  statChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ffffff',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#eae6dc',
  },
  statChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1c1917',
    fontVariant: ['tabular-nums'],
  },
  tabSegWrap: {
    flexDirection: 'row',
    backgroundColor: '#eae6dc',
    borderRadius: 999,
    padding: 3,
    gap: 3,
  },
  tabSegBtn: {
    flex: 1,
    height: 32,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabSegBtnActive: {
    backgroundColor: '#1c1917',
  },
  tabSegText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#57534e',
  },
  tabSegTextActive: {
    color: '#ffffff',
  },
  badgeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  badgeCard: {
    width: '48.5%',
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#d9e5d6',
    gap: 6,
  },
  badgeCardLocked: {
    backgroundColor: '#f9f8f4',
    borderColor: '#eae6dc',
    opacity: 0.85,
  },
  badgeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  badgeIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1c1917',
  },
  badgeNameLocked: {
    color: '#57534e',
  },
  badgeBarBg: {
    height: 5,
    borderRadius: 3,
    backgroundColor: '#eae6dc',
    overflow: 'hidden',
  },
  badgeBarFill: {
    height: 5,
    borderRadius: 3,
  },
  badgeMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: '#78716c',
    fontVariant: ['tabular-nums'],
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 20,
    gap: 8,
  },
  countryChipRow: {
    flexDirection: 'row',
    gap: 6,
    paddingBottom: 4,
  },
  countryChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
  },
  countryChipActive: {
    backgroundColor: '#4a6b46',
  },
  countryChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403c',
  },
  countryChipTextActive: {
    color: '#ffffff',
  },
  countrySectionHeader: {
    fontSize: 12,
    fontWeight: '800',
    color: '#57534e',
    marginTop: 6,
    marginLeft: 2,
  },
  kpiRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  title: { fontSize: 16, fontWeight: '800', color: '#1c1917' },
  kpiSub: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4a6b46',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  sortPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 18,
    backgroundColor: '#eae6dc',
  },
  sortText: { fontSize: 12, fontWeight: '700', color: '#57534e' },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#e5efe4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    padding: 12,
    borderRadius: 16,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#eae6dc',
  },
  cardActive: { borderColor: '#4a6b46', backgroundColor: '#f0fdf4' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cityName: { fontSize: 14, fontWeight: '700', color: '#1c1917' },
  pctPill: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
    fontVariant: ['tabular-nums'],
  },
  cardSub: { fontSize: 12, color: '#57534e', marginTop: 4, fontVariant: ['tabular-nums'] },
  cityBarTrack: {
    height: 5,
    borderRadius: 999,
    backgroundColor: '#e7e5e4',
    overflow: 'hidden',
    marginTop: 7,
  },
  cityBarFill: {
    height: '100%',
    borderRadius: 999,
  },
  locateWrap: {
    position: 'absolute',
    right: 14,
    zIndex: 12,
  },
  locateGlass: {
    width: 46,
    height: 46,
    borderRadius: 23,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  locateBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spotlightCard: {
    backgroundColor: '#f0f7ef',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#c9dec6',
    gap: 6,
  },
  spotlightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  spotlightCaption: {
    fontSize: 11,
    fontWeight: '800',
    color: '#4a6b46',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  planNearbyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#4a6b46',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  planNearbyText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#ffffff',
  },
  spotlightTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  spotlightCityName: {
    flex: 1,
    fontSize: 17,
    fontWeight: '800',
    color: '#1c1917',
  },
  spotlightPct: {
    fontSize: 20,
    fontWeight: '800',
    color: '#2f4c2c',
    fontVariant: ['tabular-nums'],
  },
  spotlightBarTrack: {
    height: 7,
    borderRadius: 999,
    backgroundColor: '#dce8da',
    overflow: 'hidden',
  },
  spotlightBarFill: {
    height: '100%',
    borderRadius: 999,
  },
  spotlightSub: {
    fontSize: 12,
    fontWeight: '600',
    color: '#44403c',
    fontVariant: ['tabular-nums'],
  },
  recentCard: {
    padding: 12,
    borderRadius: 16,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#eae6dc',
    gap: 5,
  },
  recentTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  recentTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: '#1c1917',
  },
  newKmPill: {
    backgroundColor: '#e7f5e5',
    borderWidth: 1,
    borderColor: '#bbf0b7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  newKmPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#15803d',
    fontVariant: ['tabular-nums'],
  },
  recentMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  recentMetaText: {
    fontSize: 12,
    color: '#57534e',
    fontVariant: ['tabular-nums'],
  },
  recentCityDelta: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4a6b46',
    maxWidth: '48%',
    fontVariant: ['tabular-nums'],
  },
  recentHint: {
    fontSize: 12,
    color: '#78716c',
    textAlign: 'center',
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  emptyRecentCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#eae6dc',
    padding: 20,
    alignItems: 'center',
    gap: 8,
  },
  badgeLvPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  badgeLvText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1c1917',
    fontVariant: ['tabular-nums'],
  },
  badgeTierLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#78716c',
    marginTop: -2,
  },
  explorerBanner: {
    backgroundColor: '#1c1917',
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  explorerBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  explorerCrest: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  explorerLevelText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#ffffff',
  },
  explorerSubCount: {
    fontSize: 12,
    fontWeight: '700',
    color: '#a8a29e',
    fontVariant: ['tabular-nums'],
  },
  explorerBarTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.16)',
    overflow: 'hidden',
  },
  explorerBarFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: '#fbbf24',
  },
  topHud: {
    position: 'absolute',
    top: 8,
    left: 14,
    right: 14,
    zIndex: 15,
  },
  topHudRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  trophyGlass: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  trophyBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  floatingStatsRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  floatingStatGlass: {
    borderRadius: 999,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  floatingStatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  floatingStatText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1c1917',
    fontVariant: ['tabular-nums'],
  },
  citiesToolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  badgesModalRoot: {
    flex: 1,
    backgroundColor: '#f6f4ee',
  },
  badgesModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e5e0d5',
  },
  badgesModalTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#1c1917',
  },
  badgesModalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgesModalScroll: {
    padding: 16,
    gap: 14,
    paddingBottom: 40,
  },
  catCollectionCard: {
    backgroundColor: '#ffffff',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#eae6dc',
    gap: 10,
  },
  catCollectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  catCollectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1c1917',
  },
  catCollectionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  catTile: {
    flex: 1,
    backgroundColor: '#f9f8f4',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: '#eae6dc',
  },
  catTileImg: {
    width: 54,
    height: 54,
  },
  catTileName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1c1917',
  },
  catTileCount: {
    fontSize: 12,
    fontWeight: '800',
    color: '#4a6b46',
    fontVariant: ['tabular-nums'],
  },
});
