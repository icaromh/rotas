import { haversineMeters } from './routeTimeline';
import {
  isSegmentCompleted,
  type ActivitySegmentGrid,
} from './coverageMatcher';
import type { ActivityFeatureCollection } from './activityParser';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface DivisionCoverageResult {
  totalMeters: number;
  coveredMeters: number;
  percentage: number;
  segmentCount: number;
  coveredSegmentCount: number;
  coveredSegments: [[number, number], [number, number]][];
  uncoveredSegments: [[number, number], [number, number]][];
}

function pointInRing(lat: number, lng: number, ring: LatLng[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lng, yi = ring[i].lat;
    const xj = ring[j].lng, yj = ring[j].lat;
    const intersect =
      (yi > lat) !== (yj > lat) &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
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
  collection?: ActivityFeatureCollection | null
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

/**
 * Computes street completion metrics (total meters, covered meters, %) for a polygon
 * given an Overpass/Overture road graph and a pre-indexed user activity grid.
 */
export function computeDivisionCoverage(
  polygon: LatLng[],
  roadData: { elements?: any[] },
  activityGrid: ActivitySegmentGrid,
  toleranceMeters = 15
): DivisionCoverageResult {
  const elements = roadData?.elements || [];
  const nodes = new Map<number, { lat: number; lon: number }>();

  for (const el of elements) {
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodes.set(el.id, { lat: el.lat, lon: el.lon });
    }
  }

  const seenUndirected = new Set<string>();
  let totalMeters = 0;
  let coveredMeters = 0;
  let segmentCount = 0;
  let coveredSegmentCount = 0;
  const coveredSegments: [[number, number], [number, number]][] = [];
  const uncoveredSegments: [[number, number], [number, number]][] = [];

  for (const el of elements) {
    if (el.type !== 'way' || !Array.isArray(el.nodes)) continue;

    for (let i = 0; i < el.nodes.length - 1; i++) {
      const u = el.nodes[i];
      const v = el.nodes[i + 1];
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      if (seenUndirected.has(key)) continue;
      seenUndirected.add(key);

      const posU = nodes.get(u);
      const posV = nodes.get(v);
      if (!posU || !posV) continue;

      const midLat = (posU.lat + posV.lat) / 2;
      const midLng = (posU.lon + posV.lon) / 2;

      if (!pointInRing(midLat, midLng, polygon)) continue;

      const dist = haversineMeters(
        { lat: posU.lat, lng: posU.lon },
        { lat: posV.lat, lng: posV.lon }
      );
      if (dist <= 0) continue;

      totalMeters += dist;
      segmentCount++;

      if (isSegmentCompleted(posU.lat, posU.lon, posV.lat, posV.lon, activityGrid, toleranceMeters)) {
        coveredMeters += dist;
        coveredSegmentCount++;
        coveredSegments.push([[posU.lat, posU.lon], [posV.lat, posV.lon]]);
      } else {
        uncoveredSegments.push([[posU.lat, posU.lon], [posV.lat, posV.lon]]);
      }
    }
  }

  const percentage = totalMeters > 0 ? (coveredMeters / totalMeters) * 100 : 0;
  return {
    totalMeters,
    coveredMeters,
    percentage,
    segmentCount,
    coveredSegmentCount,
    coveredSegments,
    uncoveredSegments,
  };
}
