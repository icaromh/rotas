import { haversineMeters } from '@rotas/core';

export type ShareCardTheme = 'paper' | 'dark' | 'sticker-stack' | 'sticker-compact' | 'sticker';

export interface ActivityShareGeometryInput {
  /** GeoJSON `[lng, lat]` polylines (1 for single activity, N for sync batch) */
  routes: Array<[number, number][]>;
  width: number;
  height: number;
  padding?: number;
  maxPointsPerRoute?: number;
}

export interface ProjectedActivityArtwork {
  polylines: Array<Array<[number, number]>>;
  startPoint: [number, number] | null;
  endPoint: [number, number] | null;
  hasRoute: boolean;
  bounds: { minLng: number; minLat: number; maxLng: number; maxLat: number } | null;
}

/**
 * Projects one or more GeoJSON `[lng, lat]` activity polylines onto a 2D canvas
 * rectangle with Mercator cosine aspect-ratio correction and centered framing.
 * Smoothly decimates very dense GPS tracks while preserving start and end points.
 */
export function projectActivityShareArtwork(
  input: ActivityShareGeometryInput,
): ProjectedActivityArtwork {
  const { routes, width, height, padding = 20, maxPointsPerRoute = 1200 } = input;
  if (
    !Array.isArray(routes) ||
    routes.length === 0 ||
    width <= padding * 2 ||
    height <= padding * 2
  ) {
    return { polylines: [], startPoint: null, endPoint: null, hasRoute: false, bounds: null };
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
    return { polylines: [], startPoint: null, endPoint: null, hasRoute: false, bounds: null };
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

  const primary = polylines[0];
  const startPoint = primary ? primary[0] : null;
  const endPoint = primary ? primary[primary.length - 1] : null;

  return {
    polylines,
    startPoint,
    endPoint,
    hasRoute: polylines.length > 0,
    bounds: { minLng, minLat, maxLng, maxLat },
  };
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
