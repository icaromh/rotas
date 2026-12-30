import { haversineMeters } from './routeTimeline';
import { extractTurnWaypoints, type GpxWaypoint } from './gpxExport';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface NavCueInfo {
  name: string;
  type: string;
  distanceMeters: number;
  cueIndex: number;
}

export interface LiveNavStatus {
  /** Distance in meters from user's GPS to the nearest point on the route */
  distanceToRouteMeters: number;
  isOffRoute: boolean;
  /** Monotonic snapped vertex index along the route */
  snappedIdx: number;
  /** Distance covered along the route in km */
  progressKm: number;
  /** Total route length in km */
  totalKm: number;
  /** Remaining route distance in km from user's snapped position to finish */
  remainingKm: number;
  /** Next upcoming turn waypoint (or Finish) */
  nextCue: NavCueInfo | null;
  /** Second upcoming cue ("Then...") when available */
  followingCue: NavCueInfo | null;
}

const OFF_ROUTE_THRESHOLD_METERS = 55;
const FORWARD_WINDOW_METERS = 450;
const BACKWARD_SLACK_VERTICES = 3;
const GLOBAL_FALLBACK_THRESHOLD_METERS = 85;

/**
 * Computes real-time navigation telemetry (remaining distance, off-route status,
 * monotonic progress index, and next upcoming turn cues) given a live GPS position
 * and a route polyline.
 *
 * When `lastProgressIdx` is supplied, snapping searches a forward window around the
 * user's previous progress first so closed loops (Start == Finish) and self-intersecting
 * Eulerian routes do not jump prematurely to the finish.
 */
export function computeLiveNavStatus(
  position: LatLng,
  path: LatLng[],
  precomputedCues?: GpxWaypoint[],
  lastProgressIdx?: number,
): LiveNavStatus | null {
  if (path.length < 2) return null;

  // Build cumulative distances along the polyline (in meters)
  const cumMeters: number[] = [0];
  for (let i = 1; i < path.length; i++) {
    cumMeters.push(cumMeters[i - 1] + haversineMeters(path[i - 1], path[i]));
  }
  const totalMeters = cumMeters[cumMeters.length - 1];

  let bestIdx = 0;
  let bestDist = Infinity;

  if (
    typeof lastProgressIdx === 'number' &&
    lastProgressIdx >= 0 &&
    lastProgressIdx < path.length
  ) {
    // 1. Search a monotonic forward window around lastProgressIdx
    const startIdx = Math.max(0, lastProgressIdx - BACKWARD_SLACK_VERTICES);
    const maxCum = cumMeters[lastProgressIdx] + FORWARD_WINDOW_METERS;

    for (let i = startIdx; i < path.length; i++) {
      if (i > lastProgressIdx && cumMeters[i] > maxCum) break;
      const d = haversineMeters(position, path[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    // 2. Fall back to global search only if user is far outside the forward window
    if (bestDist > GLOBAL_FALLBACK_THRESHOLD_METERS) {
      let globalIdx = bestIdx;
      let globalDist = bestDist;
      for (let i = 0; i < path.length; i++) {
        const d = haversineMeters(position, path[i]);
        if (d < globalDist) {
          globalDist = d;
          globalIdx = i;
        }
      }
      if (globalDist < bestDist) {
        bestIdx = globalIdx;
        bestDist = globalDist;
      }
    }
  } else {
    // Initial snap: prefer earlier vertices when Start == Finish (closed loop)
    for (let i = 0; i < path.length; i++) {
      const d = haversineMeters(position, path[i]);
      if (d < bestDist - 0.5) {
        bestDist = d;
        bestIdx = i;
      }
    }
  }

  const progressMeters = cumMeters[bestIdx];
  const remainingMeters = Math.max(0, totalMeters - progressMeters);

  // Locate the upcoming turn/finish cues strictly ahead of the user along the route
  const cues = precomputedCues ?? extractTurnWaypoints(path);
  let nextCue: NavCueInfo | null = null;
  let followingCue: NavCueInfo | null = null;

  let searchFrom = bestIdx;
  for (let c = 0; c < cues.length; c++) {
    const cue = cues[c];
    if (cue.type === 'Start') continue;

    // Find the first vertex at or after searchFrom matching this cue
    let cueIdx = -1;
    let cueMinD = Infinity;
    for (let i = searchFrom; i < path.length; i++) {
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
        const info: NavCueInfo = {
          name: cue.name,
          type: cue.type,
          distanceMeters: distAhead,
          cueIndex: c,
        };
        if (!nextCue) {
          nextCue = info;
          searchFrom = cueIdx;
        } else {
          followingCue = info;
          break;
        }
      }
    }
  }

  return {
    distanceToRouteMeters: bestDist,
    isOffRoute: bestDist > OFF_ROUTE_THRESHOLD_METERS,
    snappedIdx: bestIdx,
    progressKm: progressMeters / 1000,
    totalKm: totalMeters / 1000,
    remainingKm: remainingMeters / 1000,
    nextCue,
    followingCue,
  };
}

export function formatCueDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  const rounded = Math.max(5, Math.round(meters / 5) * 5);
  return `${rounded} m`;
}

/**
 * Speaks a turn cue offline via Web Speech API and triggers a brief haptic pulse if supported.
 */
export function speakTurnCue(text: string, lang = 'en-US'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(100);
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  } catch {
    // Voice guidance is progressive enhancement
  }
}
