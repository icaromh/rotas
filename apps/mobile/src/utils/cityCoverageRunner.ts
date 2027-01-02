import {
  buildActivitySegmentGrid,
  computeGeometryBbox,
  createDivisionCoverageAccumulator,
  extractCompletedBlocksFromRoadData,
  pointInGeometry,
  splitBboxIntoRoadChunks,
  type LocalActivity,
} from '@rotas/core';
import { fetchWithApiFallback } from '../api/config';
import { saveCloudCoverage } from '../api/client';
import {
  saveCachedCities,
  saveCompletedBlocksForCity,
  type CachedCityAnalyticsRow,
} from '../storage/db';
import { useMobileStore } from '../store/useMobileStore';

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

interface ActivityRegionCluster {
  bbox: [number, number, number, number]; // [minLat, minLng, maxLat, maxLng]
  activities: LocalActivity[];
}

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
    const res = await fetchWithApiFallback('/api/neighborhoods', {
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

function toLatLngPolylines(acts: LocalActivity[]): [number, number][][] {
  return acts
    .filter((a) => Array.isArray(a.coordinates) && a.coordinates.length >= 2)
    .map((a) => a.coordinates.map(([lng, lat]) => [lat, lng] as [number, number]));
}

function blockCentroidKey(ring: [number, number][]): string {
  let sumLng = 0;
  let sumLat = 0;
  const n = Math.max(1, ring.length - 1);
  for (let i = 0; i < n; i++) {
    sumLng += ring[i][0];
    sumLat += ring[i][1];
  }
  return `${Math.round((sumLat / n) * 1e4)},${Math.round((sumLng / n) * 1e4)}`;
}

async function computeCityCoverageChunked(
  geometry: any,
  bbox: [number, number, number, number],
  grid: ReturnType<typeof buildActivitySegmentGrid>,
) {
  const [w, s, e, n] = bbox;
  const chunks = splitBboxIntoRoadChunks([s, w, n, e], geometry, 4);
  const acc = createDivisionCoverageAccumulator(geometry, grid, 24, false, 24_000, false);
  const completedBlockRings: [number, number][][] = [];
  const seenBlockKeys = new Set<string>();
  const MAX_CITY_BLOCKS = 2_500;
  let loadedCount = 0;
  const slicedChunks = chunks.slice(0, 16);
  for (let i = 0; i < slicedChunks.length; i++) {
    const chunk = slicedChunks[i];
    let res: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      res = await fetchWithApiFallback('/api/roads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bbox: chunk,
          mode: 'walk',
          safety: 'any',
        }),
      }).catch(() => null);
      if (res && res.ok) break;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
    }
    if (!res || !res.ok) continue;
    const json = (await res.json()) as { elements?: any[] };
    if (json.elements && json.elements.length > 0) {
      acc.addRoadData(json, slicedChunks.length - i);
      if (completedBlockRings.length < MAX_CITY_BLOCKS) {
        const chunkBlocks = extractCompletedBlocksFromRoadData(json.elements, grid, 24);
        for (const ring of chunkBlocks) {
          if (completedBlockRings.length >= MAX_CITY_BLOCKS) break;
          const k = blockCentroidKey(ring);
          if (!seenBlockKeys.has(k)) {
            seenBlockKeys.add(k);
            completedBlockRings.push(ring);
          }
        }
      }
      loadedCount += 1;
    }
  }
  // Avoid saving a wildly inflated % if too many road chunks transiently failed
  if (loadedCount === 0 || (slicedChunks.length >= 4 && loadedCount < slicedChunks.length * 0.75)) {
    return null;
  }
  return {
    ...acc.getResult(),
    completedBlockRings,
  };
}

let inFlightDiscovery: Promise<CachedCityAnalyticsRow[]> | null = null;

/**
 * Runs OOM-safe, chunked city discovery & street coverage computation in the background
 * across all regional activity clusters (largest cluster first, e.g. Barcelona).
 * Streams every completed city immediately into SQLite, D1 cloud, and Zustand (`citySyncVersion`).
 */
export function runBackgroundCityDiscovery(
  activities: LocalActivity[],
  options: { isLoggedIn: boolean } = { isLoggedIn: false },
): Promise<CachedCityAnalyticsRow[]> {
  if (inFlightDiscovery) return inFlightDiscovery;
  if (!activities || activities.length === 0) return Promise.resolve([]);

  inFlightDiscovery = (async () => {
    const store = useMobileStore.getState();
    store.setCityCoverageSync({ running: true, currentCity: null, completedCount: 0 });
    const discoveredByName = new Map<string, CachedCityAnalyticsRow>();

    try {
      const clusters = clusterActivityRegions(activities);
      for (const cluster of clusters.slice(0, 15)) {
        const features = await fetchOvertureCityPolygons(cluster.bbox);
        if (features.length === 0) continue;

        const samplePts: [number, number][] = [];
        for (const act of cluster.activities) {
          const step = Math.max(1, Math.floor(act.coordinates.length / 25));
          for (let i = 0; i < act.coordinates.length; i += step) {
            samplePts.push(act.coordinates[i]);
          }
        }

        const visitedFeatures = features.filter(
          (feat) =>
            !discoveredByName.has(normalizeName(feat.name)) &&
            samplePts.some(([lng, lat]) => pointInGeometry(lat, lng, feat.geometry)),
        );
        if (visitedFeatures.length === 0) continue;

        const grid = buildActivitySegmentGrid(toLatLngPolylines(cluster.activities));
        for (const feat of visitedFeatures.slice(0, 24)) {
          const normKey = normalizeName(feat.name);
          if (discoveredByName.has(normKey)) continue;

          useMobileStore.getState().setCityCoverageSync({ currentCity: feat.name });
          const result = await computeCityCoverageChunked(feat.geometry, feat.bbox, grid);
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

            await saveCachedCities([row]).catch(() => {});
            await saveCompletedBlocksForCity(row.divisionId, result.completedBlockRings).catch(
              () => {},
            );
            useMobileStore.getState().setCityCoverageSync({
              completedCount: discoveredByName.size,
            });
            useMobileStore.getState().bumpCitySyncVersion();

            if (options.isLoggedIn) {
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
      useMobileStore.getState().setCityCoverageSync({
        running: false,
        currentCity: null,
      });
      inFlightDiscovery = null;
    }

    return Array.from(discoveredByName.values());
  })();

  return inFlightDiscovery;
}
