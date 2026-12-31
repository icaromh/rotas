import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { union as polygonUnion } from 'polyclip-ts';

function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygonGeometry(
  lat: number,
  lng: number,
  geom: { type: string; coordinates: any },
): boolean {
  if (geom.type === 'Polygon') {
    const rings = geom.coordinates as number[][][];
    if (!rings?.[0] || !pointInRing(lng, lat, rings[0])) return false;
    for (let i = 1; i < rings.length; i++) {
      if (pointInRing(lng, lat, rings[i])) return false;
    }
    return true;
  }
  if (geom.type === 'MultiPolygon') {
    for (const poly of geom.coordinates as number[][][][]) {
      if (!poly?.[0] || !pointInRing(lng, lat, poly[0])) continue;
      let inHole = false;
      for (let i = 1; i < poly.length; i++) {
        if (pointInRing(lng, lat, poly[i])) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }
  }
  return false;
}

const STAC_CATALOG_URL = 'https://stac.overturemaps.org/catalog.json';
const FALLBACK_RELEASE = '2026-11-18.0';
const OVERTURE_TILES_BASE =
  'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles';

const RELEASE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const ROAD_GRAPH_CACHE_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const NEIGHBORHOOD_CACHE_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const TARGET_ZOOM = 14;
const DIVISIONS_ZOOM = 12;
const CITY_DIVISIONS_ZOOM = 10;
const MAX_TILES_PER_REQUEST = 36;
const MIN_NEIGHBORHOOD_AREA_KM2 = 0.05;
const MAX_NEIGHBORHOOD_AREA_KM2 = 25;
const MIN_CITY_AREA_KM2 = 0.5;
const MAX_CITY_AREA_KM2 = 2500;

let cachedRelease: { version: string; expiresAt: number } | null = null;
const pmtilesInstances = new Map<string, PMTiles>();

export interface RoadQueryRequest {
  /** [minLat, minLng, maxLat, maxLng] */
  bbox: [number, number, number, number];
  mode: 'bike' | 'walk';
  safety: 'any' | 'safe' | 'strict';
  includeFootways?: boolean;
}

export interface OsmNodeElement {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
}

export interface OsmWayElement {
  type: 'way';
  id: number;
  nodes: number[];
  tags: Record<string, string>;
}

export interface RoadGraphResponse {
  elements: (OsmNodeElement | OsmWayElement)[];
  source: 'overture';
  release: string;
}

/**
 * Resolves the latest Overture Maps release string from the official STAC catalog,
 * caching it in-memory for 6 hours (with fallback if STAC is unreachable).
 */
export async function getLatestOvertureRelease(): Promise<string> {
  if (cachedRelease && Date.now() < cachedRelease.expiresAt) {
    return cachedRelease.version;
  }

  try {
    const res = await fetch(STAC_CATALOG_URL, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const catalog = (await res.json()) as {
        latest?: string;
        links?: { rel?: string; title?: string }[];
      };
      const version =
        catalog.latest ||
        catalog.links
          ?.filter((l) => l.rel === 'child' && l.title)
          .pop()
          ?.title?.split(' ')[0];

      if (version && /^\d{4}-\d{2}-\d{2}\.\d+$/.test(version)) {
        cachedRelease = {
          version,
          expiresAt: Date.now() + RELEASE_CACHE_TTL_MS,
        };
        return version;
      }
    }
  } catch (err) {
    console.warn('[overture] Failed to fetch STAC catalog, using fallback release:', err);
  }

  return FALLBACK_RELEASE;
}

/**
 * Converts lon/lat to XYZ slippy tile indices at zoom z.
 */
export function lonLatToTile(lon: number, lat: number, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n);
  return { x, y };
}

/**
 * Computes all XYZ tiles covering a [minLat, minLng, maxLat, maxLng] bounding box.
 */
export function bboxToTiles(
  bbox: [number, number, number, number],
  z = TARGET_ZOOM,
): { z: number; x: number; y: number }[] {
  const [minLat, minLng, maxLat, maxLng] = bbox;
  const nw = lonLatToTile(minLng, maxLat, z);
  const se = lonLatToTile(maxLng, minLat, z);

  const tiles: { z: number; x: number; y: number }[] = [];
  for (let x = Math.min(nw.x, se.x); x <= Math.max(nw.x, se.x); x++) {
    for (let y = Math.min(nw.y, se.y); y <= Math.max(nw.y, se.y); y++) {
      tiles.push({ z, x, y });
    }
  }
  return tiles;
}

const BIKE_ANY_CLASSES = new Set([
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'pedestrian',
  'cycleway',
]);

const BIKE_SAFE_CLASSES = new Set([
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'pedestrian',
  'cycleway',
]);

const WALK_CLASSES = new Set([
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'pedestrian',
]);

const WALK_FOOTWAY_CLASSES = new Set(['footway', 'path']);
const WALK_EXCLUDED_SUBCLASSES = new Set(['sidewalk', 'crosswalk']);

/**
 * Returns true if an Overture transportation segment matches the requested mode & safety filter.
 */
export function matchesRoadFilter(
  properties: Record<string, unknown>,
  mode: 'bike' | 'walk',
  safety: 'any' | 'safe' | 'strict',
  includeFootways = false,
): boolean {
  if (properties.subtype !== 'road') return false;
  const roadClass = properties.class;
  if (typeof roadClass !== 'string') return false;

  if (mode === 'bike') {
    if (safety === 'strict') {
      return roadClass === 'cycleway';
    }
    if (safety === 'safe') {
      return BIKE_SAFE_CLASSES.has(roadClass);
    }
    return BIKE_ANY_CLASSES.has(roadClass);
  }

  if (WALK_CLASSES.has(roadClass)) return true;

  if (includeFootways) {
    return roadClass === 'footway' || roadClass === 'path' || roadClass === 'steps';
  }

  if (WALK_FOOTWAY_CLASSES.has(roadClass)) {
    const rawSubclass = properties.subclass;
    if (typeof rawSubclass !== 'string' || rawSubclass.length === 0) return true;
    return !WALK_EXCLUDED_SUBCLASSES.has(rawSubclass.toLowerCase());
  }

  return false;
}

/**
 * Parses Overture `access_restrictions` JSON to determine one-way directionality for cycling.
 * Returns:
 * - 'forward': one-way in geometry order (standard `oneway=yes`)
 * - 'backward': one-way opposite to geometry order (reverse nodes + `oneway=yes`)
 * - 'both': bidirectional
 */
export function parseOnewayDirection(
  accessRestrictionsRaw: unknown,
  mode: 'bike' | 'walk',
): 'forward' | 'backward' | 'both' {
  if (
    mode === 'walk' ||
    typeof accessRestrictionsRaw !== 'string' ||
    !accessRestrictionsRaw.includes('denied')
  ) {
    return 'both';
  }

  try {
    const rules = JSON.parse(accessRestrictionsRaw) as {
      access_type?: string;
      when?: {
        heading?: string;
        mode?: string[];
      };
    }[];

    if (!Array.isArray(rules)) return 'both';

    let deniedBackward = false;
    let deniedForward = false;
    let bicycleExplicitlyAllowedBoth = false;

    for (const rule of rules) {
      const modes = rule.when?.mode;
      const appliesToBike = !modes || modes.length === 0 || modes.includes('bicycle');

      if (rule.access_type === 'allowed' && modes?.includes('bicycle') && !rule.when?.heading) {
        bicycleExplicitlyAllowedBoth = true;
      }

      if (rule.access_type === 'denied' && appliesToBike) {
        if (rule.when?.heading === 'backward') deniedBackward = true;
        if (rule.when?.heading === 'forward') deniedForward = true;
      }
    }

    if (bicycleExplicitlyAllowedBoth) return 'both';
    if (deniedBackward && !deniedForward) return 'forward';
    if (deniedForward && !deniedBackward) return 'backward';
  } catch {
    // Ignore malformed JSON
  }

  return 'both';
}

function getPMTilesClient(
  release: string,
  theme: 'transportation' | 'divisions' = 'transportation',
): PMTiles {
  const url = `${OVERTURE_TILES_BASE}/${release}/${theme}.pmtiles`;
  let client = pmtilesInstances.get(url);
  if (!client) {
    client = new PMTiles(url);
    pmtilesInstances.set(url, client);
  }
  return client;
}

const RAD_TO_DEG_2 = 360 / Math.PI;
// 360° * 1e5 = 36,000,000 < 40,000,000; max key is 18,000,000 * 40,000,000 + 36,000,000 ≈ 7.2e14 << Number.MAX_SAFE_INTEGER
const NODE_KEY_STRIDE = 40_000_000;
const BBOX_PIXEL_EPS = 1e-4;

/**
 * Projects a single MVT tile pixel coordinate `(px, py)` to `[lon, lat]` in WGS84 degrees,
 * matching `@mapbox/vector-tile`'s `VectorTileFeature.toGeoJSON()` formula without allocating
 * intermediate GeoJSON objects.
 */
export function projectTilePixel(
  px: number,
  py: number,
  x0: number,
  y0: number,
  size: number,
): [number, number] {
  const lon = ((px + x0) * 360) / size - 180;
  const lat = RAD_TO_DEG_2 * Math.atan(Math.exp((1 - ((py + y0) * 2) / size) * Math.PI)) - 90;
  return [lon, lat];
}

/**
 * Computes a collision-free, safe-integer spatial grid key at 1e-5° (~1.1m) precision
 * for node snapping/deduplication without string allocation.
 */
export function nodeCoordKey(lat: number, lng: number): number {
  return Math.round((lat + 90) * 1e5) * NODE_KEY_STRIDE + Math.round((lng + 180) * 1e5);
}

/**
 * Decodes Overture MVT tiles and builds an Overpass-compatible `{ elements }` road graph.
 * Vertices are snapped to a 1e-5° (~1.1m) spatial grid so intersections and tile boundaries
 * share identical node IDs.
 */
export function buildOsmElementsFromTiles(
  decodedTiles: { z: number; x: number; y: number; data: ArrayBuffer }[],
  bbox: [number, number, number, number],
  mode: 'bike' | 'walk',
  safety: 'any' | 'safe' | 'strict',
  includeFootways = false,
): (OsmNodeElement | OsmWayElement)[] {
  const [minLat, minLng, maxLat, maxLng] = bbox;

  const nodeIdByCoord = new Map<number, number>();
  const nodes: OsmNodeElement[] = [];
  const ways: OsmWayElement[] = [];
  const seenEdges = new Set<string>();

  let nextNodeId = 1;
  let nextWayId = 1;

  // Precompute normalized Web Mercator bbox bounds once per request
  const minLatRad = (minLat * Math.PI) / 180;
  const maxLatRad = (maxLat * Math.PI) / 180;
  const bboxMinLngNorm = (minLng + 180) / 360;
  const bboxMaxLngNorm = (maxLng + 180) / 360;
  // Tile Y increases southward: maxLat -> smaller Y, minLat -> larger Y
  const bboxMinYNorm = (1 - Math.asinh(Math.tan(maxLatRad)) / Math.PI) / 2;
  const bboxMaxYNorm = (1 - Math.asinh(Math.tan(minLatRad)) / Math.PI) / 2;

  for (let t = 0; t < decodedTiles.length; t++) {
    const tile = decodedTiles[t];
    const vt = new VectorTile(new PbfReader(new Uint8Array(tile.data)));
    const segmentLayer = vt.layers.segment;
    if (!segmentLayer) continue;

    const extent = segmentLayer.extent;
    const size = extent * 2 ** tile.z;
    const x0 = extent * tile.x;
    const y0 = extent * tile.y;
    const lonScale = 360 / size;
    const yScale = (2 * Math.PI) / size;

    const minPx = bboxMinLngNorm * size - x0 - BBOX_PIXEL_EPS;
    const maxPx = bboxMaxLngNorm * size - x0 + BBOX_PIXEL_EPS;
    const minPy = bboxMinYNorm * size - y0 - BBOX_PIXEL_EPS;
    const maxPy = bboxMaxYNorm * size - y0 + BBOX_PIXEL_EPS;

    const featureCount = segmentLayer.length;
    for (let i = 0; i < featureCount; i++) {
      const feature = segmentLayer.feature(i);
      // MVT spec: 2 === LineString; reject non-line features before filter/geometry work
      if (feature.type !== 2) continue;

      const props = feature.properties;
      if (!matchesRoadFilter(props, mode, safety, includeFootways)) continue;

      // Reject out-of-bbox features in tile-pixel space before allocating Point[] geometry or parsing tags
      const fbbox = feature.bbox();
      if (fbbox[2] < minPx || fbbox[0] > maxPx || fbbox[3] < minPy || fbbox[1] > maxPy) {
        continue;
      }

      const rawLines = feature.loadGeometry();
      const lineCount = rawLines.length;
      if (lineCount === 0) continue;

      const onewayDir = parseOnewayDirection(props.access_restrictions, mode);
      const isBackward = onewayDir === 'backward';
      const tags: Record<string, string> = {
        highway: typeof props.class === 'string' && props.class ? props.class : 'road',
      };
      if (onewayDir !== 'both') {
        tags.oneway = 'yes';
      }
      const rawName = props['@name'] || props.name;
      if (typeof rawName === 'string') {
        const trimmedName = rawName.trim();
        if (trimmedName) {
          tags.name = trimmedName;
        }
      }

      for (let l = 0; l < lineCount; l++) {
        const rawLine = rawLines[l];
        const lineLen = rawLine.length;
        if (lineLen < 2) continue;

        // For multi-line features, reject individual lines whose bbox misses the requested bbox
        if (lineCount > 1) {
          let lineMinX = Infinity;
          let lineMaxX = -Infinity;
          let lineMinY = Infinity;
          let lineMaxY = -Infinity;
          for (let j = 0; j < lineLen; j++) {
            const pt = rawLine[j];
            if (pt.x < lineMinX) lineMinX = pt.x;
            if (pt.x > lineMaxX) lineMaxX = pt.x;
            if (pt.y < lineMinY) lineMinY = pt.y;
            if (pt.y > lineMaxY) lineMaxY = pt.y;
          }
          if (lineMaxX < minPx || lineMinX > maxPx || lineMaxY < minPy || lineMinY > maxPy) {
            continue;
          }
        }

        const wayNodes: number[] = [];
        const start = isBackward ? lineLen - 1 : 0;
        const end = isBackward ? -1 : lineLen;
        const step = isBackward ? -1 : 1;

        for (let j = start; j !== end; j += step) {
          const pt = rawLine[j];
          const lng = (pt.x + x0) * lonScale - 180;
          const lat = RAD_TO_DEG_2 * Math.atan(Math.exp(Math.PI - (pt.y + y0) * yScale)) - 90;

          // Snap to 1e-5° (~1.1m) using a fast numeric key to share nodes at intersections and tile seams
          const key =
            Math.round((lat + 90) * 1e5) * NODE_KEY_STRIDE + Math.round((lng + 180) * 1e5);
          let nodeId = nodeIdByCoord.get(key);
          if (nodeId === undefined) {
            nodeId = nextNodeId++;
            nodeIdByCoord.set(key, nodeId);
            nodes.push({ type: 'node', id: nodeId, lat, lon: lng });
          }

          if (wayNodes.length === 0 || wayNodes[wayNodes.length - 1] !== nodeId) {
            wayNodes.push(nodeId);
          }
        }

        if (wayNodes.length < 2) continue;

        // Deduplicate identical edge runs across tile buffer overlaps
        const edgeSig = tags.oneway ? `${wayNodes.join('-')}:1` : wayNodes.join('-');
        if (seenEdges.has(edgeSig)) continue;
        seenEdges.add(edgeSig);

        ways.push({
          type: 'way',
          id: nextWayId++,
          nodes: wayNodes,
          tags,
        });
      }
    }
  }

  const elements: (OsmNodeElement | OsmWayElement)[] = nodes;
  for (let i = 0; i < ways.length; i++) {
    elements.push(ways[i]);
  }
  return elements;
}

export async function fetchRoadGraphFromOverture(
  req: RoadQueryRequest,
): Promise<RoadGraphResponse> {
  const tiles = bboxToTiles(req.bbox, TARGET_ZOOM);
  if (tiles.length === 0 || tiles.length > MAX_TILES_PER_REQUEST) {
    throw new Error(
      `Requested area spans ${tiles.length} tiles (limit: ${MAX_TILES_PER_REQUEST}).`,
    );
  }

  const release = await getLatestOvertureRelease();
  const pm = getPMTilesClient(release);

  const fetched = await Promise.all(
    tiles.map(async (t) => {
      const result = await pm.getZxy(t.z, t.x, t.y);
      return result?.data ? { ...t, data: result.data } : null;
    }),
  );

  const validTiles = fetched.filter(
    (t): t is { z: number; x: number; y: number; data: ArrayBuffer } => t !== null,
  );

  const elements = buildOsmElementsFromTiles(
    validTiles,
    req.bbox,
    req.mode,
    req.safety,
    req.includeFootways === true,
  );

  return {
    elements,
    source: 'overture',
    release,
  };
}

/**
 * HTTP handler for POST /api/roads with Cloudflare Cache API caching.
 */
export async function handleRoadsRequest(
  request: Request,
  ctx: ExecutionContext,
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }

  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed. Use POST.' }, { status: 405 });
  }

  try {
    const body = (await request.json()) as Partial<RoadQueryRequest>;
    if (
      !Array.isArray(body.bbox) ||
      body.bbox.length !== 4 ||
      body.bbox.some((v) => typeof v !== 'number' || !Number.isFinite(v))
    ) {
      return Response.json(
        { error: 'Invalid bbox. Expected [minLat, minLng, maxLat, maxLng].' },
        { status: 400 },
      );
    }

    const mode: 'bike' | 'walk' = body.mode === 'walk' ? 'walk' : 'bike';
    const safety: 'any' | 'safe' | 'strict' =
      body.safety === 'safe' || body.safety === 'strict' ? body.safety : 'any';
    const includeFootways = body.includeFootways === true;

    // Quantize bbox to 4 decimal places (~11m) for better edge cache hit rates
    const quantizedBbox = body.bbox.map((v) => Math.round(v * 1e4) / 1e4) as [
      number,
      number,
      number,
      number,
    ];

    const cacheKey = new Request(
      `https://rotas-roads-cache.internal/v2/${mode}/${safety}/${includeFootways ? 'fw1' : 'fw0'}/${quantizedBbox.join(',')}`,
      { method: 'GET' },
    );

    const cache = typeof caches !== 'undefined' ? caches.default : undefined;
    if (cache) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set('X-Rotas-Cache', 'HIT');
        return new Response(cached.body, { status: 200, headers });
      }
    }

    const graph = await fetchRoadGraphFromOverture({
      bbox: quantizedBbox,
      mode,
      safety,
      includeFootways,
    });

    const payload = JSON.stringify(graph);
    const headers = {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${ROAD_GRAPH_CACHE_TTL_SECONDS}`,
      'X-Rotas-Cache': 'MISS',
      'X-Rotas-Road-Source': `overture:${graph.release}`,
    };

    if (cache) {
      ctx.waitUntil(
        cache.put(
          cacheKey,
          new Response(payload, {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': `public, max-age=${ROAD_GRAPH_CACHE_TTL_SECONDS}`,
              'X-Rotas-Road-Source': `overture:${graph.release}`,
            },
          }),
        ),
      );
    }

    return new Response(payload, { status: 200, headers });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[overture] Road graph request failed:', message);
    return Response.json({ error: message }, { status: 502 });
  }
}

const NEIGHBORHOOD_SUBTYPES = new Set(['neighborhood', 'microhood', 'macrohood', 'borough']);

const MAX_COUNTY_CITY_AREA_KM2 = 600;

/**
 * Computes approximate area in km² of a GeoJSON coordinate ring using equirectangular projection.
 */
export function ringAreaKm2(ring: number[][]): number {
  if (ring.length < 3) return 0;
  let avgLat = 0;
  for (const pt of ring) avgLat += pt[1];
  avgLat /= ring.length;

  const kmPerDegLat = 111.32;
  const kmPerDegLng = 111.32 * Math.cos((avgLat * Math.PI) / 180);

  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const x1 = ring[j][0] * kmPerDegLng;
    const y1 = ring[j][1] * kmPerDegLat;
    const x2 = ring[i][0] * kmPerDegLng;
    const y2 = ring[i][1] * kmPerDegLat;
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

function simplifyRing(ring: [number, number][], minStepDeg: number): [number, number][] {
  if (ring.length <= 12) return ring;
  const out: [number, number][] = [ring[0]];
  let prev = ring[0];
  for (let i = 1; i < ring.length - 1; i++) {
    const pt = ring[i];
    if (Math.abs(pt[0] - prev[0]) >= minStepDeg || Math.abs(pt[1] - prev[1]) >= minStepDeg) {
      out.push(pt);
      prev = pt;
    }
  }
  out.push(ring[ring.length - 1]);
  return out.length >= 4 ? out : ring;
}

function simplifyPolys(polys: [number, number][][][], minStepDeg: number): [number, number][][][] {
  return polys.map((poly) => poly.map((ring) => simplifyRing(ring, minStepDeg)));
}

/**
 * Dissolves two Polygon / MultiPolygon geometries belonging to the same Overture division_id
 * across adjacent PMTiles vector tiles via exact 2D polygon union (`polyclip-ts`), removing
 * internal buffered tile-seam lines so cities like Lisboa, Loures, and Porto Alegre render
 * as a single seamless outer boundary within Cloudflare Workers' Free Tier CPU budget.
 */
export function mergeTilePolygons(
  a: { type: 'Polygon' | 'MultiPolygon'; coordinates: any },
  b: { type: 'Polygon' | 'MultiPolygon'; coordinates: any },
): { type: 'Polygon' | 'MultiPolygon'; coordinates: any } {
  const polysA: [number, number][][][] = a.type === 'Polygon' ? [a.coordinates] : a.coordinates;
  const polysB: [number, number][][][] = b.type === 'Polygon' ? [b.coordinates] : b.coordinates;
  try {
    let totalPts = 0;
    for (const p of polysA) for (const r of p) totalPts += r.length;
    for (const p of polysB) for (const r of p) totalPts += r.length;

    // Decimate micro-vertices on ultra-dense river/island cities (e.g. Porto Alegre)
    // so boolean union finishes in < 2 ms CPU on Cloudflare Workers Free Tier.
    const step = totalPts > 1200 ? 0.0005 : totalPts > 500 ? 0.00025 : 0;
    const simpA = step > 0 ? simplifyPolys(polysA, step) : polysA;
    const simpB = step > 0 ? simplifyPolys(polysB, step) : polysB;

    const dissolved = polygonUnion(simpA, simpB);
    if (Array.isArray(dissolved) && dissolved.length > 0) {
      if (dissolved.length === 1) {
        return { type: 'Polygon', coordinates: dissolved[0] };
      }
      return { type: 'MultiPolygon', coordinates: dissolved };
    }
  } catch {
    // Fallback to raw MultiPolygon concatenation on degenerate rings
  }
  return {
    type: 'MultiPolygon',
    coordinates: [...polysA, ...polysB],
  };
}

export function polygonAreaKm2(geometry: { type: string; coordinates: any }): number {
  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates?.[0])) {
    return ringAreaKm2(geometry.coordinates[0]);
  }
  if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    let total = 0;
    for (const poly of geometry.coordinates) {
      if (Array.isArray(poly?.[0])) total += ringAreaKm2(poly[0]);
    }
    return total;
  }
  return 0;
}

function geometryIntersectsBbox(
  geometry: { type: string; coordinates: any },
  bbox: [number, number, number, number],
): boolean {
  const [minLat, minLng, maxLat, maxLng] = bbox;
  const rings: number[][][] =
    geometry.type === 'Polygon'
      ? [geometry.coordinates[0]]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates.map((p: any) => p[0])
        : [];

  for (const ring of rings) {
    if (!Array.isArray(ring)) continue;
    let gMinLat = 90,
      gMaxLat = -90,
      gMinLng = 180,
      gMaxLng = -180;
    for (const [lng, lat] of ring) {
      if (lat < gMinLat) gMinLat = lat;
      if (lat > gMaxLat) gMaxLat = lat;
      if (lng < gMinLng) gMinLng = lng;
      if (lng > gMaxLng) gMaxLng = lng;
    }
    if (gMaxLat >= minLat && gMinLat <= maxLat && gMaxLng >= minLng && gMinLng <= maxLng) {
      return true;
    }
  }
  return false;
}

/**
 * Fetches neighborhood polygon boundaries from Overture Maps `divisions.pmtiles`
 * and returns a GeoJSON FeatureCollection filtered to walkable/rideable neighborhood sizes.
 */
export async function fetchNeighborhoodsFromOverture(
  bbox: [number, number, number, number],
): Promise<{
  type: 'FeatureCollection';
  features: any[];
  source: 'overture';
  release: string;
}> {
  const tiles = bboxToTiles(bbox, DIVISIONS_ZOOM);
  if (tiles.length === 0 || tiles.length > MAX_TILES_PER_REQUEST) {
    throw new Error(
      `Requested viewport spans ${tiles.length} division tiles (limit: ${MAX_TILES_PER_REQUEST}). Please zoom in.`,
    );
  }

  const release = await getLatestOvertureRelease();
  const pm = getPMTilesClient(release, 'divisions');

  const fetched = await Promise.all(
    tiles.map(async (t) => {
      const result = await pm.getZxy(t.z, t.x, t.y);
      return result?.data ? { ...t, data: result.data } : null;
    }),
  );

  const byId = new Map<string, { feature: any; areaKm2: number }>();

  for (const tile of fetched) {
    if (!tile) continue;
    const vt = new VectorTile(new PbfReader(new Uint8Array(tile.data)));
    const areaLayer = vt.layers.division_area;
    if (!areaLayer) continue;

    for (let i = 0; i < areaLayer.length; i++) {
      const feature = areaLayer.feature(i);
      const props = feature.properties as Record<string, unknown>;
      const subtype = String(props.subtype || '');
      if (!NEIGHBORHOOD_SUBTYPES.has(subtype)) continue;

      const geojson = feature.toGeoJSON(tile.x, tile.y, tile.z);
      if (geojson.geometry.type !== 'Polygon' && geojson.geometry.type !== 'MultiPolygon') {
        continue;
      }

      if (!geometryIntersectsBbox(geojson.geometry, bbox)) continue;

      const areaKm2 = polygonAreaKm2(geojson.geometry);
      const id = String(props.division_id || props.id || `${subtype}-${i}`);
      const name = String(props['@name'] || props.name || '').trim();
      if (!name) continue;

      const existing = byId.get(id);
      if (!existing) {
        byId.set(id, {
          areaKm2,
          feature: {
            type: 'Feature',
            id,
            geometry: geojson.geometry,
            properties: {
              id,
              name,
              subtype,
              areaKm2: Math.round(areaKm2 * 100) / 100,
            },
          },
        });
      } else {
        const mergedGeom = mergeTilePolygons(existing.feature.geometry, geojson.geometry);
        const totalArea = polygonAreaKm2(mergedGeom);
        existing.areaKm2 = totalArea;
        existing.feature.geometry = mergedGeom;
        existing.feature.properties.areaKm2 = Math.round(totalArea * 100) / 100;
      }
    }
  }

  const validFeatures = Array.from(byId.values())
    .filter(
      (entry) =>
        entry.areaKm2 >= MIN_NEIGHBORHOOD_AREA_KM2 && entry.areaKm2 <= MAX_NEIGHBORHOOD_AREA_KM2,
    )
    .map((entry) => entry.feature);

  return {
    type: 'FeatureCollection',
    features: validFeatures,
    source: 'overture',
    release,
  };
}

/**
 * Fetches city / municipality polygon boundaries (`locality` & `localadmin`, up to 2,500 km²)
 * from Overture Maps `divisions.pmtiles` at zoom 10 so large cities (Lisboa, Porto Alegre,
 * Vienna, Barcelona) are returned cleanly without clipping or neighborhood area caps.
 */
export async function fetchCitiesFromOverture(bbox: [number, number, number, number]): Promise<{
  type: 'FeatureCollection';
  features: any[];
  source: 'overture';
  release: string;
}> {
  const tiles = bboxToTiles(bbox, CITY_DIVISIONS_ZOOM);
  if (tiles.length === 0 || tiles.length > MAX_TILES_PER_REQUEST) {
    throw new Error(
      `Requested area spans ${tiles.length} city division tiles (limit: ${MAX_TILES_PER_REQUEST}).`,
    );
  }

  const release = await getLatestOvertureRelease();
  const pm = getPMTilesClient(release, 'divisions');

  const fetched = await Promise.all(
    tiles.map(async (t) => {
      const result = await pm.getZxy(t.z, t.x, t.y);
      return result?.data ? { ...t, data: result.data } : null;
    }),
  );

  const byId = new Map<string, { feature: any; areaKm2: number }>();

  for (const tile of fetched) {
    if (!tile) continue;
    const vt = new VectorTile(new PbfReader(new Uint8Array(tile.data)));
    const areaLayer = vt.layers.division_area;
    if (!areaLayer) continue;

    for (let i = 0; i < areaLayer.length; i++) {
      const feature = areaLayer.feature(i);
      const props = feature.properties as Record<string, unknown>;
      const subtype = String(props.subtype || '');
      const country = String(props.country || '').toUpperCase();

      // In Portugal (PT) and Croatia (HR), actual cities/municipalities (concelhos like Lisboa/Porto;
      // gradovi/općine like Split/Solin/Zagreb) are `county`, whereas `locality` is sub-city parishes
      // or districts (freguesias like Benfica; gradski kotari like Gradski kotar Lovret).
      // In other countries (Spain, Brazil, Austria...), `locality`/`localadmin` are cities.
      if (country === 'PT' || country === 'HR') {
        if (subtype !== 'county') continue;
      } else {
        if (subtype !== 'locality' && subtype !== 'localadmin') continue;
      }

      const geojson = feature.toGeoJSON(tile.x, tile.y, tile.z);
      if (geojson.geometry.type !== 'Polygon' && geojson.geometry.type !== 'MultiPolygon') {
        continue;
      }

      if (!geometryIntersectsBbox(geojson.geometry, bbox)) continue;

      const areaKm2 = polygonAreaKm2(geojson.geometry);
      const id = String(props.division_id || props.id || `${subtype}-${i}`);
      const name = String(props['@name'] || props.name || '').trim();
      if (!name) continue;

      const existing = byId.get(id);
      if (!existing) {
        byId.set(id, {
          areaKm2,
          feature: {
            type: 'Feature',
            id,
            geometry: geojson.geometry,
            properties: {
              id,
              name,
              subtype,
              country: country || undefined,
              areaKm2: Math.round(areaKm2 * 100) / 100,
            },
          },
        });
      } else {
        const mergedGeom = mergeTilePolygons(existing.feature.geometry, geojson.geometry);
        const totalArea = polygonAreaKm2(mergedGeom);
        existing.areaKm2 = totalArea;
        existing.feature.geometry = mergedGeom;
        existing.feature.properties.areaKm2 = Math.round(totalArea * 100) / 100;
      }
    }
  }

  // Filter by merged total area AFTER stitching all tile pieces together
  for (const [id, entry] of byId.entries()) {
    const subtype = entry.feature.properties?.subtype;
    const maxAllowedArea = subtype === 'county' ? MAX_COUNTY_CITY_AREA_KM2 : MAX_CITY_AREA_KM2;
    if (entry.areaKm2 < MIN_CITY_AREA_KM2 || entry.areaKm2 > maxAllowedArea) {
      byId.delete(id);
    }
  }

  // Exclude regional comarcas / super-municipalities (e.g. Barcelonès, Vallès Occidental,
  // Baix Llobregat) that Overture tags as `locality` but geometrically contain >= 2 actual cities.
  const entries = Array.from(byId.values()).map((entry) => {
    const geom = entry.feature.geometry;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    const rings: number[][][] =
      geom.type === 'Polygon'
        ? [geom.coordinates[0]]
        : (geom.coordinates as number[][][][]).map((p) => p[0]);
    for (const ring of rings) {
      for (const [lng, lat] of ring || []) {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
    return {
      ...entry,
      cLat: (minLat + maxLat) * 0.5,
      cLng: (minLng + maxLng) * 0.5,
    };
  });

  const citiesOnly = entries.filter((candidate) => {
    for (const other of entries) {
      if (other === candidate) continue;
      if (other.areaKm2 >= candidate.areaKm2 * 0.75) continue;
      if (pointInPolygonGeometry(other.cLat, other.cLng, candidate.feature.geometry)) {
        return false;
      }
    }
    return true;
  });

  return {
    type: 'FeatureCollection',
    features: citiesOnly.map((entry) => entry.feature),
    source: 'overture',
    release,
  };
}

/**
 * HTTP handler for POST /api/neighborhoods with 30-day Cloudflare Cache API caching.
 */
export async function handleNeighborhoodsRequest(
  request: Request,
  ctx: ExecutionContext,
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }

  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed. Use POST.' }, { status: 405 });
  }

  try {
    const body = (await request.json()) as { bbox?: unknown; mode?: unknown };
    if (
      !Array.isArray(body.bbox) ||
      body.bbox.length !== 4 ||
      body.bbox.some((v) => typeof v !== 'number' || !Number.isFinite(v))
    ) {
      return Response.json(
        { error: 'Invalid bbox. Expected [minLat, minLng, maxLat, maxLng].' },
        { status: 400 },
      );
    }

    const mode = body.mode === 'cities' ? 'cities' : 'neighborhoods';
    const quantizedBbox = (body.bbox as number[]).map((v) => Math.round(v * 1e3) / 1e3) as [
      number,
      number,
      number,
      number,
    ];

    const cacheKey = new Request(
      `https://rotas-neighborhoods-cache.internal/v8/${mode}/${quantizedBbox.join(',')}`,
      { method: 'GET' },
    );

    const cache = typeof caches !== 'undefined' ? caches.default : undefined;
    if (cache) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set('X-Rotas-Cache', 'HIT');
        return new Response(cached.body, { status: 200, headers });
      }
    }

    const collection =
      mode === 'cities'
        ? await fetchCitiesFromOverture(quantizedBbox)
        : await fetchNeighborhoodsFromOverture(quantizedBbox);
    const payload = JSON.stringify(collection);
    const headers = {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${NEIGHBORHOOD_CACHE_TTL_SECONDS}`,
      'X-Rotas-Cache': 'MISS',
      'X-Rotas-Neighborhood-Source': `overture:${collection.release}`,
    };

    if (cache) {
      ctx.waitUntil(
        cache.put(
          cacheKey,
          new Response(payload, {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': `public, max-age=${NEIGHBORHOOD_CACHE_TTL_SECONDS}`,
              'X-Rotas-Neighborhood-Source': `overture:${collection.release}`,
            },
          }),
        ),
      );
    }

    return new Response(payload, { status: 200, headers });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[overture] Neighborhoods request failed:', message);
    return Response.json({ error: message }, { status: 502 });
  }
}
