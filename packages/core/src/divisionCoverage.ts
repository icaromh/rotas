import { haversineMeters } from './routeTimeline';
import { isSegmentCompleted, type ActivitySegmentGrid } from './coverageMatcher';
import type { ActivityFeatureCollection } from './activityParser';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface PolygonGeometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: any;
}

export type BboxTuple = [number, number, number, number]; // [minLat, minLng, maxLat, maxLng]

export interface DivisionCoverageResult {
  totalMeters: number;
  coveredMeters: number;
  percentage: number;
  segmentCount: number;
  coveredSegmentCount: number;
  coveredSegments: [[number, number], [number, number]][];
  uncoveredSegments: [[number, number], [number, number]][];
  /** Merged contiguous [lng, lat][] polylines for native tile rendering (uncapped). */
  coveredPolylines?: [number, number][][];
  uncoveredPolylines?: [number, number][][];
}

function pointInRing(lat: number, lng: number, ring: LatLng[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lng,
      yi = ring[i].lat;
    const xj = ring[j].lng,
      yj = ring[j].lat;
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInGeoJsonRing(lat: number, lng: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0],
      yi = ring[i][1];
    const xj = ring[j][0],
      yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInGeoJsonPolygonRings(lat: number, lng: number, rings: number[][][]): boolean {
  if (!Array.isArray(rings) || rings.length === 0 || !Array.isArray(rings[0])) return false;
  if (!pointInGeoJsonRing(lat, lng, rings[0])) return false;
  // Check holes
  for (let h = 1; h < rings.length; h++) {
    if (Array.isArray(rings[h]) && pointInGeoJsonRing(lat, lng, rings[h])) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether a `(lat, lng)` point falls inside a GeoJSON Polygon or MultiPolygon
 * (respecting outer rings and interior holes).
 */
export function pointInGeometry(lat: number, lng: number, geometry: PolygonGeometry): boolean {
  if (!geometry || !geometry.coordinates) return false;
  if (geometry.type === 'Polygon') {
    return pointInGeoJsonPolygonRings(lat, lng, geometry.coordinates);
  }
  if (geometry.type === 'MultiPolygon') {
    for (const poly of geometry.coordinates) {
      if (pointInGeoJsonPolygonRings(lat, lng, poly)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Computes `[minLat, minLng, maxLat, maxLng]` bounding box for a Polygon or MultiPolygon.
 */
export function computeGeometryBbox(geometry: PolygonGeometry): BboxTuple | null {
  if (!geometry || !geometry.coordinates) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  const visitRing = (ring: number[][]) => {
    if (!Array.isArray(ring)) return;
    for (const pt of ring) {
      const lng = pt[0];
      const lat = pt[1];
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
  };

  if (geometry.type === 'Polygon') {
    for (const ring of geometry.coordinates) visitRing(ring);
  } else if (geometry.type === 'MultiPolygon') {
    for (const poly of geometry.coordinates) {
      if (Array.isArray(poly)) {
        for (const ring of poly) visitRing(ring);
      }
    }
  }

  if (!Number.isFinite(minLat) || !Number.isFinite(minLng)) return null;
  return [minLat, minLng, maxLat, maxLng];
}

/**
 * Approximate intersection test between a GeoJSON Polygon/MultiPolygon and a bbox.
 * Used to skip ocean/empty road chunks outside irregularly shaped city boundaries.
 */
export function geometryIntersectsBbox(geometry: PolygonGeometry, bbox: BboxTuple): boolean {
  const [minLat, minLng, maxLat, maxLng] = bbox;
  const geomBbox = computeGeometryBbox(geometry);
  if (!geomBbox) return false;
  if (
    geomBbox[2] < minLat ||
    geomBbox[0] > maxLat ||
    geomBbox[3] < minLng ||
    geomBbox[1] > maxLng
  ) {
    return false;
  }

  // 1. Check bbox corners + center + edge midpoints inside geometry
  const midLat = (minLat + maxLat) / 2;
  const midLng = (minLng + maxLng) / 2;
  const samplePts: [number, number][] = [
    [midLat, midLng],
    [minLat, minLng],
    [minLat, maxLng],
    [maxLat, minLng],
    [maxLat, maxLng],
    [minLat, midLng],
    [maxLat, midLng],
    [midLat, minLng],
    [midLat, maxLng],
  ];
  for (const [lat, lng] of samplePts) {
    if (pointInGeometry(lat, lng, geometry)) return true;
  }

  // 2. Check if any geometry vertex falls inside the bbox
  const checkRing = (ring: number[][]): boolean => {
    if (!Array.isArray(ring)) return false;
    for (const [lng, lat] of ring) {
      if (lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng) {
        return true;
      }
    }
    return false;
  };

  if (geometry.type === 'Polygon') {
    return checkRing(geometry.coordinates?.[0]);
  }
  if (geometry.type === 'MultiPolygon') {
    for (const poly of geometry.coordinates) {
      if (checkRing(poly?.[0])) return true;
    }
  }
  return false;
}

/**
 * Samples representative `[lat, lng]` points across all user activity polylines
 * on an adaptive spatial grid so every distinct city/town the user visited is
 * covered without sending redundant coordinates.
 */
export function sampleActivityPoints(
  polylines: [number, number][][],
  initialCellDeg = 0.015,
  maxPoints = 60,
): [number, number][] {
  if (polylines.length === 0) return [];

  let cellDeg = initialCellDeg;
  for (let attempt = 0; attempt < 6; attempt++) {
    const cells = new Map<string, [number, number]>();
    for (const line of polylines) {
      for (const pt of line) {
        const [lat, lng] = pt;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const key = `${Math.floor(lat / cellDeg)},${Math.floor(lng / cellDeg)}`;
        if (!cells.has(key)) {
          cells.set(key, [lat, lng]);
        }
      }
    }
    if (cells.size <= maxPoints || attempt === 5) {
      return Array.from(cells.values()).slice(0, maxPoints);
    }
    cellDeg *= 1.8;
  }

  return [];
}

function lonLatToTileZ14(lon: number, lat: number): { x: number; y: number } {
  const n = 2 ** 14;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n);
  return { x, y };
}

/**
 * Splits a city bounding box into sub-bboxes that each stay comfortably within
 * the Overture `/api/roads` 36-tile limit at zoom 14, optionally pruning chunks
 * that do not intersect the city's polygon geometry.
 */
export function splitBboxIntoRoadChunks(
  bbox: BboxTuple,
  geometry?: PolygonGeometry,
  maxTilesPerAxis = 4,
): BboxTuple[] {
  const [minLat, minLng, maxLat, maxLng] = bbox;
  const nw = lonLatToTileZ14(minLng, maxLat);
  const se = lonLatToTileZ14(maxLng, minLat);

  const tilesX = Math.abs(se.x - nw.x) + 1;
  const tilesY = Math.abs(se.y - nw.y) + 1;

  const cols = Math.max(1, Math.ceil(tilesX / maxTilesPerAxis));
  const rows = Math.max(1, Math.ceil(tilesY / maxTilesPerAxis));

  const latStep = (maxLat - minLat) / rows;
  const lngStep = (maxLng - minLng) / cols;
  const chunks: BboxTuple[] = [];

  for (let r = 0; r < rows; r++) {
    const cMinLat = minLat + r * latStep;
    const cMaxLat = r === rows - 1 ? maxLat : minLat + (r + 1) * latStep;
    for (let c = 0; c < cols; c++) {
      const cMinLng = minLng + c * lngStep;
      const cMaxLng = c === cols - 1 ? maxLng : minLng + (c + 1) * lngStep;
      const chunk: BboxTuple = [cMinLat, cMinLng, cMaxLat, cMaxLng];
      if (!geometry || geometryIntersectsBbox(geometry, chunk)) {
        chunks.push(chunk);
      }
    }
  }

  return chunks;
}

/**
 * Extracts the largest outer ring as `{ lat, lng }[]` from a GeoJSON Polygon or MultiPolygon.
 */
export function extractOuterRing(geometry: { type: string; coordinates: any }): LatLng[] {
  if (!geometry || !geometry.coordinates) return [];
  let bestRing: number[][] = [];

  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates[0])) {
    bestRing = geometry.coordinates[0];
  } else if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    for (const poly of geometry.coordinates) {
      if (Array.isArray(poly?.[0]) && poly[0].length > bestRing.length) {
        bestRing = poly[0];
      }
    }
  }

  return bestRing.map(([lng, lat]) => ({ lat, lng }));
}

/**
 * Extracts `[lat, lng][][]` polylines from a GeoJSON ActivityFeatureCollection.
 */
export function extractActivityPolylines(
  collection?: ActivityFeatureCollection | null,
): [number, number][][] {
  const polylines: [number, number][][] = [];
  if (!collection?.features) return polylines;

  for (const f of collection.features) {
    const geomType: string = f?.geometry?.type || '';
    const coords = f?.geometry?.coordinates as any;
    if (geomType === 'LineString' && Array.isArray(coords)) {
      polylines.push(coords.map(([lng, lat]: [number, number]) => [lat, lng]));
    } else if (geomType === 'MultiLineString' && Array.isArray(coords)) {
      for (const line of coords) {
        if (Array.isArray(line)) {
          polylines.push(line.map(([lng, lat]: [number, number]) => [lat, lng]));
        }
      }
    }
  }

  return polylines;
}

export interface DivisionCoverageAccumulator {
  addRoadData: (roadData: { elements?: any[] }, remainingChunks?: number) => void;
  getResult: () => DivisionCoverageResult;
}

/**
 * Creates an incremental street-coverage accumulator that deduplicates undirected
 * road segments by quantized coordinates (1e-5° ≈ 1.1m), allowing large cities to
 * be processed across multiple road-network chunks without double counting.
 */
export function createDivisionCoverageAccumulator(
  target: LatLng[] | PolygonGeometry,
  activityGrid: ActivitySegmentGrid,
  toleranceMeters = 28,
  collectSegments = true,
  maxUncoveredSegments = 24_000,
  collectPolylines = false,
): DivisionCoverageAccumulator {
  const seenUndirected = new Set<string>();
  let totalMeters = 0;
  let coveredMeters = 0;
  let segmentCount = 0;
  let coveredSegmentCount = 0;
  const coveredSegments: [[number, number], [number, number]][] = [];
  const uncoveredSegments: [[number, number], [number, number]][] = [];
  const coveredPolylines: [number, number][][] = [];
  const uncoveredPolylines: [number, number][][] = [];

  const containsPoint = (lat: number, lng: number): boolean => {
    if (Array.isArray(target)) {
      return pointInRing(lat, lng, target);
    }
    return pointInGeometry(lat, lng, target);
  };

  const addRoadData = (roadData: { elements?: any[] }, remainingChunks = 1) => {
    const elements = roadData?.elements || [];
    const nodes = new Map<number, { lat: number; lon: number }>();
    // Distribute the uncovered-segment budget fairly across remaining chunks so northern
    // districts (e.g. Horta in Barcelona) are never starved by earlier southern chunks.
    const remainingBudget = Math.max(0, maxUncoveredSegments - uncoveredSegments.length);
    const chunkUncoveredCap =
      remainingChunks > 1 ? Math.ceil(remainingBudget / remainingChunks) : remainingBudget;
    let chunkUncoveredAdded = 0;

    for (const el of elements) {
      if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
        nodes.set(el.id, { lat: el.lat, lon: el.lon });
      }
    }

    for (const el of elements) {
      if (el.type !== 'way' || !Array.isArray(el.nodes)) continue;

      let curCoveredRun: [number, number][] = [];
      let curUncoveredRun: [number, number][] = [];
      const flushCovered = () => {
        if (curCoveredRun.length >= 2) coveredPolylines.push(curCoveredRun);
        curCoveredRun = [];
      };
      const flushUncovered = () => {
        if (curUncoveredRun.length >= 2) uncoveredPolylines.push(curUncoveredRun);
        curUncoveredRun = [];
      };

      for (let i = 0; i < el.nodes.length - 1; i++) {
        const u = el.nodes[i];
        const v = el.nodes[i + 1];
        const posU = nodes.get(u);
        const posV = nodes.get(v);
        if (!posU || !posV) {
          if (collectPolylines) {
            flushCovered();
            flushUncovered();
          }
          continue;
        }

        const keyU = `${Math.round(posU.lat * 1e5)},${Math.round(posU.lon * 1e5)}`;
        const keyV = `${Math.round(posV.lat * 1e5)},${Math.round(posV.lon * 1e5)}`;
        if (keyU === keyV) continue;
        const key = keyU < keyV ? `${keyU}|${keyV}` : `${keyV}|${keyU}`;
        if (seenUndirected.has(key)) {
          if (collectPolylines) {
            flushCovered();
            flushUncovered();
          }
          continue;
        }
        seenUndirected.add(key);

        const midLat = (posU.lat + posV.lat) / 2;
        const midLng = (posU.lon + posV.lon) / 2;

        if (!containsPoint(midLat, midLng)) {
          if (collectPolylines) {
            flushCovered();
            flushUncovered();
          }
          continue;
        }

        const dist = haversineMeters(
          { lat: posU.lat, lng: posU.lon },
          { lat: posV.lat, lng: posV.lon },
        );
        if (dist <= 0) {
          if (collectPolylines) {
            flushCovered();
            flushUncovered();
          }
          continue;
        }

        totalMeters += dist;
        segmentCount++;

        if (
          isSegmentCompleted(posU.lat, posU.lon, posV.lat, posV.lon, activityGrid, toleranceMeters)
        ) {
          coveredMeters += dist;
          coveredSegmentCount++;
          if (collectSegments) {
            coveredSegments.push([
              [posU.lat, posU.lon],
              [posV.lat, posV.lon],
            ]);
          }
          if (collectPolylines) {
            flushUncovered();
            if (curCoveredRun.length === 0) {
              curCoveredRun.push([posU.lon, posU.lat], [posV.lon, posV.lat]);
            } else {
              curCoveredRun.push([posV.lon, posV.lat]);
            }
          }
        } else {
          if (
            collectSegments &&
            chunkUncoveredAdded < chunkUncoveredCap &&
            uncoveredSegments.length < maxUncoveredSegments
          ) {
            uncoveredSegments.push([
              [posU.lat, posU.lon],
              [posV.lat, posV.lon],
            ]);
            chunkUncoveredAdded++;
          }
          if (collectPolylines) {
            flushCovered();
            if (curUncoveredRun.length === 0) {
              curUncoveredRun.push([posU.lon, posU.lat], [posV.lon, posV.lat]);
            } else {
              curUncoveredRun.push([posV.lon, posV.lat]);
            }
          }
        }
      }

      if (collectPolylines) {
        flushCovered();
        flushUncovered();
      }
    }
  };

  const getResult = (): DivisionCoverageResult => {
    const percentage = totalMeters > 0 ? (coveredMeters / totalMeters) * 100 : 0;
    return {
      totalMeters,
      coveredMeters,
      percentage,
      segmentCount,
      coveredSegmentCount,
      coveredSegments,
      uncoveredSegments,
      ...(collectPolylines ? { coveredPolylines, uncoveredPolylines } : {}),
    };
  };

  return { addRoadData, getResult };
}

/**
 * Computes street completion metrics (total meters, covered meters, %) for a polygon
 * or GeoJSON Polygon/MultiPolygon given a road graph and a pre-indexed user activity grid.
 */
export function computeDivisionCoverage(
  polygon: LatLng[] | PolygonGeometry,
  roadData: { elements?: any[] },
  activityGrid: ActivitySegmentGrid,
  toleranceMeters = 28,
): DivisionCoverageResult {
  const acc = createDivisionCoverageAccumulator(polygon, activityGrid, toleranceMeters);
  acc.addRoadData(roadData);
  return acc.getResult();
}
