import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { buildCumulativeDistances, interpolatePositionAtDistance } from '@rotas/core';

interface Props {
  routeName: string;
  path: { lat: number; lng: number }[];
  sport: 'walk' | 'bike';
  onPositionChange: (pos: { lat: number; lng: number } | null, follow: boolean) => void;
  onClose: () => void;
}

const SPEEDS = [1, 2, 5, 10] as const;

export const RoutePreviewPlayer: React.FC<Props> = ({
  routeName,
  path,
  sport,
  onPositionChange,
  onClose,
}) => {
  const { t } = useTranslation();
  const cumulativeKm = useMemo(() => buildCumulativeDistances(path), [path]);
  const totalKm = cumulativeKm.length > 0 ? cumulativeKm[cumulativeKm.length - 1] : 0;

  const [isPlaying, setIsPlaying] = useState(true);
  const [speedIdx, setSpeedIdx] = useState(2); // default 5x
  const [followCamera, setFollowCamera] = useState(false);
  const [distanceKm, setDistanceKm] = useState(0);
  const [barWidth, setBarWidth] = useState(240);

  const speed = SPEEDS[speedIdx];
  const lastFrameRef = useRef<number | null>(null);
  const lastUiSyncRef = useRef<number>(0);
  const distanceRef = useRef<number>(0);
  const followCameraRef = useRef<boolean>(followCamera);
  followCameraRef.current = followCamera;
  const onPositionChangeRef = useRef(onPositionChange);
  onPositionChangeRef.current = onPositionChange;

  // Reset playback cleanly if the route path changes
  useEffect(() => {
    distanceRef.current = 0;
    setDistanceKm(0);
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
    const baseKmPerSec = sport === 'bike' ? 0.08 : 0.035;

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
  const estTotalMin = Math.max(1, Math.round((totalKm / (sport === 'bike' ? 16 : 5)) * 60));
  const estElapsedMin = Math.round(estTotalMin * progress);

  const handleScrub = (locationX: number) => {
    if (barWidth <= 0 || totalKm <= 0) return;
    const ratio = Math.max(0, Math.min(1, locationX / barWidth));
    setDistanceKm(ratio * totalKm);
  };

  return (
    <View style={styles.dock}>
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
            if (distanceKm >= totalKm) setDistanceKm(0);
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
    left: 12,
    right: 12,
    bottom: 12,
    backgroundColor: 'rgba(255,255,255,0.97)',
    borderRadius: 24,
    padding: 14,
    gap: 10,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    elevation: 6,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '800', color: '#111827' },
  sub: { fontSize: 12, fontWeight: '600', color: '#4b5563', marginTop: 2 },
  iconChip: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: '#f3f4f6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconChipActive: { backgroundColor: '#4a6b46' },
  trackHit: { paddingVertical: 10 },
  trackBg: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#e5e7eb',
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
    height: 42,
    borderRadius: 14,
    backgroundColor: '#4a6b46',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  playLabel: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  speedBtn: {
    width: 64,
    height: 42,
    borderRadius: 14,
    backgroundColor: '#f3f4f6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedText: { fontSize: 14, fontWeight: '800', color: '#111827' },
});
