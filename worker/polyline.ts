export const POLYLINE5_PREFIX = 'poly5:';

function encodeSignedNumber(num: number): string {
  let sgnNum = num << 1;
  if (num < 0) {
    sgnNum = ~sgnNum;
  }
  let encoded = '';
  while (sgnNum >= 0x20) {
    encoded += String.fromCharCode((0x20 | (sgnNum & 0x1f)) + 63);
    sgnNum >>= 5;
  }
  encoded += String.fromCharCode(sgnNum + 63);
  return encoded;
}

/**
 * Encodes GeoJSON [lng, lat][] coordinates into a Google Encoded Polyline (precision 1e5).
 * Produces ~5-8x smaller strings than JSON.stringify(coords) with ~1.1 m precision.
 */
export function encodePolyline(coords: [number, number][]): string {
  let lastLat = 0;
  let lastLng = 0;
  let out = '';

  for (const pt of coords) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = pt[0];
    const lat = pt[1];
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const latE5 = Math.round(lat * 1e5);
    const lngE5 = Math.round(lng * 1e5);
    out += encodeSignedNumber(latE5 - lastLat);
    out += encodeSignedNumber(lngE5 - lastLng);
    lastLat = latE5;
    lastLng = lngE5;
  }

  return out;
}

/**
 * Decodes a Google Encoded Polyline (precision 1e5) into GeoJSON [lng, lat][] pairs.
 */
export function decodePolyline(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dlat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dlng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    // GeoJSON [lng, lat]
    coords.push([lng / 1e5, lat / 1e5]);
  }
  return coords;
}

/**
 * Encodes GeoJSON [lng, lat][] coordinates for compact D1 storage in `coordinates_json`.
 */
export function encodeStoredCoordinates(coords: [number, number][]): string {
  return `${POLYLINE5_PREFIX}${encodePolyline(coords)}`;
}

/**
 * Wraps an already-encoded Google polyline5 string (e.g. Strava summary_polyline) for D1 storage.
 */
export function wrapRawPolyline(rawPolyline5: string): string {
  return `${POLYLINE5_PREFIX}${rawPolyline5}`;
}

/**
 * Backward-compatible decoder for `activities.coordinates_json`:
 * - `poly5:...` -> decodes compact Google polyline5 into GeoJSON [lng, lat][]
 * - Legacy JSON array -> parses JSON directly
 */
export function decodeStoredCoordinates(raw: string): [number, number][] {
  if (!raw) return [];
  if (raw.startsWith(POLYLINE5_PREFIX)) {
    return decodePolyline(raw.slice(POLYLINE5_PREFIX.length));
  }
  try {
    const parsed = JSON.parse(raw) as [number, number][];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
