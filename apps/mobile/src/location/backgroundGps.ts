import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Speech from 'expo-speech';
import { setAudioModeAsync } from 'expo-audio';
import { saveActiveSession } from '../storage/db';
import { useMobileStore } from '../store/useMobileStore';

export const ROTAS_BG_LOCATION_TASK = 'ROTAS_BACKGROUND_GPS_TASK';

let foregroundSub: Location.LocationSubscription | null = null;

function ingestLocations(locations: Location.LocationObject[]): void {
  const store = useMobileStore.getState();
  for (const loc of locations) {
    const pt = {
      lat: loc.coords.latitude,
      lng: loc.coords.longitude,
      ts: loc.timestamp || Date.now(),
    };
    store.setLivePosition({
      lat: pt.lat,
      lng: pt.lng,
      accuracy: loc.coords.accuracy ?? undefined,
      heading: loc.coords.heading,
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

  // Always start a foreground watcher so Simulator and "While Using" users get live updates
  if (!foregroundSub) {
    foregroundSub = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.BestForNavigation,
        distanceInterval: 3,
        timeInterval: 1500,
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
  const running = await Location.hasStartedLocationUpdatesAsync(ROTAS_BG_LOCATION_TASK).catch(
    () => false,
  );
  if (running) {
    await Location.stopLocationUpdatesAsync(ROTAS_BG_LOCATION_TASK);
  }
}
