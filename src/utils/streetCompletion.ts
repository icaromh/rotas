import { fetchRoadNetworkBbox } from '../api/overpass';
import type { ActivityFeatureCollection } from './activityParser';
import {
  buildActivitySegmentGrid,
  isSegmentCompleted,
  type ActivitySegmentGrid,
} from './coverageMatcher';
import { extractActivityPolylines, type BboxTuple } from './divisionCoverage';
import { findCompletedBlocks } from './blockCompletion';

export const STREET_CELL_DEG = 0.02; // ~2.2 km lat × ~1.6 km lng at mid-latitudes
const DEFAULT_STREET_TOLERANCE_METERS = 24;

const roadCellPromiseCache = new Map<string, Promise<any[]>>();
const matchedCellCache = new Map<string, GeoJSON.Feature[]>();

export function computeActivitySignature(collection?: ActivityFeatureCollection | null): string {
  if (!collection?.features?.length) return '0:0';
  let pts = 0;
  for (const f of collection.features) {
    const geom = f?.geometry as any;
    if (geom?.type === 'LineString' && Array.isArray(geom.coordinates)) {
      pts += geom.coordinates.length;
    } else if (geom?.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
      for (const line of geom.coordinates) {
        if (Array.isArray(line)) pts += line.length;
      }
    }
  }
  return `${collection.features.length}:${pts}`;
}

export function cellKeyToBbox(key: string, cellDeg = STREET_CELL_DEG): BboxTuple {
  const [cyStr, cxStr] = key.split(',');
  const cy = Number(cyStr);
  const cx = Number(cxStr);
  return [cy * cellDeg, cx * cellDeg, (cy + 1) * cellDeg, (cx + 1) * cellDeg];
}

function pointToCellKey(lat: number, lng: number, cellDeg = STREET_CELL_DEG): string {
  return `${Math.floor(lat / cellDeg)},${Math.floor(lng / cellDeg)}`;
}

/**
 * Returns sorted unique `cy,cx` cell keys touched by any activity polyline,
 * optionally filtered to cells overlapping `viewportBbox`.
 */
export function getActiveCellKeys(
  polylines: [number, number][][],
  viewportBbox?: BboxTuple,
  cellDeg = STREET_CELL_DEG
): string[] {
  const keys = new Set<string>();

  for (const line of polylines) {
    if (!Array.isArray(line) || line.length === 0) continue;
    for (let i = 0; i < line.length; i++) {
      const [lat, lng] = line[i];
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      keys.add(pointToCellKey(lat, lng, cellDeg));

      if (i > 0) {
        const [pLat, pLng] = line[i - 1];
        const midLat = (pLat + lat) * 0.5;
        const midLng = (pLng + lng) * 0.5;
        if (Number.isFinite(midLat) && Number.isFinite(midLng)) {
          keys.add(pointToCellKey(midLat, midLng, cellDeg));
        }
      }
    }
  }

  if (!viewportBbox) {
    return Array.from(keys).sort();
  }

  const [minLat, minLng, maxLat, maxLng] = viewportBbox;
  const minCy = Math.floor(minLat / cellDeg);
  const maxCy = Math.floor(maxLat / cellDeg);
  const minCx = Math.floor(minLng / cellDeg);
  const maxCx = Math.floor(maxLng / cellDeg);

  return Array.from(keys)
    .filter((key) => {
      const [cyStr, cxStr] = key.split(',');
      const cy = Number(cyStr);
      const cx = Number(cxStr);
      return cy >= minCy && cy <= maxCy && cx >= minCx && cx <= maxCx;
    })
    .sort();
}

/**
 * Matches user activity polylines against an Overture/OSM road graph (`elements`),
 * returning deduplicated completed street-segment `LineString` features snapped to exact
 * road vertices plus completed enclosed city-block `Polygon` features.
 */
export function matchRoadElementsToActivities(
  elements: any[],
  activityGrid: ActivitySegmentGrid,
  toleranceMeters = DEFAULT_STREET_TOLERANCE_METERS
): GeoJSON.Feature[] {
  const nodes = new Map<number, { lat: number; lon: number }>();
  for (const el of elements) {
    if (el?.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodes.set(el.id, { lat: el.lat, lon: el.lon });
    }
  }

  const seenUndirected = new Set<string>();
  const completedSegmentKeys = new Set<string>();
  const features: GeoJSON.Feature[] = [];

  for (const el of elements) {
    if (el?.type !== 'way' || !Array.isArray(el.nodes)) continue;
    for (let i = 0; i < el.nodes.length - 1; i++) {
      const posU = nodes.get(el.nodes[i]);
      const posV = nodes.get(el.nodes[i + 1]);
      if (!posU || !posV) continue;

      const keyU = `${Math.round(posU.lat * 1e5)},${Math.round(posU.lon * 1e5)}`;
      const keyV = `${Math.round(posV.lat * 1e5)},${Math.round(posV.lon * 1e5)}`;
      if (keyU === keyV) continue;
      const key = keyU < keyV ? `${keyU}|${keyV}` : `${keyV}|${keyU}`;
      if (seenUndirected.has(key)) continue;
      seenUndirected.add(key);

      if (
        isSegmentCompleted(
          posU.lat,
          posU.lon,
          posV.lat,
          posV.lon,
          activityGrid,
          toleranceMeters
        )
      ) {
        completedSegmentKeys.add(key);
        features.push({
          type: 'Feature',
          properties: {
            kind: 'street',
            segKey: key,
            wayId: typeof el.id === 'number' ? el.id : undefined,
          },
          geometry: {
            type: 'LineString',
            coordinates: [
              [posU.lon, posU.lat],
              [posV.lon, posV.lat],
            ],
          },
        });
      }
    }
  }

  // Detect and emit completed enclosed city blocks (no uncompleted interior streets)
  const completedBlocks = findCompletedBlocks(elements, completedSegmentKeys);
  for (const block of completedBlocks) {
    features.push(block);
  }

  return features;
}

async function fetchRoadCellElements(cellKey: string): Promise<any[]> {
  let cached = roadCellPromiseCache.get(cellKey);
  if (!cached) {
    const bbox = cellKeyToBbox(cellKey);
    cached = fetchRoadNetworkBbox(bbox, 'bike', 'any', 'overture')
      .then((res) => (Array.isArray(res?.elements) ? res.elements : []))
      .catch(() => []);
    roadCellPromiseCache.set(cellKey, cached);
  }
  return cached;
}

/**
 * Resolves deduplicated, street-snapped completed segments for all activity cells
 * overlapping `viewportBbox`. Uses in-memory cell caching so panning/zooming is instant.
 */
export async function resolveCompletedStreets(
  collection: ActivityFeatureCollection,
  viewportBbox?: BboxTuple,
  signal?: { cancelled: boolean }
): Promise<GeoJSON.FeatureCollection> {
  const polylines = extractActivityPolylines(collection);
  if (polylines.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  const sig = computeActivitySignature(collection);
  const cellKeys = getActiveCellKeys(polylines, viewportBbox);
  if (cellKeys.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  const activityGrid = buildActivitySegmentGrid(polylines);
  const missingKeys = cellKeys.filter((k) => !matchedCellCache.has(`${sig}|${k}`));

  // Fetch up to 4 road cells concurrently
  const CONCURRENCY = 4;
  for (let i = 0; i < missingKeys.length; i += CONCURRENCY) {
    if (signal?.cancelled) {
      return { type: 'FeatureCollection', features: [] };
    }
    const batch = missingKeys.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (cellKey) => {
        const elements = await fetchRoadCellElements(cellKey);
        if (signal?.cancelled) return;
        const feats = matchRoadElementsToActivities(elements, activityGrid);
        matchedCellCache.set(`${sig}|${cellKey}`, feats);
      })
    );
  }

  const seenSegKeys = new Set<string>();
  const combined: GeoJSON.Feature[] = [];

  for (const cellKey of cellKeys) {
    const feats = matchedCellCache.get(`${sig}|${cellKey}`);
    if (!feats) continue;
    for (const f of feats) {
      const segKey = (f.properties as any)?.segKey as string | undefined;
      if (segKey) {
        if (seenSegKeys.has(segKey)) continue;
        seenSegKeys.add(segKey);
      }
      combined.push(f);
    }
  }

  return { type: 'FeatureCollection', features: combined };
}
