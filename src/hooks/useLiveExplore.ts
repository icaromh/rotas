import { useEffect, useRef, useState } from 'react';
import { haversineMeters } from '../utils/routeTimeline';

export interface LivePosition {
  lat: number;
  lng: number;
  accuracy?: number;
}

const MIN_STEP_METERS = 4;

/**
 * Ephemeral in-memory live GPS tracker + Screen Wake Lock for clearing Fog of War
 * while walking/riding outdoors without recording or saving workouts.
 */
export function useLiveExplore(enabled: boolean) {
  const [position, setPosition] = useState<LivePosition | null>(null);
  const [trail, setTrail] = useState<{ lat: number; lng: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const wakeLockRef = useRef<any>(null);

  useEffect(() => {
    if (!enabled) {
      setError(null);
      if (wakeLockRef.current) {
        wakeLockRef.current.release?.().catch(() => {});
        wakeLockRef.current = null;
      }
      return;
    }

    if (!navigator.geolocation) {
      setError('Geolocation is not supported in this browser.');
      return;
    }

    // Request Screen Wake Lock so the phone stays awake while exploring
    const acquireWakeLock = async () => {
      try {
        if ('wakeLock' in navigator && (navigator as any).wakeLock?.request) {
          wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
        }
      } catch {
        // Wake lock is progressive enhancement; ignore if denied
      }
    };
    acquireWakeLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && enabled) {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const next: LivePosition = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        setPosition(next);
        setError(null);

        setTrail((prev) => {
          if (prev.length === 0) return [{ lat: next.lat, lng: next.lng }];
          const last = prev[prev.length - 1];
          if (haversineMeters(last, next) < MIN_STEP_METERS) return prev;
          return [...prev, { lat: next.lat, lng: next.lng }];
        });
      },
      (err) => {
        setError(err.message || 'Unable to access GPS.');
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 15000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLockRef.current) {
        wakeLockRef.current.release?.().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [enabled]);

  return { position, trail, error };
}
