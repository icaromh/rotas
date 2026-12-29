import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { buildCumulativeDistances, interpolatePositionAtDistance } from '@rotas/core';

interface Props {
  routeName: string;
  path: { lat: number; lng: number }[];
  sport: 'walk' | 'run' | 'bike';
  bottomOffset?: number;
  onHeightChange?: (height: number) => void;
  onPositionChange: (pos: { lat: number; lng: number } | null, follow: boolean) => void;
  onClose: () => void;
}

const SPEEDS = [1, 2, 5, 10] as const;

export const RoutePreviewPlayer: React.FC<Props> = ({
  routeName,
  path,
  sport,
  bottomOffset = 98,
  onHeightChange,
  onPositionChange,
  onClose,
}) => {
  const { t } = useTranslation();
  const cumulativeKm = useMemo(() => buildCumulativeDistances(path), [path]);
  const totalKm = cumulativeKm.length > 0 ? cumulativeKm[cumulativeKm.length - 1] : 0;

  const [isPlaying, setIsPlaying] = useState(true);
  const [speedIdx, setSpeedIdx] = useState(2); // default 5x
  const [prevPath, setPrevPath] = useState(path);
  const [followCamera, setFollowCamera] = useState(false);
  const [distanceKm, setDistanceKm] = useState(0);
  const [barWidth, setBarWidth] = useState(240);

  if (prevPath !== path) {
    setPrevPath(path);
    setDistanceKm(0);
  }

  const speed = SPEEDS[speedIdx];
  const lastFrameRef = useRef<number | null>(null);
  const lastUiSyncRef = useRef<number>(0);
  const distanceRef = useRef<number>(0);
  const followCameraRef = useRef<boolean>(followCamera);
  const onPositionChangeRef = useRef(onPositionChange);

  useEffect(() => {
    followCameraRef.current = followCamera;
    onPositionChangeRef.current = onPositionChange;
  }, [followCamera, onPositionChange]);

  // Reset playback cleanly if the route path changes
  useEffect(() => {
    distanceRef.current = 0;
    const startPos = interpolatePositionAtDistance(path, cumulativeKm, 0);
    onPositionChangeRef.current(startPos, followCameraRef.current);
  }, [path, cumulativeKm]);

  // Sync position immediately when paused/scrubbed or followCamera toggles
  useEffect(() => {
    if (isPlaying) return;
    distanceRef.current = distanceKm;
    const pos = interpolatePositionAtDistance(path, cumulativeKm, distanceKm);
    onPositionChangeRef.current(pos, followCamera);
  }, [path, cumulativeKm, distanceKm, followCamera, isPlaying]);

  useEffect(() => {
    if (!isPlaying || totalKm <= 0) {
      lastFrameRef.current = null;
      return;
    }

    let rafId = 0;
    let active = true;
    const baseKmPerSec = sport === 'bike' ? 0.08 : sport === 'run' ? 0.055 : 0.035;

    const tick = (now: number) => {
      if (!active) return;
      if (lastFrameRef.current !== null) {
        const dtSec = Math.min(0.1, (now - lastFrameRef.current) / 1000);
        const next = distanceRef.current + dtSec * baseKmPerSec * speed;
        if (next >= totalKm) {
          distanceRef.current = totalKm;
          const endPos = interpolatePositionAtDistance(path, cumulativeKm, totalKm);
          onPositionChangeRef.current(endPos, followCameraRef.current);
          setDistanceKm(totalKm);
          setIsPlaying(false);
          return;
        }
        distanceRef.current = next;
        const pos = interpolatePositionAtDistance(path, cumulativeKm, next);
        onPositionChangeRef.current(pos, followCameraRef.current);
        // Throttle React UI (text + scrubber) updates to ~15fps while dot runs at 60fps
        if (now - lastUiSyncRef.current >= 66) {
          lastUiSyncRef.current = now;
          setDistanceKm(next);
        }
      }
      lastFrameRef.current = now;
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      lastFrameRef.current = null;
    };
  }, [isPlaying, totalKm, sport, speed, path, cumulativeKm]);

  const progress = totalKm > 0 ? Math.min(1, Math.max(0, distanceKm / totalKm)) : 0;
  const estTotalMin = Math.max(
    1,
    Math.round((totalKm / (sport === 'bike' ? 16 : sport === 'run' ? 10 : 5)) * 60),
  );
  const estElapsedMin = Math.round(estTotalMin * progress);

  const handleScrub = (locationX: number) => {
    if (barWidth <= 0 || totalKm <= 0) return;
    const ratio = Math.max(0, Math.min(1, locationX / barWidth));
    const nextDist = ratio * totalKm;
    distanceRef.current = nextDist;
    setDistanceKm(nextDist);
    const pos = interpolatePositionAtDistance(path, cumulativeKm, nextDist);
    onPositionChangeRef.current(pos, followCameraRef.current);
  };

  return (
    <View
      style={[styles.dock, { bottom: bottomOffset }]}
      onLayout={(e: LayoutChangeEvent) => onHeightChange?.(Math.round(e.nativeEvent.layout.height))}
    >
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>
            {routeName}
          </Text>
          <Text style={styles.sub}>
            {distanceKm.toFixed(2)} / {totalKm.toFixed(2)} km · {estElapsedMin}/{estTotalMin} min
          </Text>
        </View>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setFollowCamera((f) => !f);
          }}
          style={[styles.iconChip, followCamera && styles.iconChipActive]}
        >
          <Ionicons
            name="videocam-outline"
            size={16}
            color={followCamera ? '#ffffff' : '#374151'}
          />
        </Pressable>
        <Pressable
          onPress={() => {
            onPositionChangeRef.current(null, false);
            onClose();
          }}
          style={styles.iconChip}
        >
          <Ionicons name="close" size={18} color="#374151" />
        </Pressable>
      </View>

      {/* Interactive Scrubber */}
      <Pressable
        onPress={(e) => handleScrub(e.nativeEvent.locationX)}
        onLayout={(e: LayoutChangeEvent) => setBarWidth(e.nativeEvent.layout.width)}
        style={styles.trackHit}
      >
        <View style={styles.trackBg}>
          <View style={[styles.trackFill, { width: `${progress * 100}%` }]} />
          <View style={[styles.thumb, { left: `${progress * 100}%` }]} />
        </View>
      </Pressable>

      <View style={styles.controlsRow}>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            if (
              !isPlaying &&
              (distanceRef.current >= totalKm - 1e-4 || distanceKm >= totalKm - 1e-4)
            ) {
              distanceRef.current = 0;
              setDistanceKm(0);
              const startPos = interpolatePositionAtDistance(path, cumulativeKm, 0);
              onPositionChangeRef.current(startPos, followCameraRef.current);
            }
            setIsPlaying((p) => !p);
          }}
          style={styles.playBtn}
        >
          <Ionicons name={isPlaying ? 'pause' : 'play'} size={18} color="#ffffff" />
          <Text style={styles.playLabel}>{isPlaying ? t('mobile.pause') : t('mobile.play')}</Text>
        </Pressable>

        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setSpeedIdx((i) => (i + 1) % SPEEDS.length);
          }}
          style={styles.speedBtn}
        >
          <Text style={styles.speedText}>{speed}x</Text>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  dock: {
    position: 'absolute',
    left: 14,
    right: 14,
    backgroundColor: '#f6f4ee',
    borderRadius: 26,
    padding: 16,
    gap: 10,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '800', color: '#1c1917' },
  sub: {
    fontSize: 12,
    fontWeight: '600',
    color: '#57534e',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  iconChip: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconChipActive: { backgroundColor: '#4a6b46' },
  trackHit: { paddingVertical: 10 },
  trackBg: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#ddd7ca',
    justifyContent: 'center',
  },
  trackFill: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#4a6b46',
  },
  thumb: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#4a6b46',
    borderWidth: 2.5,
    borderColor: '#ffffff',
    marginLeft: -8,
  },
  controlsRow: { flexDirection: 'row', gap: 8 },
  playBtn: {
    flex: 1,
    height: 46,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  playLabel: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  speedBtn: {
    width: 66,
    height: 46,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1c1917',
    fontVariant: ['tabular-nums'],
  },
});
