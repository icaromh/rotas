import { haversineMeters, type LocalActivity } from '@rotas/core';

export type CatId = 'cappuccino' | 'limoncello';

export interface DailyCatSpawn {
  id: string;
  catId: CatId;
  rarity: 'daily' | 'rare';
  dateKey: string;
  lat: number;
  lng: number;
  discovered: boolean;
}

export interface CatEncounterRecord {
  id: string;
  catId: CatId;
  dateKey: string;
  lat: number;
  lng: number;
  discoveredAt: string;
}

export const CAT_DISCOVERY_RADIUS_METERS = 45;

export function getTodayDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function nextRand(state: { s: number }): number {
  // Mulberry32 deterministic PRNG
  state.s = (state.s + 0x6d2b79f5) >>> 0;
  let t = state.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function offsetLatLng(
  center: { lat: number; lng: number },
  distanceMeters: number,
  bearingRad: number,
): { lat: number; lng: number } {
  const dLat = (distanceMeters * Math.cos(bearingRad)) / 111320;
  const cosLat = Math.max(0.15, Math.cos((center.lat * Math.PI) / 180));
  const dLng = (distanceMeters * Math.sin(bearingRad)) / (111320 * cosLat);
  return {
    lat: center.lat + dLat,
    lng: center.lng + dLng,
  };
}

/**
 * Sample visited activity points near the anchor so we can prefer unvisited spots
 * without scanning 2,000+ worldwide activities on every frame.
 */
function sampleNearbyVisitedPoints(
  anchor: { lat: number; lng: number },
  activities: LocalActivity[],
  maxDistDeg = 0.035,
): { lat: number; lng: number }[] {
  const pts: { lat: number; lng: number }[] = [];
  for (const act of activities) {
    const coords = act.coordinates;
    if (!coords || coords.length === 0) continue;
    // Quick check on first point to skip faraway cities
    const [firstLng, firstLat] = coords[0];
    if (
      Math.abs(firstLat - anchor.lat) > maxDistDeg * 4 ||
      Math.abs(firstLng - anchor.lng) > maxDistDeg * 4
    ) {
      continue;
    }
    const step = Math.max(1, Math.floor(coords.length / 40));
    for (let i = 0; i < coords.length; i += step) {
      const [lng, lat] = coords[i];
      if (Math.abs(lat - anchor.lat) <= maxDistDeg && Math.abs(lng - anchor.lng) <= maxDistDeg) {
        pts.push({ lat, lng });
      }
    }
  }
  return pts;
}

function minDistanceToVisited(
  pt: { lat: number; lng: number },
  visited: { lat: number; lng: number }[],
): number {
  if (visited.length === 0) return Infinity;
  let best = Infinity;
  for (const v of visited) {
    const d = haversineMeters(pt, v);
    if (d < best) best = d;
    if (best < 40) return best;
  }
  return best;
}

function pickBestUnvisitedSpot(
  cellAnchor: { lat: number; lng: number },
  visited: { lat: number; lng: number }[],
  rng: { s: number },
  minMeters: number,
  maxMeters: number,
  avoidSpot?: { lat: number; lng: number } | null,
): { lat: number; lng: number } {
  let bestPt = offsetLatLng(cellAnchor, (minMeters + maxMeters) / 2, nextRand(rng) * Math.PI * 2);
  let bestScore = -1;

  for (let i = 0; i < 24; i++) {
    const dist = minMeters + nextRand(rng) * (maxMeters - minMeters);
    const angle = nextRand(rng) * Math.PI * 2;
    const candidate = offsetLatLng(cellAnchor, dist, angle);
    if (avoidSpot && haversineMeters(candidate, avoidSpot) < 250) continue;

    const visitedDist = minDistanceToVisited(candidate, visited);
    const score = Math.min(visitedDist, 300);
    if (score > bestScore) {
      bestScore = score;
      bestPt = candidate;
    }
    if (visitedDist >= 90) {
      // Found a great unvisited spot right away
      return candidate;
    }
  }

  return bestPt;
}

/**
 * Generates deterministic daily spawns for Cappuccino (daily) and Limoncello (rare)
 * around the user's ~2.2 km spatial grid cell, preferring unvisited streets/areas.
 */
export function generateDailyCatSpawns(
  anchor: { lat: number; lng: number },
  activities: LocalActivity[],
  discoveredIds: Set<string>,
  dateKey = getTodayDateKey(),
): DailyCatSpawn[] {
  // Snap to ~2.2 km spatial cell so spawns stay fixed all day while walking around
  const cellLat = Math.round(anchor.lat * 50) / 50;
  const cellLng = Math.round(anchor.lng * 50) / 50;
  const cellKey = `${cellLat.toFixed(2)},${cellLng.toFixed(2)}`;
  const cellAnchor = { lat: cellLat, lng: cellLng };

  const visited = sampleNearbyVisitedPoints(cellAnchor, activities);
  const rng = { s: hashSeed(`rotas-cats:${dateKey}:${cellKey}`) };

  const spawns: DailyCatSpawn[] = [];

  // 1. Cappuccino — spawns every day on an unvisited spot 300–1,050 m away
  const capPos = pickBestUnvisitedSpot(cellAnchor, visited, rng, 300, 1050);
  const capId = `${dateKey}:cappuccino:${cellKey}`;
  spawns.push({
    id: capId,
    catId: 'cappuccino',
    rarity: 'daily',
    dateKey,
    lat: capPos.lat,
    lng: capPos.lng,
    discovered: discoveredIds.has(capId),
  });

  // 2. Limoncello — rare encounter (~40% daily chance, deterministic per day+cell)
  const rareRoll = nextRand(rng);
  if (rareRoll < 0.4) {
    const limPos = pickBestUnvisitedSpot(cellAnchor, visited, rng, 550, 1450, capPos);
    const limId = `${dateKey}:limoncello:${cellKey}`;
    spawns.push({
      id: limId,
      catId: 'limoncello',
      rarity: 'rare',
      dateKey,
      lat: limPos.lat,
      lng: limPos.lng,
      discovered: discoveredIds.has(limId),
    });
  }

  return spawns;
}

/**
 * Checks whether any GPS point came within `radiusMeters` of an undiscovered spawn.
 */
export function findDiscoveredCatSpawns(
  points: { lat: number; lng: number }[],
  spawns: DailyCatSpawn[],
  radiusMeters = CAT_DISCOVERY_RADIUS_METERS,
): DailyCatSpawn[] {
  if (points.length === 0 || spawns.length === 0) return [];
  const hits: DailyCatSpawn[] = [];
  for (const spawn of spawns) {
    if (spawn.discovered) continue;
    for (const pt of points) {
      if (haversineMeters(pt, spawn) <= radiusMeters) {
        hits.push(spawn);
        break;
      }
    }
  }
  return hits;
}
