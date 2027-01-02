import {
  buildActivitySegmentGrid,
  computeGeometryBbox,
  haversineMeters,
  isSegmentCompleted,
  pointInGeometry,
  splitBboxIntoRoadChunks,
  type LocalActivity,
  type PolygonGeometry,
} from '@rotas/core';
import { fetchWithApiFallback } from '../api/config';

export type ShareCardTheme = 'paper' | 'dark' | 'sticker-stack' | 'sticker-compact' | 'sticker';

export interface ActivityBounds {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface ActivityShareGeometryInput {
  /** GeoJSON `[lng, lat]` polylines (1 for single activity, N for sync batch) */
  routes: Array<[number, number][]>;
  /** Optional Overture surrounding street segments in `[lat, lng]` pairs */
  surroundingSegments?: [[number, number], [number, number]][];
  /** Optional previously explored user activities to render subtle context in the surrounds */
  contextActivities?: LocalActivity[];
  /** Activity IDs to exclude from `contextActivities` (so the active route isn't duplicated underneath) */
  excludeActivityIds?: string[];
  width: number;
  height: number;
  padding?: number;
  maxPointsPerRoute?: number;
}

export interface ProjectedActivityArtwork {
  polylines: Array<Array<[number, number]>>;
  surroundingLines: Array<Array<[number, number]>>;
  exploredContextLines: Array<Array<[number, number]>>;
  startPoint: [number, number] | null;
  endPoint: [number, number] | null;
  hasRoute: boolean;
  bounds: ActivityBounds | null;
  /** Geographic bounds matching the full `(0..width, 0..height)` canvas viewport */
  viewportBounds: ActivityBounds | null;
}

interface CleanProjectionContext {
  cleanedRoutes: Array<[number, number][]>;
  bounds: ActivityBounds;
  viewportBounds: ActivityBounds;
  project: (lng: number, lat: number) => [number, number];
}

function buildProjectionContext(
  routes: Array<[number, number][]>,
  width: number,
  height: number,
  padding: number,
): CleanProjectionContext | null {
  if (
    !Array.isArray(routes) ||
    routes.length === 0 ||
    width <= padding * 2 ||
    height <= padding * 2
  ) {
    return null;
  }

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  const cleanedRoutes: Array<[number, number][]> = [];
  for (const route of routes) {
    if (!Array.isArray(route) || route.length === 0) continue;
    const valid: [number, number][] = [];
    for (const pt of route) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const [lng, lat] = pt;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      valid.push([lng, lat]);
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    if (valid.length >= 2) {
      cleanedRoutes.push(valid);
    }
  }

  if (cleanedRoutes.length === 0 || !Number.isFinite(minLng)) {
    return null;
  }

  const midLatRad = ((minLat + maxLat) * 0.5 * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(midLatRad));
  const rawSpanX = (maxLng - minLng) * cosLat;
  const rawSpanY = maxLat - minLat;

  const innerW = width - padding * 2;
  const innerH = height - padding * 2;

  const isDegenerate = rawSpanX < 1e-7 && rawSpanY < 1e-7;
  const spanX = Math.max(1e-6, rawSpanX);
  const spanY = Math.max(1e-6, rawSpanY);
  const scale = isDegenerate ? 1 : Math.min(innerW / spanX, innerH / spanY);
  const drawnW = isDegenerate ? 0 : rawSpanX * scale;
  const drawnH = isDegenerate ? 0 : rawSpanY * scale;
  const offsetX = padding + (innerW - drawnW) * 0.5;
  const offsetY = padding + (innerH - drawnH) * 0.5;

  const project = (lng: number, lat: number): [number, number] => {
    if (isDegenerate) {
      return [width * 0.5, height * 0.5];
    }
    return [offsetX + (lng - minLng) * cosLat * scale, offsetY + (maxLat - lat) * scale];
  };

  // Inverse-project canvas corners (0, 0) and (width, height) to obtain exact viewport geographic bounds
  const viewportBounds: ActivityBounds = isDegenerate
    ? {
        minLng: minLng - 0.002,
        maxLng: maxLng + 0.002,
        minLat: minLat - 0.002,
        maxLat: maxLat + 0.002,
      }
    : {
        minLng: minLng - offsetX / (cosLat * scale),
        maxLng: minLng + (width - offsetX) / (cosLat * scale),
        maxLat: maxLat + offsetY / scale,
        minLat: maxLat - (height - offsetY) / scale,
      };

  return {
    cleanedRoutes,
    bounds: { minLng, minLat, maxLng, maxLat },
    viewportBounds,
    project,
  };
}

/**
 * Computes the geographic viewport bounds corresponding to the full canvas frame
 * for an activity share card, so surrounding streets can be fetched cleanly.
 */
export function computeActivityViewportBounds(
  routes: Array<[number, number][]>,
  width: number,
  height: number,
  padding = 24,
): ActivityBounds | null {
  const ctx = buildProjectionContext(routes, width, height, padding);
  return ctx ? ctx.viewportBounds : null;
}

/**
 * Projects one or more GeoJSON `[lng, lat]` activity polylines onto a 2D canvas
 * rectangle with Mercator cosine aspect-ratio correction and centered framing.
 * Optionally projects surrounding street grid segments and nearby explored user
 * activities into the same viewport with screen-space / spatial deduplication.
 */
export function projectActivityShareArtwork(
  input: ActivityShareGeometryInput,
): ProjectedActivityArtwork {
  const { routes, width, height, padding = 20, maxPointsPerRoute = 1200 } = input;
  const ctx = buildProjectionContext(routes, width, height, padding);
  if (!ctx) {
    return {
      polylines: [],
      surroundingLines: [],
      exploredContextLines: [],
      startPoint: null,
      endPoint: null,
      hasRoute: false,
      bounds: null,
      viewportBounds: null,
    };
  }

  const { cleanedRoutes, bounds, viewportBounds, project } = ctx;

  // 1. Primary activity route polylines
  const polylines: Array<Array<[number, number]>> = [];
  for (const route of cleanedRoutes) {
    const step = route.length > maxPointsPerRoute ? Math.ceil(route.length / maxPointsPerRoute) : 1;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < route.length; i += step) {
      pts.push(project(route[i][0], route[i][1]));
    }
    // Always preserve exact final vertex when decimated
    if (step > 1 && (route.length - 1) % step !== 0) {
      const last = route[route.length - 1];
      pts.push(project(last[0], last[1]));
    }
    if (pts.length >= 2) {
      polylines.push(pts);
    }
  }

  // 2. Surrounding street network — screen-space deduplicated (1.5 pt bins, skip < 1.1 pt)
  const surroundingLines: Array<Array<[number, number]>> = [];
  if (input.surroundingSegments && input.surroundingSegments.length > 0) {
    const MAX_SURROUNDING = 8_000;
    const seenEdges = new Set<number>();
    const stride =
      input.surroundingSegments.length > 36_000
        ? Math.ceil(input.surroundingSegments.length / 36_000)
        : 1;
    const margin = 12;
    for (let i = 0; i < input.surroundingSegments.length; i += stride) {
      const [a, b] = input.surroundingSegments[i];
      const [x1, y1] = project(a[1], a[0]);
      const [x2, y2] = project(b[1], b[0]);
      // Skip segments completely outside the canvas frame
      if (
        (x1 < -margin && x2 < -margin) ||
        (x1 > width + margin && x2 > width + margin) ||
        (y1 < -margin && y2 < -margin) ||
        (y1 > height + margin && y2 > height + margin)
      ) {
        continue;
      }
      if (Math.abs(x2 - x1) + Math.abs(y2 - y1) < 1.1) continue;
      const bx1 = Math.max(0, Math.min(511, Math.round((x1 + margin) * 0.67)));
      const by1 = Math.max(0, Math.min(511, Math.round((y1 + margin) * 0.67)));
      const bx2 = Math.max(0, Math.min(511, Math.round((x2 + margin) * 0.67)));
      const by2 = Math.max(0, Math.min(511, Math.round((y2 + margin) * 0.67)));
      const p1 = (bx1 << 9) | by1;
      const p2 = (bx2 << 9) | by2;
      if (p1 === p2) continue;
      const key = p1 < p2 ? p1 * 262144 + p2 : p2 * 262144 + p1;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      surroundingLines.push([
        [x1, y1],
        [x2, y2],
      ]);
      if (surroundingLines.length >= MAX_SURROUNDING) break;
    }
  }

  // 3. Previously explored surrounding streets (clipped to viewport & spatially deduplicated)
  const exploredContextLines: Array<Array<[number, number]>> = [];
  if (input.contextActivities && input.contextActivities.length > 0) {
    const excludeSet =
      input.excludeActivityIds && input.excludeActivityIds.length > 0
        ? new Set(input.excludeActivityIds)
        : null;
    const CELL = 0.00018;
    const seenPairs = new Set<string>();
    const padLng = (viewportBounds.maxLng - viewportBounds.minLng) * 0.05;
    const padLat = (viewportBounds.maxLat - viewportBounds.minLat) * 0.05;
    const bMinLng = viewportBounds.minLng - padLng;
    const bMaxLng = viewportBounds.maxLng + padLng;
    const bMinLat = viewportBounds.minLat - padLat;
    const bMaxLat = viewportBounds.maxLat + padLat;
    let totalSegments = 0;
    const MAX_CONTEXT_SEGMENTS = 4_000;

    for (const act of input.contextActivities) {
      if (totalSegments >= MAX_CONTEXT_SEGMENTS) break;
      if (excludeSet?.has(act.id)) continue;
      const coords = act.coordinates;
      if (!coords || coords.length < 2) continue;

      let currentRun: Array<[number, number]> = [];
      let prevCell = '';

      for (let i = 0; i < coords.length; i++) {
        const [lng, lat] = coords[i];
        const inside = lng >= bMinLng && lng <= bMaxLng && lat >= bMinLat && lat <= bMaxLat;
        if (!inside) {
          if (currentRun.length >= 2) {
            exploredContextLines.push(currentRun);
          }
          currentRun = [];
          prevCell = '';
          continue;
        }
        const cell = `${Math.floor(lng / CELL)},${Math.floor(lat / CELL)}`;
        if (cell === prevCell) continue;
        if (prevCell) {
          const edgeKey = prevCell < cell ? `${prevCell}|${cell}` : `${cell}|${prevCell}`;
          if (seenPairs.has(edgeKey)) {
            if (currentRun.length >= 2) {
              exploredContextLines.push(currentRun);
            }
            currentRun = [project(lng, lat)];
            prevCell = cell;
            continue;
          }
          seenPairs.add(edgeKey);
          totalSegments += 1;
          if (totalSegments >= MAX_CONTEXT_SEGMENTS) break;
        }
        currentRun.push(project(lng, lat));
        prevCell = cell;
      }
      if (currentRun.length >= 2) {
        exploredContextLines.push(currentRun);
      }
    }
  }

  const primary = polylines[0];
  const startPoint = primary ? primary[0] : null;
  const endPoint = primary ? primary[primary.length - 1] : null;

  return {
    polylines,
    surroundingLines,
    exploredContextLines,
    startPoint,
    endPoint,
    hasRoute: polylines.length > 0,
    bounds,
    viewportBounds,
  };
}

const activityRoadGridCache = new Map<string, [[number, number], [number, number]][]>();

/**
 * Fetches the surrounding Overture Maps street network around an activity's
 * share-card viewport from `/api/roads` (capped at 9 chunks, simplified &
 * deduplicated) so the activity route sits inside real neighborhood context.
 */
export async function fetchActivitySurroundingRoadsForShare(
  bounds: ActivityBounds | null | undefined,
): Promise<[[number, number], [number, number]][]> {
  if (!bounds) return [];
  const { minLng, minLat, maxLng, maxLat } = bounds;
  if (
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat) ||
    minLng >= maxLng ||
    minLat >= maxLat
  ) {
    return [];
  }

  const cacheKey = `${minLat.toFixed(3)},${minLng.toFixed(3)},${maxLat.toFixed(3)},${maxLng.toFixed(3)}`;
  const cached = activityRoadGridCache.get(cacheKey);
  if (cached) return cached;

  const chunks = splitBboxIntoRoadChunks([minLat, minLng, maxLat, maxLng], undefined, 3).slice(
    0,
    9,
  );
  const segments: [[number, number], [number, number]][] = [];
  const seenEdge = new Set<string>();
  const MIN_STEP_DEG = 0.00018;

  for (let i = 0; i < chunks.length; i += 4) {
    const batch = chunks.slice(i, i + 4);
    const responses = await Promise.all(
      batch.map((chunk) =>
        fetchWithApiFallback('/api/roads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bbox: chunk, mode: 'walk', safety: 'any' }),
        })
          .then((r) => (r.ok ? (r.json() as Promise<{ elements?: any[] }>) : null))
          .catch(() => null),
      ),
    );

    for (const json of responses) {
      const elements = json?.elements;
      if (!Array.isArray(elements)) continue;
      const nodes = new Map<number, [number, number]>();
      for (const el of elements) {
        if (el?.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
          nodes.set(el.id, [el.lat, el.lon]);
        }
      }
      for (const el of elements) {
        if (el?.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 2) continue;
        let prevPt = nodes.get(el.nodes[0]);
        let prevId = el.nodes[0];
        if (!prevPt) continue;
        const lastIdx = el.nodes.length - 1;
        for (let k = 1; k <= lastIdx; k++) {
          const curId = el.nodes[k];
          const curPt = nodes.get(curId);
          if (!curPt) continue;
          if (
            k < lastIdx &&
            Math.abs(curPt[0] - prevPt[0]) < MIN_STEP_DEG &&
            Math.abs(curPt[1] - prevPt[1]) < MIN_STEP_DEG
          ) {
            continue;
          }
          const key = prevId < curId ? `${prevId}:${curId}` : `${curId}:${prevId}`;
          if (!seenEdge.has(key)) {
            seenEdge.add(key);
            segments.push([prevPt, curPt]);
          }
          prevPt = curPt;
          prevId = curId;
        }
      }
    }
  }

  if (segments.length > 0) {
    if (activityRoadGridCache.size >= 6) {
      const oldest = activityRoadGridCache.keys().next().value;
      if (oldest) activityRoadGridCache.delete(oldest);
    }
    activityRoadGridCache.set(cacheKey, segments);
  }
  return segments;
}

export interface CityAnalyticsLike {
  divisionId: string;
  divisionName: string;
  country?: string;
  totalMeters: number;
  coveredMeters: number;
  geometry?: PolygonGeometry;
  bbox?: [number, number, number, number];
}

export interface ActivityDiscoveryMetrics {
  newKm: number;
  newAreaPct: number;
  cityName?: string;
  cityCountry?: string;
  cityDeltaPct?: number;
}

/**
 * Computes how much of an activity discovered brand-new territory compared to
 * chronologically earlier activities, plus its estimated city exploration gain.
 * Uses a bbox-clipped `buildActivitySegmentGrid` (converting GeoJSON `[lng, lat]`
 * to `[lat, lng]`) so it runs in a few milliseconds even with 2,500+ activities.
 */
export function computeActivityDiscoveryMetrics(
  activity: LocalActivity,
  allActivities: LocalActivity[],
  cachedCities: CityAnalyticsLike[] = [],
): ActivityDiscoveryMetrics {
  const coords = activity.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) {
    return { newKm: 0, newAreaPct: 0 };
  }

  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  for (const [lng, lat] of coords) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  if (minLat > maxLat) {
    return { newKm: 0, newAreaPct: 0 };
  }

  const actTs = Date.parse(activity.importedAt);
  const priorPolylines: [number, number][][] = [];
  for (const other of allActivities) {
    if (other.id === activity.id) continue;
    if (!Array.isArray(other.coordinates) || other.coordinates.length < 2) continue;
    const otherTs = Date.parse(other.importedAt);
    const isEarlier =
      Number.isFinite(actTs) && Number.isFinite(otherTs)
        ? otherTs < actTs || (otherTs === actTs && other.id < activity.id)
        : other.id < activity.id;
    if (!isEarlier) continue;
    // Convert GeoJSON [lng, lat] -> [lat, lng] for buildActivitySegmentGrid
    priorPolylines.push(other.coordinates.map(([lng, lat]) => [lat, lng] as [number, number]));
  }

  const pad = 0.001; // ~110m buffer around activity bbox
  const priorGrid =
    priorPolylines.length > 0
      ? buildActivitySegmentGrid(priorPolylines, {
          minLat: minLat - pad,
          maxLat: maxLat + pad,
          minLng: minLng - pad,
          maxLng: maxLng + pad,
        })
      : null;

  let totalMeters = 0;
  let newMeters = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lng1, lat1] = coords[i - 1];
    const [lng2, lat2] = coords[i];
    if (
      !Number.isFinite(lat1) ||
      !Number.isFinite(lng1) ||
      !Number.isFinite(lat2) ||
      !Number.isFinite(lng2)
    ) {
      continue;
    }
    const seg = haversineMeters({ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 });
    if (!Number.isFinite(seg) || seg <= 0 || seg >= 5000) continue;
    totalMeters += seg;
    if (!priorGrid || priorGrid.segmentCount === 0) {
      newMeters += seg;
    } else if (!isSegmentCompleted(lat1, lng1, lat2, lng2, priorGrid, 28, 0.7, 60)) {
      newMeters += seg;
    }
  }

  const newKm = newMeters / 1000;
  const newAreaPct = totalMeters > 0 ? Math.min(100, (newMeters / totalMeters) * 100) : 0;

  // Match against cached cities to surface city name, flag, and estimated city % gain
  let matchedCity: CityAnalyticsLike | undefined;
  if (cachedCities.length > 0) {
    const samplePts: [number, number][] = [];
    for (let i = 0; i < coords.length; i += 10) samplePts.push(coords[i]);
    const last = coords[coords.length - 1];
    if (samplePts[samplePts.length - 1] !== last) samplePts.push(last);

    let bestHits = 0;
    for (const city of cachedCities) {
      let hits = 0;
      if (city.geometry) {
        const gb = computeGeometryBbox(city.geometry);
        for (const [lng, lat] of samplePts) {
          if (gb && (lat < gb[0] || lat > gb[2] || lng < gb[1] || lng > gb[3])) continue;
          if (pointInGeometry(lat, lng, city.geometry)) hits++;
        }
      } else if (Array.isArray(city.bbox) && city.bbox.length === 4) {
        const [w, s, e, n] = city.bbox;
        for (const [lng, lat] of samplePts) {
          if (lng >= w && lng <= e && lat >= s && lat <= n) hits++;
        }
      }
      if (hits > bestHits) {
        bestHits = hits;
        matchedCity = city;
      }
    }
  }

  const cityDeltaPct =
    matchedCity && matchedCity.totalMeters > 0 && newMeters > 0
      ? Math.min(100, (newMeters / matchedCity.totalMeters) * 100)
      : undefined;

  return {
    newKm,
    newAreaPct,
    cityName: matchedCity?.divisionName,
    cityCountry: matchedCity?.country,
    cityDeltaPct,
  };
}

/**
 * Derives the percentage of an activity that discovered new territory from `newKm` and `totalKm`.
 */
export function computeActivityNewAreaPct(newKm?: number, totalKm?: number): number | undefined {
  if (
    typeof newKm !== 'number' ||
    typeof totalKm !== 'number' ||
    !Number.isFinite(newKm) ||
    !Number.isFinite(totalKm) ||
    newKm <= 0.004 ||
    totalKm <= 0
  ) {
    return undefined;
  }
  return Math.min(100, (newKm / totalKm) * 100);
}

/**
 * Formats newly discovered area percentage (e.g. `64%`, `<1%`, `100%`).
 * Returns `null` when zero or invalid.
 */
export function formatNewAreaPct(newAreaPct?: number): string | null {
  if (typeof newAreaPct !== 'number' || !Number.isFinite(newAreaPct) || newAreaPct <= 0) {
    return null;
  }
  if (newAreaPct < 1) return '<1%';
  const rounded = Math.min(100, Math.round(newAreaPct));
  return `${rounded}%`;
}

/**
 * Computes total activity distance in km from GeoJSON `[lng, lat]` coordinates,
 * ignoring single-step GPS jump outliers (>= 5 km).
 */
export function computeActivityDistanceKm(coords: [number, number][]): number {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let meters = 0;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const cur = coords[i];
    if (!prev || !cur) continue;
    const seg = haversineMeters({ lat: prev[1], lng: prev[0] }, { lat: cur[1], lng: cur[0] });
    if (Number.isFinite(seg) && seg > 0 && seg < 5000) {
      meters += seg;
    }
  }
  return meters / 1000;
}

/**
 * Formats an activity distance in km with two decimals (e.g. `5.42 km`).
 */
export function formatActivityDistanceKm(km: number): string {
  const safe = Number.isFinite(km) && km > 0 ? km : 0;
  return `${safe.toFixed(2)} km`;
}

/**
 * Formats newly discovered street distance for the share card highlight badge.
 * Returns `null` when fewer than 5 meters of new streets were discovered.
 */
export function formatNewStreetsDelta(newKm?: number): string | null {
  if (typeof newKm !== 'number' || !Number.isFinite(newKm) || newKm <= 0.004) return null;
  return `+${newKm.toFixed(2)} km`;
}

/**
 * Formats a city exploration percentage delta badge (e.g. `Barcelona +0.14%`).
 * Uses 3 decimal places for sub-0.1% gains so small neighborhood explorations stay legible.
 */
export function formatCityDeltaBadge(cityName?: string, deltaPct?: number): string | null {
  const trimmed = cityName?.trim();
  if (!trimmed || typeof deltaPct !== 'number' || !Number.isFinite(deltaPct) || deltaPct <= 0) {
    return null;
  }
  const pctStr = deltaPct < 0.1 ? `+${deltaPct.toFixed(3)}%` : `+${deltaPct.toFixed(2)}%`;
  return `${trimmed} ${pctStr}`;
}

/**
 * Converts a 2-letter ISO country code to its regional indicator flag emoji.
 */
export function countryCodeToFlag(code?: string): string {
  if (!code || code.length !== 2) return '';
  const upper = code.toUpperCase();
  const a = upper.charCodeAt(0) - 65 + 0x1f1e6;
  const b = upper.charCodeAt(1) - 65 + 0x1f1e6;
  return String.fromCodePoint(a, b);
}

/**
 * Builds a clean temporary PNG filename for sharing an activity or city card.
 */
export function buildShareFilename(label: string, theme: ShareCardTheme, suffix = 'story'): string {
  const slug = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `rotas-${slug || 'activity'}-${suffix}-${theme}.png`;
}
