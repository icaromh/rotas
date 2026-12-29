import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Point } from '../utils/routeSharing';
import { buildCumulativeDistances } from '../utils/routeTimeline';
import type { PlaybackSpeed } from '../components/RouteTimeline';

const BASE_PLAYBACK_DURATION_MS = 12_000;

export function useRouteTimeline(path: Point[]) {
  const cumulativeKm = useMemo(() => buildCumulativeDistances(path), [path]);
  const totalKm = cumulativeKm.length > 0 ? cumulativeKm[cumulativeKm.length - 1] : 0;

  const [prevPath, setPrevPath] = useState(path);
  const [isOpen, setIsOpen] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentKm, setCurrentKm] = useState(0);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);

  if (prevPath !== path) {
    setPrevPath(path);
    setIsOpen(false);
    setIsPlaying(false);
    setCurrentKm(0);
  }

  const speedRef = useRef<PlaybackSpeed>(speed);
  const currentKmRef = useRef<number>(currentKm);

  useEffect(() => {
    speedRef.current = speed;
    currentKmRef.current = currentKm;
  }, [speed, currentKm]);

  // Smooth distance-based playback loop
  useEffect(() => {
    if (!isOpen || !isPlaying || totalKm <= 0) return;

    let rafId: number | null = null;
    let lastTimestamp: number | null = null;

    const tick = (timestamp: number) => {
      if (lastTimestamp === null) {
        lastTimestamp = timestamp;
      }
      const dtMs = Math.min(timestamp - lastTimestamp, 100); // cap large tab-switch jumps
      lastTimestamp = timestamp;

      const deltaKm = (dtMs / BASE_PLAYBACK_DURATION_MS) * speedRef.current * totalKm;
      const nextKm = currentKmRef.current + deltaKm;

      if (nextKm >= totalKm) {
        currentKmRef.current = totalKm;
        setCurrentKm(totalKm);
        setIsPlaying(false);
        return;
      }

      currentKmRef.current = nextKm;
      setCurrentKm(nextKm);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [isOpen, isPlaying, totalKm]);

  const togglePreview = useCallback(() => {
    if (totalKm <= 0) return;
    setIsOpen((prev) => {
      if (prev) {
        setIsPlaying(false);
        setCurrentKm(0);
        return false;
      }
      setCurrentKm(0);
      setIsPlaying(true);
      return true;
    });
  }, [totalKm]);

  const togglePlay = useCallback(() => {
    if (totalKm <= 0) return;
    setIsPlaying((prev) => {
      if (prev) return false;
      if (currentKmRef.current >= totalKm) {
        currentKmRef.current = 0;
        setCurrentKm(0);
      }
      return true;
    });
  }, [totalKm]);

  const seek = useCallback(
    (km: number) => {
      const clamped = Math.max(0, Math.min(totalKm, km));
      setIsPlaying(false);
      currentKmRef.current = clamped;
      setCurrentKm(clamped);
    },
    [totalKm],
  );

  const cycleSpeed = useCallback(() => {
    setSpeed((prev) => (prev === 1 ? 2 : prev === 2 ? 4 : 1));
  }, []);

  const close = useCallback(() => {
    setIsOpen(false);
    setIsPlaying(false);
    currentKmRef.current = 0;
    setCurrentKm(0);
  }, []);

  return {
    isOpen,
    isPlaying,
    currentKm,
    totalKm,
    cumulativeKm,
    speed,
    timelineDistanceKm: isOpen ? currentKm : null,
    togglePreview,
    togglePlay,
    seek,
    cycleSpeed,
    close,
  };
}
