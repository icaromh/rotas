export interface ActivitySegment {
  lat1: number;
  lng1: number;
  lat2: number;
  lng2: number;
}

export interface BoundingBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface ActivitySegmentGrid {
  cellDeg: number;
  cells: Map<string, ActivitySegment[]>;
  segmentCount: number;
}

const DEFAULT_CELL_DEG = 0.00025; // ~27m in latitude
const METERS_PER_DEG_LAT = 111_320;

/**
 * Computes approximate perpendicular distance in meters from point P to segment AB
 * using local equirectangular projection.
 */
export function pointToSegmentMeters(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const cosLat = Math.cos((pLat * Math.PI) / 180);
  const metersPerDegLng = METERS_PER_DEG_LAT * cosLat;

  const px = (pLng - aLng) * metersPerDegLng;
  const py = (pLat - aLat) * METERS_PER_DEG_LAT;
  const bx = (bLng - aLng) * metersPerDegLng;
  const by = (bLat - aLat) * METERS_PER_DEG_LAT;

  const lenSq = bx * bx + by * by;
  if (lenSq === 0) {
    return Math.hypot(px, py);
  }

  let t = (px * bx + py * by) / lenSq;
  t = Math.max(0, Math.min(1, t));

  const dx = px - t * bx;
  const dy = py - t * by;
  return Math.hypot(dx, dy);
}

/**
 * Indexes `[lat, lng][]` activity polylines into a uniform spatial grid for O(1) lookup.
 * If `bbox` is provided, segments outside `bbox` are skipped for speed.
 */
export function buildActivitySegmentGrid(
  polylines: [number, number][][],
  bbox?: BoundingBox,
  cellDeg = DEFAULT_CELL_DEG
): ActivitySegmentGrid {
  const cells = new Map<string, ActivitySegment[]>();
  let segmentCount = 0;

  const insertCell = (cx: number, cy: number, seg: ActivitySegment) => {
    const key = `${cy},${cx}`;
    let bucket = cells.get(key);
    if (!bucket) {
      bucket = [];
      cells.set(key, bucket);
    }
    bucket.push(seg);
  };

  for (const line of polylines) {
    if (!Array.isArray(line) || line.length < 2) continue;

    for (let i = 0; i < line.length - 1; i++) {
      const [lat1, lng1] = line[i];
      const [lat2, lng2] = line[i + 1];

      const segMinLat = Math.min(lat1, lat2);
      const segMaxLat = Math.max(lat1, lat2);
      const segMinLng = Math.min(lng1, lng2);
      const segMaxLng = Math.max(lng1, lng2);

      if (bbox) {
        if (
          segMaxLat < bbox.minLat ||
          segMinLat > bbox.maxLat ||
          segMaxLng < bbox.minLng ||
          segMinLng > bbox.maxLng
        ) {
          continue;
        }
      }

      const seg: ActivitySegment = { lat1, lng1, lat2, lng2 };
      segmentCount++;

      const minCx = Math.floor(segMinLng / cellDeg);
      const maxCx = Math.floor(segMaxLng / cellDeg);
      const minCy = Math.floor(segMinLat / cellDeg);
      const maxCy = Math.floor(segMaxLat / cellDeg);

      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          insertCell(cx, cy, seg);
        }
      }
    }
  }

  return { cellDeg, cells, segmentCount };
}

function isPointCovered(
  lat: number,
  lng: number,
  grid: ActivitySegmentGrid,
  toleranceMeters: number
): boolean {
  const cx = Math.floor(lng / grid.cellDeg);
  const cy = Math.floor(lat / grid.cellDeg);

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const bucket = grid.cells.get(`${cy + dy},${cx + dx}`);
      if (!bucket) continue;
      for (const seg of bucket) {
        if (
          pointToSegmentMeters(lat, lng, seg.lat1, seg.lng1, seg.lat2, seg.lng2) <=
          toleranceMeters
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Returns true if a road segment (u -> v) is sufficiently covered by user activities.
 * Samples points every ~15m along the segment and checks against the spatial grid.
 */
export function isSegmentCompleted(
  uLat: number,
  uLng: number,
  vLat: number,
  vLng: number,
  grid: ActivitySegmentGrid,
  toleranceMeters = 20,
  minCoverageRatio = 0.75
): boolean {
  if (grid.segmentCount === 0) return false;

  const cosLat = Math.cos(((uLat + vLat) * 0.5 * Math.PI) / 180);
  const approxMeters = Math.hypot(
    (vLat - uLat) * METERS_PER_DEG_LAT,
    (vLng - uLng) * METERS_PER_DEG_LAT * cosLat
  );

  const steps = Math.max(2, Math.ceil(approxMeters / 15));
  let covered = 0;

  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const lat = uLat + (vLat - uLat) * t;
    const lng = uLng + (vLng - uLng) * t;
    if (isPointCovered(lat, lng, grid, toleranceMeters)) {
      covered++;
    }
  }

  return covered / (steps + 1) >= minCoverageRatio;
}
