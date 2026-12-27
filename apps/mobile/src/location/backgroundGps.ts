import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Speech from 'expo-speech';
import { setAudioModeAsync } from 'expo-audio';
import { saveActiveSession } from '../storage/db';
import { useMobileStore } from '../store/useMobileStore';

export const ROTAS_BG_LOCATION_TASK = 'ROTAS_BACKGROUND_GPS_TASK';

let foregroundSub: Location.LocationSubscription | null = null;
let lastIngestTs = 0;
let smoothedHeading: number | null = null;
let smoothedLat: number | null = null;
let smoothedLng: number | null = null;

function lerpAngleDeg(from: number, to: number, alpha: number): number {
  let delta = ((to - from + 540) % 360) - 180;
  if (Math.abs(delta) < 1.5) return from;
  return (from + delta * alpha + 360) % 360;
}

function approxMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = (lat2 - lat1) * 111320;
  const dLng = (lng2 - lng1) * 111320 * Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

function ingestLocations(locations: Location.LocationObject[]): void {
  const store = useMobileStore.getState();
  for (const loc of locations) {
    const rawLat = loc.coords.latitude;
    const rawLng = loc.coords.longitude;
    const accuracy = loc.coords.accuracy ?? undefined;
    const speed = loc.coords.speed ?? -1;
    const rawHeading = loc.coords.heading;
    const ts = loc.timestamp || Date.now();

    // Ignore wild low-accuracy GPS spikes once we already have a position
    if (smoothedLat !== null && accuracy !== undefined && accuracy > 45) {
      continue;
    }

    // Deduplicate overlapping foreground + background watcher ticks firing < 600ms apart
    if (
      smoothedLat !== null &&
      smoothedLng !== null &&
      ts - lastIngestTs < 600 &&
      approxMeters(smoothedLat, smoothedLng, rawLat, rawLng) < 4
    ) {
      continue;
    }
    lastIngestTs = ts;

    // Light EMA smoothing removes 1-2m stationary GPS jitter while keeping movement responsive
    if (smoothedLat === null || smoothedLng === null) {
      smoothedLat = rawLat;
      smoothedLng = rawLng;
    } else {
      const jumpM = approxMeters(smoothedLat, smoothedLng, rawLat, rawLng);
      // Snap immediately on large jumps (e.g., tunnel exit), lightly smooth small steps
      const alpha = jumpM > 25 ? 1 : jumpM < 1.2 ? 0.15 : 0.65;
      smoothedLat = smoothedLat + (rawLat - smoothedLat) * alpha;
      smoothedLng = smoothedLng + (rawLng - smoothedLng) * alpha;
    }

    // iOS returns heading = -1 when invalid; only update heading when valid & actually moving
    if (typeof rawHeading === 'number' && rawHeading >= 0 && rawHeading <= 360) {
      if (smoothedHeading === null) {
        smoothedHeading = rawHeading;
      } else if (speed < 0 || speed >= 0.7) {
        smoothedHeading = lerpAngleDeg(smoothedHeading, rawHeading, 0.25);
      }
    }

    const pt = {
      lat: smoothedLat,
      lng: smoothedLng,
      ts,
    };
    store.setLivePosition({
      lat: pt.lat,
      lng: pt.lng,
      accuracy,
      heading: smoothedHeading,
    });
    if (store.liveExplore && !store.livePaused) {
      store.appendLivePoint(pt);
    }
  }

  const latest = useMobileStore.getState();
  if (latest.liveExplore && latest.liveTrail.length > 0) {
    void saveActiveSession({
      startedAt: latest.liveStartedAt || new Date().toISOString(),
      sport: latest.sportMode,
      routeName: latest.activeLiveRoute?.name ?? null,
      points: latest.liveTrail,
    }).catch(() => {});
  }
}

// Define the background task at module top-level (required by expo-task-manager)
TaskManager.defineTask(ROTAS_BG_LOCATION_TASK, async ({ data, error }) => {
  if (error || !data) return;
  const { locations } = data as { locations: Location.LocationObject[] };
  if (!Array.isArray(locations) || locations.length === 0) return;
  ingestLocations(locations);
});

export async function configureBackgroundAudioDucking(): Promise<void> {
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'duckOthers',
    });
  } catch {
    // Ignore if audio session unavailable
  }
}

export function speakTurnCueNative(text: string, language = 'en-US'): void {
  try {
    Speech.stop();
    Speech.speak(text, { language, rate: 1.0 });
  } catch {
    // Ignore speech errors
  }
}

export async function getCurrentFix(): Promise<{
  lat: number;
  lng: number;
  accuracy?: number;
  heading?: number | null;
} | null> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return null;

  try {
    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy ?? undefined,
      heading: pos.coords.heading,
    };
  } catch {
    const last = await Location.getLastKnownPositionAsync().catch(() => null);
    if (!last) return null;
    return {
      lat: last.coords.latitude,
      lng: last.coords.longitude,
      accuracy: last.coords.accuracy ?? undefined,
      heading: last.coords.heading,
    };
  }
}

export async function startBackgroundGps(): Promise<boolean> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return false;

  // Use cached/last-known position immediately so Record never stalls indoors waiting for a cold GPS fix
  if (!useMobileStore.getState().livePosition) {
    const last = await Location.getLastKnownPositionAsync().catch(() => null);
    if (last) {
      useMobileStore.getState().setLivePosition({
        lat: last.coords.latitude,
        lng: last.coords.longitude,
        accuracy: last.coords.accuracy ?? undefined,
        heading: last.coords.heading,
      });
    } else {
      void getCurrentFix().then((fix) => {
        if (fix) useMobileStore.getState().setLivePosition(fix);
      });
    }
  }

  // Always start a foreground watcher so Simulator and "While Using" users get smooth 1 Hz updates
  if (!foregroundSub) {
    foregroundSub = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.BestForNavigation,
        distanceInterval: 2,
        timeInterval: 1000,
      },
      (loc) => ingestLocations([loc]),
    );
  }

  const bg = await Location.requestBackgroundPermissionsAsync().catch(() => ({
    status: 'denied' as const,
  }));
  if (bg.status === 'granted') {
    const alreadyRunning = await Location.hasStartedLocationUpdatesAsync(
      ROTAS_BG_LOCATION_TASK,
    ).catch(() => false);
    if (!alreadyRunning) {
      await Location.startLocationUpdatesAsync(ROTAS_BG_LOCATION_TASK, {
        accuracy: Location.Accuracy.BestForNavigation,
        distanceInterval: 4,
        timeInterval: 2000,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        activityType: Location.ActivityType.Fitness,
        foregroundService: {
          notificationTitle: 'Rotas',
          notificationBody: 'Recording your route and clearing Fog of War.',
          notificationColor: '#4a6b46',
        },
      }).catch(() => {});
    }
  }

  await configureBackgroundAudioDucking();
  return true;
}

export async function stopBackgroundGps(): Promise<void> {
  if (foregroundSub) {
    foregroundSub.remove();
    foregroundSub = null;
  }
  smoothedLat = null;
  smoothedLng = null;
  smoothedHeading = null;
  lastIngestTs = 0;
  const running = await Location.hasStartedLocationUpdatesAsync(ROTAS_BG_LOCATION_TASK).catch(
    () => false,
  );
  if (running) {
    await Location.stopLocationUpdatesAsync(ROTAS_BG_LOCATION_TASK);
  }
}

/**
 * Watches the iPhone's CoreLocation magnetometer/compass heading with smooth shortest-angle filtering.
 * Returns a cleanup function to stop listening.
 */
export function subscribeDeviceHeading(onHeading: (headingDeg: number) => void): () => void {
  let active = true;
  let sub: Location.LocationSubscription | null = null;
  let smoothDeg: number | null = null;
  let lastEmitTs = 0;

  void (async () => {
    try {
      const fg = await Location.getForegroundPermissionsAsync();
      if (!active || fg.status !== 'granted') return;
      sub = await Location.watchHeadingAsync((data) => {
        if (!active) return;
        const raw =
          typeof data.trueHeading === 'number' && data.trueHeading >= 0
            ? data.trueHeading
            : data.magHeading;
        if (typeof raw !== 'number' || raw < 0 || raw > 360) return;

        if (smoothDeg === null) {
          smoothDeg = raw;
        } else {
          smoothDeg = lerpAngleDeg(smoothDeg, raw, 0.28);
        }

        const now = Date.now();
        if (now - lastEmitTs >= 80) {
          lastEmitTs = now;
          onHeading(smoothDeg);
        }
      });
    } catch {
      // Simulator or device without magnetometer
    }
  })();

  return () => {
    active = false;
    sub?.remove();
    sub = null;
  };
}
