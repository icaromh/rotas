import { pointInGeometry, type BboxTuple, type PolygonGeometry } from './divisionCoverage';
import type { DivisionProgress } from '../api/auth';
import type { ActivityFeatureCollection } from './activityParser';

export interface AnalyzedCityRecord extends DivisionProgress {
  geometry?: PolygonGeometry;
  bbox?: BboxTuple;
  coveredSegments?: [[number, number], [number, number]][];
  uncoveredSegments?: [[number, number], [number, number]][];
  coveredPolylines?: [number, number][][];
  uncoveredPolylines?: [number, number][][];
}

export type InitialFocusResult =
  | { type: 'geometry'; geometry: PolygonGeometry }
  | { type: 'bbox'; bbox: BboxTuple }
  | { type: 'coords'; coords: [number, number][] }
  | null;

/**
 * Canonical accent-stripped lowercase key for matching a city across web (Overpass / sport='bike')
 * and mobile/cloud (Overture / sport='all' or 'walk') rows.
 */
export function normalizeCityKey(nameOrId: string): string {
  return (nameOrId || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function rowRichnessScore(row: AnalyzedCityRecord): number {
  return (
    (row.geometry ? 100_000 : 0) +
    ((row.coveredPolylines?.length || 0) > 0 || (row.uncoveredPolylines?.length || 0) > 0
      ? 75_000
      : 0) +
    ((row.coveredSegments?.length || 0) > 0 ? 50_000 : 0) +
    ((row.uncoveredSegments?.length || 0) > 0 ? 25_000 : 0) +
    (row.country ? 5_000 : 0) +
    row.coveredMeters
  );
}

/**
 * Deduplicates city progress rows by normalized city name while preserving cached geometry,
 * bbox, country code, and street segments across duplicates (e.g. mobile 'all' vs web 'bike').
 */
export function dedupeAnalyzedCities<T extends AnalyzedCityRecord>(rows: T[]): T[] {
  const map = new Map<string, T>();
  for (const row of rows) {
    if (row.subtype !== 'city') continue;
    const key = normalizeCityKey(row.divisionName || row.divisionId);
    if (!key) continue;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, row);
      continue;
    }

    const preferNext = rowRichnessScore(row) > rowRichnessScore(existing);
    const primary = preferNext ? row : existing;
    const secondary = preferNext ? existing : row;

    map.set(key, {
      ...primary,
      country: primary.country || secondary.country,
      geometry: primary.geometry ?? secondary.geometry,
      bbox: primary.bbox ?? secondary.bbox,
      coveredSegments:
        (primary.coveredSegments?.length || 0) > 0
          ? primary.coveredSegments
          : secondary.coveredSegments,
      uncoveredSegments:
        (primary.uncoveredSegments?.length || 0) > 0
          ? primary.uncoveredSegments
          : secondary.uncoveredSegments,
      coveredPolylines:
        (primary.coveredPolylines?.length || 0) > 0
          ? primary.coveredPolylines
          : secondary.coveredPolylines,
      uncoveredPolylines:
        (primary.uncoveredPolylines?.length || 0) > 0
          ? primary.uncoveredPolylines
          : secondary.uncoveredPolylines,
    });
  }
  return Array.from(map.values());
}

/**
 * Merges cloud coverage rows (which only persist counts, not geometries/segments/country)
 * with locally cached IndexedDB rows, matching by exact key, divisionId, OR normalized city name
 * so cloud sync never wipes out cached city boundaries or street paths.
 */
export function mergeCloudWithLocalCities<T extends AnalyzedCityRecord>(
  cloudRows: DivisionProgress[],
  localRows: T[],
): T[] {
  const cityCloudRows = cloudRows.filter((r) => r.subtype === 'city');
  if (cityCloudRows.length === 0) {
    return dedupeAnalyzedCities(localRows);
  }

  const byExact = new Map<string, T>();
  const byId = new Map<string, T>();
  const byName = new Map<string, T>();

  for (const lr of localRows) {
    if (lr.subtype !== 'city') continue;
    byExact.set(`${lr.divisionId}:${lr.sport}`, lr);
    if (!byId.has(lr.divisionId) || lr.geometry) {
      byId.set(lr.divisionId, lr);
    }
    const nameKey = normalizeCityKey(lr.divisionName || lr.divisionId);
    if (
      nameKey &&
      (!byName.has(nameKey) || rowRichnessScore(lr) > rowRichnessScore(byName.get(nameKey)!))
    ) {
      byName.set(nameKey, lr);
    }
  }

  const merged = cityCloudRows.map((r) => {
    const cached =
      byExact.get(`${r.divisionId}:${r.sport}`) ??
      byId.get(r.divisionId) ??
      byName.get(normalizeCityKey(r.divisionName || r.divisionId));

    return {
      ...r,
      country: r.country || cached?.country,
      bbox: cached?.bbox,
      geometry: cached?.geometry,
      coveredSegments: cached?.coveredSegments,
      uncoveredSegments: cached?.uncoveredSegments,
      coveredPolylines: cached?.coveredPolylines,
      uncoveredPolylines: cached?.uncoveredPolylines,
    } as T;
  });

  return dedupeAnalyzedCities(merged);
}

function getMostRecentActivityCoords(
  stravaPaths: ActivityFeatureCollection | null,
): [number, number][] | null {
  if (!stravaPaths?.features?.length) return null;

  let bestCoords: [number, number][] | null = null;
  let bestTs = -Infinity;

  for (const f of stravaPaths.features) {
    if (f?.geometry?.type !== 'LineString' || !Array.isArray(f.geometry.coordinates)) continue;
    const coords = f.geometry.coordinates as [number, number][];
    if (coords.length < 2) continue;

    const props = (f.properties ?? {}) as Record<string, unknown>;
    const rawDate = String(props.startedAt ?? props.importedAt ?? '');
    const ts = rawDate ? Date.parse(rawDate) : NaN;

    if (Number.isFinite(ts)) {
      if (ts > bestTs) {
        bestTs = ts;
        bestCoords = coords;
      }
    } else if (!bestCoords) {
      bestCoords = coords;
    }
  }

  return bestCoords;
}

/**
 * Picks a single focused initial map target so the Progress map never zooms out to the whole world
 * when a user has activities across multiple countries or continents.
 *
 * Priority:
 *  1. City containing the user's most recent activity (if geometry is available)
 *  2. Top city (highest % covered) that has geometry or bbox
 *  3. Bounds of ONLY the single most recent activity
 */
export function pickInitialFocusTarget(
  cities: AnalyzedCityRecord[],
  stravaPaths: ActivityFeatureCollection | null,
): InitialFocusResult {
  const recentCoords = getMostRecentActivityCoords(stravaPaths);

  if (recentCoords && recentCoords.length > 0 && cities.length > 0) {
    const [lng, lat] = recentCoords[0];
    const currentCity = cities.find((c) => c.geometry && pointInGeometry(lat, lng, c.geometry));
    if (currentCity?.geometry) {
      return { type: 'geometry', geometry: currentCity.geometry };
    }
  }

  if (cities.length > 0) {
    const sorted = [...cities].sort((a, b) => {
      const pctA = a.totalMeters > 0 ? a.coveredMeters / a.totalMeters : 0;
      const pctB = b.totalMeters > 0 ? b.coveredMeters / b.totalMeters : 0;
      if (pctA !== pctB) return pctB - pctA;
      return b.coveredMeters - a.coveredMeters;
    });
    const withGeom = sorted.find((c) => c.geometry);
    if (withGeom?.geometry) {
      return { type: 'geometry', geometry: withGeom.geometry };
    }
    const withBbox = sorted.find((c) => c.bbox);
    if (withBbox?.bbox) {
      return { type: 'bbox', bbox: withBbox.bbox };
    }
  }

  if (recentCoords && recentCoords.length > 0) {
    return { type: 'coords', coords: recentCoords };
  }

  return null;
}

/**
 * Computes total path length in kilometers for GeoJSON `[lng, lat]` coordinates.
 */
export function computeActivityDistanceKm(coords: [number, number][]): number {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let meters = 0;
  const R = 6_371_000;
  for (let i = 1; i < coords.length; i++) {
    const [lng1, lat1] = coords[i - 1];
    const [lng2, lat2] = coords[i];
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    meters += 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  return meters / 1000;
}
