import osmtogeojson from 'osmtogeojson';
import {
  computeGeometryBbox,
  pointInGeometry,
  type BboxTuple,
  type PolygonGeometry,
} from '../utils/divisionCoverage';

/**
 * Overpass API client.
 *
 * All requests are routed through the same-origin Cloudflare Worker endpoint
 * (`/api/overpass`) which handles:
 *  - Per-endpoint timeouts and fallback across multiple public Overpass instances
 *  - Edge caching via Cloudflare Cache API
 *  - 406 / 408 / 429 / 5xx retry logic
 */
const PROXY_URL = import.meta.env.VITE_OVERPASS_PROXY_URL || '/api/overpass';
const ROADS_API_URL = import.meta.env.VITE_ROADS_API_URL || '/api/roads';
const NEIGHBORHOODS_API_URL = import.meta.env.VITE_NEIGHBORHOODS_API_URL || '/api/neighborhoods';

const TIMEOUT_MS = 60_000;

export interface OverpassResponse {
  elements: {
    type: string;
    id: number;
    [key: string]: unknown;
  }[];
  [key: string]: unknown;
}

/**
 * Sends an Overpass QL query through the proxy with a timeout and consistent
 * form-encoded body (`data=<query>`).
 */
async function queryOverpass(query: string): Promise<OverpassResponse> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(PROXY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'data=' + encodeURIComponent(query),
      signal: controller.signal,
    });
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      throw new Error('Overpass API request timed out after 60 s. Please try again.');
    }
    throw new Error(`Network error reaching Overpass proxy: ${err.message}`);
  }

  clearTimeout(timeoutId);

  if (!response.ok) {
    if (response.status === 429) {
      throw new Error(
        'All Overpass API instances are rate-limiting right now. Please wait a minute and try again.',
      );
    }
    throw new Error(`Overpass proxy returned HTTP ${response.status}.`);
  }

  return response.json() as Promise<OverpassResponse>;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface NeighborhoodGeoJsonResponse {
  type: 'FeatureCollection';
  features: any[];
  source?: string;
  release?: string;
}

export async function fetchNeighborhoods(
  bbox: string,
): Promise<NeighborhoodGeoJsonResponse | OverpassResponse> {
  const parts = bbox.split(',').map(Number);

  // Primary: Overture Maps Divisions PMTiles via Cloudflare Worker (/api/neighborhoods)
  if (parts.length === 4 && parts.every(Number.isFinite)) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30_000);
      const res = await fetch(NEIGHBORHOODS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bbox: parts }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = (await res.json()) as NeighborhoodGeoJsonResponse;
        if (
          data.type === 'FeatureCollection' &&
          Array.isArray(data.features) &&
          data.features.length > 0
        ) {
          console.log(
            `[API] Received ${data.features.length} neighborhoods from Overture Maps (${res.headers.get('X-Rotas-Neighborhood-Source') || 'overture'}).`,
          );
          return data;
        }
      }
      console.warn(
        `[API] /api/neighborhoods returned HTTP ${res.status} or empty — falling back to Overpass.`,
      );
    } catch (err: any) {
      console.warn(`[API] /api/neighborhoods failed (${err.message}) — falling back to Overpass.`);
    }
  }

  // Fallback: Overpass API proxy
  const query = `
    [out:json][timeout:25];
    (
      relation["admin_level"~"9|10"](${bbox});
      relation["place"~"neighbourhood|suburb"](${bbox});
    );
    out geom;
  `;

  return queryOverpass(query);
}

export interface DiscoveredCity {
  id: string;
  name: string;
  adminLevel: string;
  country?: string;
  geometry: PolygonGeometry;
  bbox: BboxTuple;
}

const IS_IN_BATCH_SIZE = 20;

function extractCityFeatures(data: OverpassResponse): DiscoveredCity[] {
  const geojson: any = osmtogeojson(data as any);
  if (!Array.isArray(geojson?.features)) return [];

  const cities: DiscoveredCity[] = [];
  for (const f of geojson.features) {
    const geomType = f?.geometry?.type;
    if (geomType !== 'Polygon' && geomType !== 'MultiPolygon') continue;
    const name = String(
      f?.properties?.name || f?.properties?.tags?.name || f?.properties?.['name:en'] || '',
    ).trim();
    if (!name) continue;
    const geometry: PolygonGeometry = f.geometry;
    const bbox = computeGeometryBbox(geometry);
    if (!bbox) continue;
    const adminLevel = String(
      f?.properties?.admin_level || f?.properties?.tags?.admin_level || '8',
    );
    const id = String(f?.id || f?.properties?.id || `city:${name.toLowerCase()}`);
    const countryRaw =
      f?.properties?.country ||
      f?.properties?.['ISO3166-1:alpha2'] ||
      f?.properties?.tags?.['ISO3166-1:alpha2'];
    const country = typeof countryRaw === 'string' ? countryRaw.trim().toUpperCase() : undefined;
    cities.push({ id, name, adminLevel, country, geometry, bbox });
  }
  return cities;
}

function bboxAreaDeg2(bbox: BboxTuple): number {
  return Math.max(0, (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]));
}

/**
 * Discovers all cities/municipalities containing the given `[lat, lng]` activity sample points.
 * Queries `admin_level=8` (standard municipality level across Europe, Americas, etc.) first,
 * then falls back to `admin_level=7|6` only for points not covered by any level-8 boundary.
 */
export async function fetchCitiesForPoints(points: [number, number][]): Promise<DiscoveredCity[]> {
  if (points.length === 0) return [];

  const byId = new Map<string, DiscoveredCity>();

  const queryBatch = async (
    batch: [number, number][],
    adminFilter: string,
  ): Promise<DiscoveredCity[]> => {
    const isInLines = batch
      .map(([lat, lng]) => `  is_in(${lat.toFixed(5)},${lng.toFixed(5)});`)
      .join('\n');
    const query = `
      [out:json][timeout:25];
      (
      ${isInLines}
      )->.a;
      rel(pivot.a)["boundary"="administrative"]${adminFilter};
      out geom;
    `;
    const data = await queryOverpass(query);
    return extractCityFeatures(data);
  };

  // Pass 1: Standard municipal/city boundaries (admin_level=8)
  for (let i = 0; i < points.length; i += IS_IN_BATCH_SIZE) {
    const batch = points.slice(i, i + IS_IN_BATCH_SIZE);
    try {
      const found = await queryBatch(batch, '["admin_level"="8"]');
      for (const city of found) {
        if (!byId.has(city.id)) byId.set(city.id, city);
      }
    } catch (err: any) {
      console.warn(`[API] City discovery batch ${i} (admin_level=8) failed:`, err?.message || err);
    }
  }

  // Pass 2: Fallback for points in regions where cities are admin_level 6 or 7
  const discoveredSoFar = Array.from(byId.values());
  const uncoveredPoints = points.filter(
    ([lat, lng]) => !discoveredSoFar.some((c) => pointInGeometry(lat, lng, c.geometry)),
  );

  if (uncoveredPoints.length > 0) {
    const fallbackCandidates: DiscoveredCity[] = [];
    for (let i = 0; i < uncoveredPoints.length; i += IS_IN_BATCH_SIZE) {
      const batch = uncoveredPoints.slice(i, i + IS_IN_BATCH_SIZE);
      try {
        const found = await queryBatch(batch, '["admin_level"~"^(6|7)$"]');
        fallbackCandidates.push(...found);
      } catch (err: any) {
        console.warn(`[API] City discovery fallback batch ${i} failed:`, err?.message || err);
      }
    }

    // Reject parent counties/comarcas (e.g. Barcelonès, admin_level=7) that wrap
    // any already-discovered admin_level=8 municipality
    const validFallbacks = fallbackCandidates.filter((cand) => {
      for (const city8 of discoveredSoFar) {
        const cLat = (city8.bbox[0] + city8.bbox[2]) * 0.5;
        const cLng = (city8.bbox[1] + city8.bbox[3]) * 0.5;
        if (pointInGeometry(cLat, cLng, cand.geometry)) {
          return false;
        }
      }
      return true;
    });

    // For each uncovered point, pick the most specific (highest admin_level, then smallest bbox) city
    for (const [lat, lng] of uncoveredPoints) {
      const matching = validFallbacks.filter((c) => pointInGeometry(lat, lng, c.geometry));
      if (matching.length === 0) continue;
      matching.sort((a, b) => {
        const lvlDiff = Number(b.adminLevel) - Number(a.adminLevel);
        if (lvlDiff !== 0) return lvlDiff;
        return bboxAreaDeg2(a.bbox) - bboxAreaDeg2(b.bbox);
      });
      const best = matching[0];
      if (!byId.has(best.id)) byId.set(best.id, best);
    }
  }

  // Deduplicate cities that share the same normalized name (keep the one with larger bbox)
  const byName = new Map<string, DiscoveredCity>();
  for (const city of byId.values()) {
    const key = city.name.toLowerCase();
    const existing = byName.get(key);
    if (!existing || bboxAreaDeg2(city.bbox) > bboxAreaDeg2(existing.bbox)) {
      byName.set(key, city);
    }
  }

  return Array.from(byName.values());
}

/**
 * Fetches the road network for a `[minLat, minLng, maxLat, maxLng]` bounding box,
 * preferring Overture Maps (`/api/roads`, fast & edge-cached) with Overpass fallback.
 */
export async function fetchRoadNetworkBbox(
  bboxTuple: BboxTuple,
  mode: 'bike' | 'walk',
  safety = 'any',
  preferSource: 'overture' | 'osm' = 'overture',
): Promise<OverpassResponse> {
  const [minLat, minLng, maxLat, maxLng] = bboxTuple;
  const bbox = `${minLat},${minLng},${maxLat},${maxLng}`;

  const tryOverture = async (): Promise<OverpassResponse | null> => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30_000);
      const res = await fetch(ROADS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bbox: bboxTuple, mode, safety }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = (await res.json()) as OverpassResponse;
        if (Array.isArray(data.elements)) {
          return data;
        }
      }
    } catch (err: any) {
      console.warn(`[API] /api/roads bbox failed (${err.message}).`);
    }
    return null;
  };

  const tryOsm = async (): Promise<OverpassResponse | null> => {
    try {
      const query = buildRoadQuery(bbox, mode, safety);
      const data = await queryOverpass(query);
      if (Array.isArray(data?.elements)) {
        return data;
      }
    } catch (err: any) {
      console.warn(`[API] OSM road bbox query failed (${err.message}).`);
    }
    return null;
  };

  if (preferSource === 'osm') {
    const osm = await tryOsm();
    if (osm) return osm;
    const overture = await tryOverture();
    if (overture) return overture;
    return { elements: [] };
  }

  const overture = await tryOverture();
  if (overture) return overture;
  const osm = await tryOsm();
  if (osm) return osm;
  return { elements: [] };
}

export async function fetchOfficialBoundaries(
  bbox: string,
): Promise<{ data: NeighborhoodGeoJsonResponse | OverpassResponse; source: 'osm' | 'overture' }> {
  // Primary for Analytics: OpenStreetMap official municipal boundaries (unclipped, complete polygons)
  const query = `
    [out:json][timeout:25];
    (
      relation["boundary"="administrative"]["admin_level"~"9|10"](${bbox});
      relation["place"~"neighbourhood|suburb"](${bbox});
    );
    out geom;
  `;

  try {
    const osmData = await queryOverpass(query);
    if (Array.isArray(osmData?.elements) && osmData.elements.length > 0) {
      return { data: osmData, source: 'osm' };
    }
  } catch (err: any) {
    console.warn(
      `[API] Overpass official boundaries failed (${err.message}) — falling back to Overture.`,
    );
  }

  const fallback = await fetchNeighborhoods(bbox);
  return { data: fallback, source: 'overture' };
}

export async function fetchRoadNetwork(
  polygon: { lat: number; lng: number }[],
  mode: 'bike' | 'walk',
  bufferMeters = 20,
  safety = 'any',
  preferSource: 'overture' | 'osm' = 'overture',
): Promise<OverpassResponse> {
  console.log(
    `[API] fetchRoadNetwork — mode: ${mode}, buffer: ${bufferMeters}m, safety: ${safety}, prefer: ${preferSource}`,
  );

  // Build bounding box from polygon vertices + fetch buffer
  let minLat = 90,
    maxLat = -90,
    minLng = 180,
    maxLng = -180;
  for (const p of polygon) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }

  const fetchBufferDegrees = Math.max(0.001, bufferMeters * 0.00001 + 0.001);
  minLat -= fetchBufferDegrees;
  maxLat += fetchBufferDegrees;
  minLng -= fetchBufferDegrees;
  maxLng += fetchBufferDegrees;

  const bboxTuple: [number, number, number, number] = [minLat, minLng, maxLat, maxLng];
  const bbox = `${minLat},${minLng},${maxLat},${maxLng}`;

  const tryOsm = async (): Promise<OverpassResponse | null> => {
    try {
      const query = buildRoadQuery(bbox, mode, safety);
      const data = await queryOverpass(query);
      if (Array.isArray(data?.elements) && data.elements.length > 0) {
        console.log(`[API] Received ${data.elements.length} elements from OpenStreetMap.`);
        return data;
      }
    } catch (err: any) {
      console.warn(`[API] OpenStreetMap road query failed (${err.message}).`);
    }
    return null;
  };

  const tryOverture = async (): Promise<OverpassResponse | null> => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30_000);
      const res = await fetch(ROADS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bbox: bboxTuple, mode, safety }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = (await res.json()) as OverpassResponse;
        if (Array.isArray(data.elements) && data.elements.length > 0) {
          console.log(
            `[API] Received ${data.elements.length} elements from Overture Maps (${res.headers.get('X-Rotas-Road-Source') || 'overture'}).`,
          );
          return data;
        }
      }
      console.warn(`[API] /api/roads returned HTTP ${res.status} or empty graph.`);
    } catch (err: any) {
      console.warn(`[API] /api/roads failed (${err.message}).`);
    }
    return null;
  };

  if (preferSource === 'osm') {
    const osm = await tryOsm();
    if (osm) return osm;
    const overture = await tryOverture();
    if (overture) return overture;
    return queryOverpass(buildRoadQuery(bbox, mode, safety));
  }

  const overture = await tryOverture();
  if (overture) return overture;
  const osm = await tryOsm();
  if (osm) return osm;
  return queryOverpass(buildRoadQuery(bbox, mode, safety));
}

// ---------------------------------------------------------------------------
// Query builders
// ---------------------------------------------------------------------------

function buildRoadQuery(bbox: string, mode: 'bike' | 'walk', safety: string): string {
  if (mode === 'bike') {
    if (safety === 'safe') {
      return `
        [out:json][timeout:25];
        (
          way["highway"~"^(secondary|tertiary|unclassified|residential|living_street|pedestrian|cycleway)$"](${bbox});
          way["cycleway"](${bbox});
          way["highway"="primary"]["cycleway"](${bbox});
        );
        out body;
        >;
        out skel qt;
      `;
    }

    if (safety === 'strict') {
      return `
        [out:json][timeout:25];
        (
          way["highway"="cycleway"](${bbox});
          way["cycleway"](${bbox});
          way["bicycle_road"="yes"](${bbox});
        );
        out body;
        >;
        out skel qt;
      `;
    }
  }

  // Default: walk or bike/any
  const wayFilter =
    mode === 'bike'
      ? `["highway"~"^(primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|cycleway)$"]`
      : `["highway"~"^(primary|secondary|tertiary|unclassified|residential|living_street|pedestrian)$"]`;

  return `
    [out:json][timeout:25];
    (
      way${wayFilter}(${bbox});
    );
    out body;
    >;
    out skel qt;
  `;
}
