import type { Point } from './routeSharing';

const EARTH_RADIUS_METERS = 6371e3;
const DEG_TO_RAD = Math.PI / 180;

/**
 * Computes the great-circle Haversine distance in meters between two geographic points.
 */
export function haversineMeters(a: Point, b: Point): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(a.lat * DEG_TO_RAD) * Math.cos(b.lat * DEG_TO_RAD) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Returns an array of cumulative distances in kilometers for each vertex in `path`.
 * Index 0 is always 0; the last element is the total geodesic length of the polyline.
 */
export function buildCumulativeDistances(path: Point[]): number[] {
  if (path.length === 0) return [];
  const cumulativeKm = new Array<number>(path.length);
  cumulativeKm[0] = 0;
  let accMeters = 0;
  for (let i = 1; i < path.length; i++) {
    accMeters += haversineMeters(path[i - 1], path[i]);
    cumulativeKm[i] = accMeters / 1000;
  }
  return cumulativeKm;
}

export interface TimelineSlice {
  traveledPath: Point[];
  remainingPath: Point[];
  currentPosition: Point | null;
  clampedKm: number;
  totalKm: number;
  progress: number; // 0..1
}

/**
 * Splits a route polyline into `traveledPath` (0 → distanceKm) and `remainingPath`
 * (distanceKm → end), interpolating the exact pin position along the active segment.
 */
export function slicePathAtDistance(
  path: Point[],
  cumulativeKm: number[],
  distanceKm: number,
): TimelineSlice {
  if (path.length === 0 || cumulativeKm.length !== path.length) {
    return {
      traveledPath: [],
      remainingPath: [],
      currentPosition: null,
      clampedKm: 0,
      totalKm: 0,
      progress: 0,
    };
  }

  const totalKm = cumulativeKm[cumulativeKm.length - 1];

  if (path.length === 1 || totalKm <= 0) {
    return {
      traveledPath: [path[0]],
      remainingPath: path,
      currentPosition: path[0],
      clampedKm: 0,
      totalKm: 0,
      progress: 0,
    };
  }

  const clampedKm = Math.max(0, Math.min(totalKm, distanceKm));
  const progress = clampedKm / totalKm;

  if (clampedKm <= 0) {
    return {
      traveledPath: [path[0]],
      remainingPath: path,
      currentPosition: path[0],
      clampedKm: 0,
      totalKm,
      progress: 0,
    };
  }

  if (clampedKm >= totalKm) {
    const last = path[path.length - 1];
    return {
      traveledPath: path,
      remainingPath: [last],
      currentPosition: last,
      clampedKm: totalKm,
      totalKm,
      progress: 1,
    };
  }

  // Binary search for the first index where cumulativeKm[idx] >= clampedKm
  let lo = 1;
  let hi = cumulativeKm.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cumulativeKm[mid] < clampedKm) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const segEndIdx = lo;
  const segStartIdx = segEndIdx - 1;
  const segStartKm = cumulativeKm[segStartIdx];
  const segEndKm = cumulativeKm[segEndIdx];
  const segLenKm = segEndKm - segStartKm;
  const t = segLenKm > 0 ? (clampedKm - segStartKm) / segLenKm : 0;

  const p0 = path[segStartIdx];
  const p1 = path[segEndIdx];
  const currentPosition: Point = {
    lat: p0.lat + (p1.lat - p0.lat) * t,
    lng: p0.lng + (p1.lng - p0.lng) * t,
  };

  const traveledPath = path.slice(0, segStartIdx + 1);
  traveledPath.push(currentPosition);

  const remainingPath = [currentPosition, ...path.slice(segEndIdx)];

  return {
    traveledPath,
    remainingPath,
    currentPosition,
    clampedKm,
    totalKm,
    progress,
  };
}

/**
 * Zero-allocation point interpolation along a polyline at `distanceKm`.
 * Ideal for 60fps route preview playback where only the current marker position is needed.
 */
export function interpolatePositionAtDistance(
  path: Point[],
  cumulativeKm: number[],
  distanceKm: number,
): Point | null {
  const len = path.length;
  if (len === 0 || cumulativeKm.length !== len) return null;
  const totalKm = cumulativeKm[len - 1];
  if (len === 1 || totalKm <= 0 || distanceKm <= 0) return path[0];
  if (distanceKm >= totalKm) return path[len - 1];

  let lo = 1;
  let hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cumulativeKm[mid] < distanceKm) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const segEndIdx = lo;
  const segStartIdx = segEndIdx - 1;
  const segStartKm = cumulativeKm[segStartIdx];
  const segLenKm = cumulativeKm[segEndIdx] - segStartKm;
  const t = segLenKm > 0 ? (distanceKm - segStartKm) / segLenKm : 0;

  const p0 = path[segStartIdx];
  const p1 = path[segEndIdx];
  return {
    lat: p0.lat + (p1.lat - p0.lat) * t,
    lng: p0.lng + (p1.lng - p0.lng) * t,
  };
}
