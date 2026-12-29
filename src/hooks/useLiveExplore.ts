import { useEffect, useRef, useState } from 'react';
import { useAppStore, type LivePosition } from '../store/useAppStore';
import { saveActiveLiveSession } from '../utils/activityStorage';

export type { LivePosition };

const CHECKPOINT_EVERY_POINTS = 3;

/**
 * Shared live GPS tracker + Screen Wake Lock + crash-safe IndexedDB auto-checkpointing.
 *
 * Pass `driveGps = true` in the single owning page (`LiveExplore.tsx`) to run
 * `navigator.geolocation.watchPosition`; consumers like `MapContainer.tsx` pass
 * `driveGps = false` to read live position & trail from the shared store without
 * spawning duplicate GPS watchers.
 */
export function useLiveExplore(enabled: boolean, driveGps = false) {
  const position = useAppStore((s) => s.livePosition);
  const trail = useAppStore((s) => s.liveTrail);
  const livePaused = useAppStore((s) => s.livePaused);
  const setLivePosition = useAppStore((s) => s.setLivePosition);
  const appendLivePoint = useAppStore((s) => s.appendLivePoint);

  const [error, setError] = useState<string | null>(null);
  const wakeLockRef = useRef<any>(null);
  const pausedRef = useRef(livePaused);
  const lastCheckpointedLenRef = useRef(0);

  useEffect(() => {
    pausedRef.current = livePaused;
  }, [livePaused]);

  // Auto-checkpoint recorded GPS trail to IndexedDB every few points
  useEffect(() => {
    if (!driveGps || !enabled || trail.length === 0) return;
    if (
      trail.length === 1 ||
      trail.length - lastCheckpointedLenRef.current >= CHECKPOINT_EVERY_POINTS
    ) {
      lastCheckpointedLenRef.current = trail.length;
      const state = useAppStore.getState();
      void saveActiveLiveSession({
        startedAt: state.liveStartedAt || new Date().toISOString(),
        sport: state.sportMode,
        routeName: state.activeLiveRoute?.name ?? null,
        points: trail,
      }).catch(() => {});
    }
  }, [driveGps, enabled, trail]);

  useEffect(() => {
    if (!driveGps) return;

    if (!enabled) {
      if (wakeLockRef.current) {
        wakeLockRef.current.release?.().catch(() => {});
        wakeLockRef.current = null;
      }
      return;
    }

    if (!navigator.geolocation) {
      queueMicrotask(() => setError('Geolocation is not supported in this browser.'));
      return;
    }

    // Request Screen Wake Lock so the phone stays awake while navigating
    const acquireWakeLock = async () => {
      try {
        if ('wakeLock' in navigator && (navigator as any).wakeLock?.request) {
          wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
        }
      } catch {
        // Wake lock is progressive enhancement; ignore if denied
      }
    };
    void acquireWakeLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && enabled) {
        void acquireWakeLock();
      } else if (document.visibilityState === 'hidden') {
        // Persist latest trail immediately if app backgrounds
        const state = useAppStore.getState();
        if (state.liveTrail.length > 0) {
          void saveActiveLiveSession({
            startedAt: state.liveStartedAt || new Date().toISOString(),
            sport: state.sportMode,
            routeName: state.activeLiveRoute?.name ?? null,
            points: state.liveTrail,
          }).catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const next: LivePosition = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          heading: Number.isFinite(pos.coords.heading) ? pos.coords.heading : null,
        };
        setLivePosition(next);
        setError(null);

        if (!pausedRef.current) {
          appendLivePoint({ lat: next.lat, lng: next.lng, ts: pos.timestamp || Date.now() });
        }
      },
      (err) => {
        setError(err.message || 'Unable to access GPS.');
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 15000,
      },
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLockRef.current) {
        wakeLockRef.current.release?.().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [driveGps, enabled, setLivePosition, appendLivePoint]);

  return { position, trail, error };
}
