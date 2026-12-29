import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { buildCumulativeDistances, decodeRoute } from '@rotas/core';
import { RotasMap, type RotasMapRef } from '../src/map/RotasMap';
import { RoutePreviewPlayer } from '../src/components/RoutePreviewPlayer';
import { useMobileStore } from '../src/store/useMobileStore';
import { shareRecordedGpx } from '../src/utils/stravaGpx';
import { AsyncButton } from '../src/components/AsyncButton';

export default function SharedPreviewScreen() {
  const { t } = useTranslation();
  const { route, r, name, mode } = useLocalSearchParams<{
    route?: string;
    r?: string;
    name?: string;
    mode?: string;
  }>();
  const router = useRouter();
  const sportMode = useMobileStore((s) => s.sportMode);
  const setActiveLiveRoute = useMobileStore((s) => s.setActiveLiveRoute);
  const showToast = useMobileStore((s) => s.showToast);

  const rawEncoded = typeof route === 'string' && route ? route : typeof r === 'string' ? r : '';
  const path = useMemo(() => (rawEncoded ? decodeRoute(rawEncoded) : []), [rawEncoded]);
  const routeTitle =
    typeof name === 'string' && name.trim().length > 0 ? name.trim() : t('mobile.sharedRouteTitle');
  const routeSport = mode === 'bike' ? 'bike' : mode === 'walk' ? 'walk' : sportMode;
  const totalKm = useMemo(() => {
    const cum = buildCumulativeDistances(path);
    return cum.length > 0 ? cum[cum.length - 1] : 0;
  }, [path]);

  const mapRef = useRef<RotasMapRef>(null);
  const [isExporting, setIsExporting] = useState(false);
  const lastPreviewCamRef = useRef<number>(0);

  useEffect(() => {
    if (path.length < 2) return;
    const timer = setTimeout(() => {
      mapRef.current?.fitBounds(path);
    }, 250);
    return () => clearTimeout(timer);
  }, [path]);

  const handleClose = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/planner' as Href);
    }
  }, [router]);

  const handlePreviewPositionChange = useCallback(
    (pos: { lat: number; lng: number } | null, follow: boolean) => {
      mapRef.current?.setPreviewPosition(pos);
      if (pos && follow) {
        const now = Date.now();
        if (now - lastPreviewCamRef.current >= 750) {
          lastPreviewCamRef.current = now;
          mapRef.current?.flyTo(pos.lat, pos.lng, 15.5, 700, 'linear');
        }
      }
    },
    [],
  );

  const centerCoord: [number, number] =
    path.length > 0 ? [path[0].lng, path[0].lat] : [2.1686, 41.3874];

  const handleNavigate = () => {
    if (path.length < 2) return;
    setActiveLiveRoute({
      name: routeTitle,
      path,
      distanceKm: totalKm,
      destination: path[path.length - 1] ?? null,
      sport: routeSport,
    });
    router.replace('/(tabs)/live');
  };

  const handleExportGpx = async () => {
    if (path.length < 2 || isExporting) return;
    setIsExporting(true);
    try {
      const now = Date.now();
      await shareRecordedGpx(
        path.map((p, i) => ({ lat: p.lat, lng: p.lng, ts: now + i * 5000 })),
        { name: routeTitle, sport: routeSport },
      );
      showToast(t('mobile.gpxReady'), 'success');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <View style={styles.root}>
      <RotasMap ref={mapRef} activeRoute={path} centerCoord={centerCoord} />

      <SafeAreaView style={styles.topBar} edges={['top']}>
        <Pressable onPress={handleClose} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={18} color="#111827" />
          <Text style={styles.backLabel}>{t('nav.planner')}</Text>
        </Pressable>
        <View style={styles.actionsRow}>
          <AsyncButton
            label="GPX"
            loading={isExporting}
            onPress={handleExportGpx}
            style={styles.gpxBtn}
            textStyle={{ fontSize: 12 }}
          />
          <Pressable onPress={handleNavigate} style={styles.navBtn}>
            <Ionicons name="navigate" size={15} color="#ffffff" />
            <Text style={styles.navLabel}>{t('results.navigateLive')}</Text>
          </Pressable>
        </View>
      </SafeAreaView>

      {path.length >= 2 ? (
        <RoutePreviewPlayer
          routeName={routeTitle}
          path={path}
          sport={routeSport}
          bottomOffset={24}
          onPositionChange={handlePreviewPositionChange}
          onClose={handleClose}
        />
      ) : (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyText}>{t('mobile.invalidSharedLink')}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: {
    position: 'absolute',
    top: 8,
    left: 12,
    right: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  backBtn: {
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.96)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backLabel: { fontSize: 13, fontWeight: '700', color: '#111827' },
  actionsRow: { flexDirection: 'row', gap: 8 },
  gpxBtn: { minHeight: 40, borderRadius: 20, backgroundColor: '#111827', paddingHorizontal: 14 },
  navBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: '#2563eb',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  navLabel: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  emptyCard: {
    position: 'absolute',
    bottom: 24,
    left: 16,
    right: 16,
    backgroundColor: '#ffffff',
    padding: 18,
    borderRadius: 18,
    alignItems: 'center',
  },
  emptyText: { fontSize: 14, fontWeight: '700', color: '#374151' },
});
