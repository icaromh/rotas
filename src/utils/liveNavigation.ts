import { haversineMeters } from './routeTimeline';
import { extractTurnWaypoints, type GpxWaypoint } from './gpxExport';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface LiveNavStatus {
  /** Distance in meters from user's GPS to the nearest point on the route */
  distanceToRouteMeters: number;
  isOffRoute: boolean;
  /** Remaining route distance in km from user's snapped position to finish */
  remainingKm: number;
  /** Next upcoming turn waypoint (or Finish) */
  nextCue: {
    name: string;
    type: string;
    distanceMeters: number;
  } | null;
}

const OFF_ROUTE_THRESHOLD_METERS = 55;

/**
 * Computes real-time navigation telemetry (remaining distance, off-route status,
 * and next upcoming turn cue) given a live GPS position and a route polyline.
 */
export function computeLiveNavStatus(
  position: LatLng,
  path: LatLng[],
  precomputedCues?: GpxWaypoint[]
): LiveNavStatus | null {
  if (path.length < 2) return null;

  // Build cumulative distances along the polyline (in meters)
  const cumMeters: number[] = [0];
  for (let i = 1; i < path.length; i++) {
    cumMeters.push(cumMeters[i - 1] + haversineMeters(path[i - 1], path[i]));
  }
  const totalMeters = cumMeters[cumMeters.length - 1];

  // Snap user position to nearest vertex on the route
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < path.length; i++) {
    const d = haversineMeters(position, path[i]);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }

  const progressMeters = cumMeters[bestIdx];
  const remainingMeters = Math.max(0, totalMeters - progressMeters);

  // Locate the first turn/finish cue strictly ahead of the user along the route
  const cues = precomputedCues ?? extractTurnWaypoints(path);
  let nextCue: LiveNavStatus['nextCue'] = null;

  for (const cue of cues) {
    if (cue.type === 'Start') continue;
    // Find the vertex index matching this cue
    let cueIdx = -1;
    let cueMinD = Infinity;
    for (let i = bestIdx; i < path.length; i++) {
      const d = haversineMeters(cue, path[i]);
      if (d < cueMinD) {
        cueMinD = d;
        cueIdx = i;
        if (d < 2) break;
      }
    }
    if (cueIdx > bestIdx || (cueIdx === bestIdx && cue.type === 'Finish')) {
      const distAhead = Math.max(0, cumMeters[cueIdx] - progressMeters);
      if (distAhead >= 8 || cue.type === 'Finish') {
        nextCue = {
          name: cue.name,
          type: cue.type,
          distanceMeters: distAhead,
        };
        break;
      }
    }
  }

  return {
    distanceToRouteMeters: bestDist,
    isOffRoute: bestDist > OFF_ROUTE_THRESHOLD_METERS,
    remainingKm: remainingMeters / 1000,
    nextCue,
  };
}

export function formatCueDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  const rounded = Math.max(5, Math.round(meters / 5) * 5);
  return `${rounded} m`;
}
