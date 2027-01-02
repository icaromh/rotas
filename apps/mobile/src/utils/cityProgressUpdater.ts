import {
  buildActivitySegmentGrid,
  computeGeometryBbox,
  createDivisionCoverageAccumulator,
  haversineMeters,
  pointInGeometry,
  splitBboxIntoRoadChunks,
  type LocalActivity,
  type PolygonGeometry,
} from '@rotas/core';
import { fetchWithApiFallback } from '../api/config';
import { getAuthToken, saveCloudCoverage } from '../api/client';
import {
  loadAllPrefs,
  loadCachedCities,
  loadCatEncounters,
  saveCachedCities,
  saveCatEncounter,
  savePref,
  type CachedCityAnalyticsRow,
} from '../storage/db';
import { computeProgressStats, diffMasteryLevelUps, type MasteryLevelUp } from './achievements';
import {
  findDiscoveredCatSpawns,
  generateDailyCatSpawns,
  getTodayDateKey,
  type CatId,
} from './catEncounters';
import { useMobileStore } from '../store/useMobileStore';

export interface CityDelta {
  cityName: string;
  country?: string;
  beforeMeters: number;
  afterMeters: number;
  totalMeters: number;
  deltaMeters: number;
  beforePct: number;
  afterPct: number;
  deltaPct: number;
}

export interface ActivitySyncSummary {
  activityCount: number;
  singleTitle?: string;
  sport?: string;
  totalKm: number;
  newKm: number;
  dateLabel: string;
  cityDeltas: CityDelta[];
  newlyUnlockedBadges: string[];
  levelUps: MasteryLevelUp[];
  discoveredCats: CatId[];
  activityRoutes?: Array<[number, number][]>;
  explorerLevel?: number;
}

export interface RecentActivityImpact {
  id: string;
  title: string;
  dateIso: string;
  distanceKm: number;
  newKm: number;
  cityName?: string;
  cityCountry?: string;
  deltaPct?: number;
  sport?: string;
}

const RECENT_IMPACTS_KEY = 'recent_activity_impacts';
const MAX_RECENT_IMPACTS = 30;
const MAX_CITIES_PER_SYNC = 5;
const MAX_CHUNKS_PER_CITY = 16;
const CHUNK_FETCH_CONCURRENCY = 4;

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function activityDistanceKm(coords: [number, number][]): number {
  if (!coords || coords.length < 2) return 0;
  let meters = 0;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const cur = coords[i];
    const seg = haversineMeters({ lat: prev[1], lng: prev[0] }, { lat: cur[1], lng: cur[0] });
    if (Number.isFinite(seg) && seg < 5000) {
      meters += seg;
    }
  }
  return meters / 1000;
}

function formatShortDate(date: Date, includeYear: boolean): string {
  try {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(includeYear ? { year: 'numeric' } : {}),
    });
  } catch {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return includeYear ? `${y}-${m}-${d}` : `${m}-${d}`;
  }
}

function formatDateLabel(activities: LocalActivity[]): string {
  const validDates = activities
    .map((a) => new Date(a.importedAt))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => a.getTime() - b.getTime());

  if (validDates.length === 0) {
    return formatShortDate(new Date(), true);
  }
  if (validDates.length === 1) {
    return formatShortDate(validDates[0], true);
  }

  const first = validDates[0];
  const last = validDates[validDates.length - 1];
  const sameDay =
    first.getFullYear() === last.getFullYear() &&
    first.getMonth() === last.getMonth() &&
    first.getDate() === last.getDate();

  if (sameDay) {
    return formatShortDate(first, true);
  }

  const sameYear = first.getFullYear() === last.getFullYear();
  return `${formatShortDate(first, !sameYear)} – ${formatShortDate(last, !sameYear)}`;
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

function samplePointsFromActivities(activities: LocalActivity[]): [number, number][] {
  const pts: [number, number][] = [];
  for (const act of activities) {
    const coords = act.coordinates;
    if (!Array.isArray(coords) || coords.length === 0) continue;
    for (let i = 0; i < coords.length; i += 10) {
      pts.push(coords[i]);
    }
    const last = coords[coords.length - 1];
    if (pts[pts.length - 1] !== last) {
      pts.push(last);
    }
  }
  return pts;
}

function cityContainsAnyPoint(
  city: { geometry?: PolygonGeometry; bbox?: [number, number, number, number] },
  samplePts: [number, number][],
): boolean {
  if (samplePts.length === 0) return false;

  if (city.geometry) {
    const gb = computeGeometryBbox(city.geometry);
    for (const [lng, lat] of samplePts) {
      if (gb && (lat < gb[0] || lat > gb[2] || lng < gb[1] || lng > gb[3])) {
        continue;
      }
      if (pointInGeometry(lat, lng, city.geometry)) {
        return true;
      }
    }
    return false;
  }

  if (Array.isArray(city.bbox) && city.bbox.length === 4) {
    // CachedCityAnalyticsRow stores bbox as [w, s, e, n]
    const [w, s, e, n] = city.bbox;
    for (const [lng, lat] of samplePts) {
      if (lng >= w && lng <= e && lat >= s && lat <= n) {
        return true;
      }
    }
  }

  return false;
}

interface TargetCity {
  divisionId: string;
  divisionName: string;
  subtype: string;
  sport: string;
  country?: string;
  geometry: PolygonGeometry;
  /** Stored in [w, s, e, n] order to match CachedCityAnalyticsRow */
  bbox: [number, number, number, number];
  cached?: CachedCityAnalyticsRow;
}

async function fetchFallbackCitiesForActivity(
  activity: LocalActivity,
  samplePts: [number, number][],
): Promise<TargetCity[]> {
  if (!activity.coordinates || activity.coordinates.length === 0) return [];

  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  for (const [lng, lat] of activity.coordinates) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  if (minLat > maxLat) return [];

  const pad = 0.02;
  const bbox: [number, number, number, number] = [
    minLat - pad,
    minLng - pad,
    maxLat + pad,
    maxLng + pad,
  ];

  try {
    const res = await fetchWithApiFallback('/api/neighborhoods', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bbox, mode: 'cities' }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: any[] };
    const matched: TargetCity[] = [];
    const seen = new Set<string>();

    for (const feat of data.features || []) {
      const geom = feat?.geometry as PolygonGeometry | undefined;
      if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) continue;
      const subtype = feat.properties?.subtype;
      const country =
        typeof feat.properties?.country === 'string'
          ? feat.properties.country.toUpperCase()
          : undefined;
      if (country === 'PT' || country === 'HR') {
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
      const norm = normalizeName(name);
      if (seen.has(norm)) continue;

      const gb = computeGeometryBbox(geom);
      if (!gb) continue;
      const [s, w, n, e] = gb;

      if (!samplePts.some(([lng, lat]) => pointInGeometry(lat, lng, geom))) {
        continue;
      }

      seen.add(norm);
      matched.push({
        divisionId: String(feat.properties?.id || name),
        divisionName: name,
        subtype: 'city',
        sport: 'all',
        country,
        geometry: geom,
        bbox: [w, s, e, n],
      });
    }

    // Prefer larger municipalities first
    matched.sort((a, b) => {
      const areaA = (a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1]);
      const areaB = (b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1]);
      return areaB - areaA;
    });

    return matched;
  } catch {
    return [];
  }
}

async function fetchRoadChunk(
  chunk: [number, number, number, number],
  mode: 'bike' | 'walk',
): Promise<{ elements?: any[] } | null> {
  try {
    const res = await fetchWithApiFallback('/api/roads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bbox: chunk, mode, safety: 'any' }),
    });
    if (!res.ok) return null;
    return (await res.json()) as { elements?: any[] };
  } catch {
    return null;
  }
}

export async function loadRecentActivityImpacts(): Promise<RecentActivityImpact[]> {
  try {
    const prefs = await loadAllPrefs();
    const raw = prefs[RECENT_IMPACTS_KEY];
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentActivityImpact =>
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        typeof item.dateIso === 'string' &&
        typeof item.distanceKm === 'number' &&
        typeof item.newKm === 'number',
    );
  } catch {
    return [];
  }
}

export async function computeNewActivitiesImpact(
  newActivities: LocalActivity[],
  allActivities: LocalActivity[],
): Promise<ActivitySyncSummary> {
  if (newActivities.length === 0) {
    return {
      activityCount: 0,
      totalKm: 0,
      newKm: 0,
      dateLabel: '',
      cityDeltas: [],
      newlyUnlockedBadges: [],
      levelUps: [],
      discoveredCats: [],
    };
  }

  const totalKm = newActivities.reduce((sum, act) => sum + activityDistanceKm(act.coordinates), 0);
  const dateLabel = formatDateLabel(newActivities);

  const newIds = new Set(newActivities.map((a) => a.id));
  const beforeActivities = allActivities.filter((a) => !newIds.has(a.id));

  const cachedCities = await loadCachedCities().catch(() => []);
  const existingEncounters = await loadCatEncounters().catch(() => []);
  const beforeStats = computeProgressStats(
    beforeActivities,
    cachedCities,
    existingEncounters.length,
  );

  // Retroactively check if any imported/synced activity passed within 45m of Cappuccino or Limoncello
  const discoveredCatIds = new Set(existingEncounters.map((e) => e.id));
  const discoveredCats: CatId[] = [];
  for (const act of newActivities) {
    if (!Array.isArray(act.coordinates) || act.coordinates.length < 2) continue;
    const actDate = new Date(act.importedAt);
    const dateKey = Number.isNaN(actDate.getTime()) ? getTodayDateKey() : getTodayDateKey(actDate);
    const startPt = { lat: act.coordinates[0][1], lng: act.coordinates[0][0] };
    const spawns = generateDailyCatSpawns(startPt, beforeActivities, discoveredCatIds, dateKey);
    const latLngPts = act.coordinates.map(([lng, lat]) => ({ lat, lng }));
    const hits = findDiscoveredCatSpawns(latLngPts, spawns);
    for (const hit of hits) {
      discoveredCatIds.add(hit.id);
      discoveredCats.push(hit.catId);
      const record = {
        id: hit.id,
        catId: hit.catId,
        dateKey: hit.dateKey,
        lat: hit.lat,
        lng: hit.lng,
        discoveredAt: Number.isNaN(actDate.getTime())
          ? new Date().toISOString()
          : actDate.toISOString(),
      };
      await saveCatEncounter(record).catch(() => {});
      useMobileStore.getState().addCatEncounter(record);
    }
  }

  const samplePts = samplePointsFromActivities(newActivities);

  // Match touched cached cities (deduplicated by normalized name)
  const targetByName = new Map<string, TargetCity>();
  for (const city of cachedCities) {
    if (!city.geometry) continue;
    if (!cityContainsAnyPoint(city, samplePts)) continue;
    const norm = normalizeName(city.divisionName || city.divisionId);
    if (targetByName.has(norm)) continue;

    let bbox = city.bbox;
    if (!bbox) {
      const gb = computeGeometryBbox(city.geometry);
      if (!gb) continue;
      const [s, w, n, e] = gb;
      bbox = [w, s, e, n];
    }

    targetByName.set(norm, {
      divisionId: city.divisionId,
      divisionName: city.divisionName,
      subtype: city.subtype || 'city',
      sport: city.sport || 'all',
      country: city.country,
      geometry: city.geometry,
      bbox,
      cached: city,
    });
  }

  // Fallback query if no cached city matched
  if (targetByName.size === 0) {
    const firstWithCoords = newActivities.find(
      (a) => Array.isArray(a.coordinates) && a.coordinates.length > 0,
    );
    if (firstWithCoords) {
      const fallbackTargets = await fetchFallbackCitiesForActivity(firstWithCoords, samplePts);
      for (const target of fallbackTargets) {
        const norm = normalizeName(target.divisionName || target.divisionId);
        if (!targetByName.has(norm)) {
          targetByName.set(norm, target);
        }
      }
    }
  }

  const targets = Array.from(targetByName.values()).slice(0, MAX_CITIES_PER_SYNC);

  const cityDeltas: CityDelta[] = [];
  const updatedRows: CachedCityAnalyticsRow[] = [];

  if (targets.length > 0) {
    const afterGrid = buildActivitySegmentGrid(toLatLngPolylines(allActivities));
    const beforeGrid =
      beforeActivities.length > 0
        ? buildActivitySegmentGrid(toLatLngPolylines(beforeActivities))
        : null;

    for (const target of targets) {
      const [w, s, e, n] = target.bbox;
      const chunks = splitBboxIntoRoadChunks([s, w, n, e], target.geometry, 4).slice(
        0,
        MAX_CHUNKS_PER_CITY,
      );
      if (chunks.length === 0) continue;

      // collectSegments = false so zero street segment arrays are retained (OOM-safe)
      const afterAcc = createDivisionCoverageAccumulator(target.geometry, afterGrid, 28, false);
      const beforeAcc = beforeGrid
        ? createDivisionCoverageAccumulator(target.geometry, beforeGrid, 28, false)
        : null;

      let loadedAny = false;
      for (let i = 0; i < chunks.length; i += CHUNK_FETCH_CONCURRENCY) {
        const batch = chunks.slice(i, i + CHUNK_FETCH_CONCURRENCY);
        const results = await Promise.all(
          batch.map((chunk) => fetchRoadChunk(chunk, target.sport === 'bike' ? 'bike' : 'walk')),
        );
        for (const json of results) {
          if (json?.elements && json.elements.length > 0) {
            afterAcc.addRoadData(json);
            beforeAcc?.addRoadData(json);
            loadedAny = true;
          }
        }
      }

      if (!loadedAny) continue;
      const afterCov = afterAcc.getResult();
      if (afterCov.totalMeters <= 0) continue;

      const cached = target.cached;
      const canUseCachedBefore =
        cached &&
        cached.coveredMeters > 0 &&
        cached.totalMeters > 0 &&
        Math.abs(cached.totalMeters - afterCov.totalMeters) / afterCov.totalMeters <= 0.05;

      const beforeMeters = canUseCachedBefore
        ? cached.coveredMeters
        : beforeAcc
          ? beforeAcc.getResult().coveredMeters
          : 0;

      const totalMeters = afterCov.totalMeters;
      const afterMeters = afterCov.coveredMeters;
      const deltaMeters = Math.max(0, afterMeters - beforeMeters);
      const beforePct = totalMeters > 0 ? (beforeMeters / totalMeters) * 100 : 0;
      const afterPct = totalMeters > 0 ? (afterMeters / totalMeters) * 100 : 0;
      const deltaPct = Math.max(0, afterPct - beforePct);

      cityDeltas.push({
        cityName: target.divisionName,
        country: target.country,
        beforeMeters,
        afterMeters,
        totalMeters,
        deltaMeters,
        beforePct,
        afterPct,
        deltaPct,
      });

      updatedRows.push({
        divisionId: target.divisionId,
        divisionName: target.divisionName,
        subtype: target.subtype || 'city',
        sport: target.sport || 'all',
        country: target.country,
        totalMeters,
        coveredMeters: afterMeters,
        geometry: target.geometry,
        bbox: target.bbox,
      });
    }
  }

  // Sort city deltas with highest newly discovered distance first
  cityDeltas.sort((a, b) => b.deltaMeters - a.deltaMeters);

  if (updatedRows.length > 0) {
    await saveCachedCities(updatedRows).catch(() => {});
    const token = await getAuthToken().catch(() => null);
    if (token) {
      await saveCloudCoverage(
        updatedRows.map((row) => ({
          divisionId: row.divisionId,
          divisionName: row.divisionName,
          subtype: row.subtype,
          sport: row.sport,
          totalMeters: row.totalMeters,
          coveredMeters: row.coveredMeters,
          bbox: row.bbox,
        })),
      ).catch(() => {});
    }
  }

  // Merge updated rows into cachedCities for accurate post-sync badge diffing
  const mergedByKey = new Map<string, CachedCityAnalyticsRow>();
  for (const row of cachedCities) {
    mergedByKey.set(`${row.divisionId}:${row.sport}`, row);
  }
  for (const row of updatedRows) {
    mergedByKey.set(`${row.divisionId}:${row.sport}`, row);
  }
  const updatedAllCities = Array.from(mergedByKey.values());

  const afterStats = computeProgressStats(
    allActivities,
    updatedAllCities,
    existingEncounters.length + discoveredCats.length,
  );
  const levelUps = diffMasteryLevelUps(beforeStats, afterStats, dateLabel);
  const newlyUnlockedBadges = levelUps.map((u) => u.id);

  const totalDeltaMeters = cityDeltas.reduce((sum, d) => sum + d.deltaMeters, 0);
  const newKm = totalDeltaMeters / 1000;

  // Persist recent activity impact entry (prepended, capped at 30)
  const latestDateIso =
    newActivities
      .map((a) => a.importedAt)
      .filter((iso) => !Number.isNaN(Date.parse(iso)))
      .sort()
      .pop() || new Date().toISOString();

  const primaryDelta = cityDeltas[0];
  const impactEntry: RecentActivityImpact = {
    id:
      newActivities.length === 1
        ? newActivities[0].id
        : `batch:${newActivities[0].id}:${newActivities.length}`,
    title:
      newActivities.length === 1
        ? newActivities[0].name
        : `${newActivities[0].name} (+${newActivities.length - 1})`,
    dateIso: latestDateIso,
    distanceKm: totalKm,
    newKm,
    cityName: primaryDelta?.cityName,
    cityCountry: primaryDelta?.country,
    deltaPct: primaryDelta?.deltaPct,
    sport: newActivities.length === 1 ? newActivities[0].sport : undefined,
  };

  try {
    const existing = await loadRecentActivityImpacts();
    const deduped = existing.filter((item) => item.id !== impactEntry.id);
    const next = [impactEntry, ...deduped].slice(0, MAX_RECENT_IMPACTS);
    await savePref(RECENT_IMPACTS_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal persistence error
  }

  const activityRoutes = newActivities
    .filter((a) => Array.isArray(a.coordinates) && a.coordinates.length >= 2)
    .slice(0, 10)
    .map((a) => a.coordinates);

  return {
    activityCount: newActivities.length,
    singleTitle: newActivities.length === 1 ? newActivities[0].name : undefined,
    sport: newActivities.length === 1 ? newActivities[0].sport : undefined,
    totalKm,
    newKm,
    dateLabel,
    cityDeltas,
    newlyUnlockedBadges,
    levelUps,
    discoveredCats,
    activityRoutes,
    explorerLevel: afterStats.explorerLevel,
  };
}
