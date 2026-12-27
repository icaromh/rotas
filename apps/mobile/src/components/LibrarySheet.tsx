import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { haversineMeters, type LocalActivity } from '@rotas/core';
import {
  deleteSavedPlannedRoute,
  loadSavedPlannedRoutes,
  type SavedPlannedRouteRow,
} from '../storage/db';
import { useMobileStore } from '../store/useMobileStore';
import { shareRecordedGpx } from '../utils/stravaGpx';

interface LibrarySheetProps {
  visible: boolean;
  initialTab?: 'recorded' | 'saved';
  onClose: () => void;
}

function computeActivityKm(coords: [number, number][]): number {
  let meters = 0;
  for (let i = 1; i < coords.length; i++) {
    meters += haversineMeters(
      { lat: coords[i - 1][1], lng: coords[i - 1][0] },
      { lat: coords[i][1], lng: coords[i][0] },
    );
  }
  return meters / 1000;
}

function sportIcon(sport?: string): 'bicycle' | 'fitness' | 'walk' {
  if (sport === 'bike' || sport === 'cycling' || sport === 'ride') return 'bicycle';
  if (sport === 'run' || sport === 'running') return 'fitness';
  return 'walk';
}

export function LibrarySheet({ visible, initialTab = 'recorded', onClose }: LibrarySheetProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const activities = useMobileStore((s) => s.activities);
  const appendAppNameToStrava = useMobileStore((s) => s.appendAppNameToStrava);
  const setActiveLiveRoute = useMobileStore((s) => s.setActiveLiveRoute);
  const setPendingPreviewRoute = useMobileStore((s) => s.setPendingPreviewRoute);
  const showToast = useMobileStore((s) => s.showToast);

  const [tab, setTab] = useState<'recorded' | 'saved'>(initialTab);
  const [savedRoutes, setSavedRoutes] = useState<SavedPlannedRouteRow[]>([]);
  const [exportingId, setExportingId] = useState<string | null>(null);

  const reloadSaved = useCallback(async () => {
    const rows = await loadSavedPlannedRoutes().catch(() => []);
    setSavedRoutes(rows);
  }, []);

  useEffect(() => {
    if (!visible) return;
    setTab(initialTab);
    void reloadSaved();
  }, [visible, initialTab, reloadSaved]);

  const recordedActivities = useMemo(
    () => activities.filter((a) => a.id.startsWith('live-')),
    [activities],
  );

  const handleExportActivity = async (act: LocalActivity) => {
    if (exportingId) return;
    setExportingId(act.id);
    try {
      await Haptics.selectionAsync();
      const baseTs = Date.parse(act.importedAt) || Date.now();
      const points = act.coordinates.map(([lng, lat], idx) => ({
        lat,
        lng,
        ts: baseTs + idx * 4000,
      }));
      const sport = act.sport === 'bike' ? 'bike' : act.sport === 'run' ? 'run' : 'walk';
      await shareRecordedGpx(points, {
        name: act.name,
        sport,
        startedAt: act.importedAt,
        appendAppName: appendAppNameToStrava,
      });
      showToast(t('mobile.gpxReady'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('mobile.gpxError'), 'error');
    } finally {
      setExportingId(null);
    }
  };

  const handlePreviewActivity = (act: LocalActivity) => {
    if (act.coordinates.length < 2) return;
    void Haptics.selectionAsync();
    const sport: 'walk' | 'run' | 'bike' =
      act.sport === 'bike' ? 'bike' : act.sport === 'run' ? 'run' : 'walk';
    const distanceKm = computeActivityKm(act.coordinates);
    const speedKmh = sport === 'bike' ? 16 : sport === 'run' ? 10 : 5;
    const estimatedMinutes = Math.max(1, Math.round((distanceKm / speedKmh) * 60));
    setPendingPreviewRoute({
      id: act.id,
      name: act.name,
      sport,
      distanceKm,
      estimatedMinutes,
      path: act.coordinates.map(([lng, lat]) => ({ lat, lng })),
      isSavedPlan: false,
    });
    onClose();
    router.push('/(tabs)/planner' as Href);
  };

  const handleNavigateSaved = (route: SavedPlannedRouteRow) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setActiveLiveRoute({
      name: route.name,
      path: route.path,
      distanceKm: route.distanceKm,
      destination: route.path[route.path.length - 1] ?? null,
      sport: route.sport,
    });
    onClose();
    router.push('/(tabs)/live');
  };

  const handlePreviewSaved = (route: SavedPlannedRouteRow) => {
    void Haptics.selectionAsync();
    setPendingPreviewRoute({
      id: route.id,
      name: route.name,
      sport: route.sport,
      distanceKm: route.distanceKm,
      estimatedMinutes: route.estimatedMinutes,
      path: route.path,
    });
    onClose();
    router.push('/(tabs)/planner' as Href);
  };

  const handleExportSaved = async (route: SavedPlannedRouteRow) => {
    if (exportingId) return;
    setExportingId(route.id);
    try {
      await Haptics.selectionAsync();
      const now = Date.now();
      await shareRecordedGpx(
        route.path.map((p, idx) => ({ lat: p.lat, lng: p.lng, ts: now + idx * 5000 })),
        {
          name: route.name,
          sport: route.sport,
          startedAt: route.createdAt,
          appendAppName: appendAppNameToStrava,
        },
      );
      showToast(t('mobile.gpxReady'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('mobile.gpxError'), 'error');
    } finally {
      setExportingId(null);
    }
  };

  const handleDeleteSaved = (route: SavedPlannedRouteRow) => {
    Alert.alert(t('library.deleteTitle'), route.name, [
      { text: t('draw.cancel'), style: 'cancel' },
      {
        text: t('live.discard'),
        style: 'destructive',
        onPress: async () => {
          await deleteSavedPlannedRoute(route.id).catch(() => {});
          await reloadSaved();
        },
      },
    ]);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.title}>{t('library.title')}</Text>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <Ionicons name="close" size={18} color="#1c1917" />
          </Pressable>
        </View>

        <View style={styles.segWrap}>
          <Pressable
            onPress={() => setTab('recorded')}
            style={[styles.segBtn, tab === 'recorded' && styles.segBtnActive]}
          >
            <Text style={[styles.segLabel, tab === 'recorded' && styles.segLabelActive]}>
              {t('library.recorded')} ({recordedActivities.length})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setTab('saved')}
            style={[styles.segBtn, tab === 'saved' && styles.segBtnActive]}
          >
            <Text style={[styles.segLabel, tab === 'saved' && styles.segLabelActive]}>
              {t('library.savedPlans')} ({savedRoutes.length})
            </Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.listContent}>
          {tab === 'recorded' ? (
            recordedActivities.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="radio-button-on-outline" size={32} color="#a8a29e" />
                <Text style={styles.emptyText}>{t('library.noRecorded')}</Text>
              </View>
            ) : (
              recordedActivities.map((act) => {
                const km = computeActivityKm(act.coordinates);
                return (
                  <Pressable
                    key={act.id}
                    onPress={() => handlePreviewActivity(act)}
                    style={styles.card}
                  >
                    <View style={styles.cardTop}>
                      <View style={styles.iconBadge}>
                        <Ionicons name={sportIcon(act.sport)} size={18} color="#4a6b46" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle} numberOfLines={1}>
                          {act.name}
                        </Text>
                        <Text style={styles.cardSub}>
                          {km.toFixed(2)} km · {act.importedAt.slice(0, 10)}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.cardActions}>
                      <Pressable
                        onPress={() => handlePreviewActivity(act)}
                        style={styles.previewPill}
                      >
                        <Ionicons name="play-circle-outline" size={15} color="#2f4c2c" />
                        <Text style={styles.previewPillLabel}>{t('mobile.preview')}</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void handleExportActivity(act)}
                        disabled={exportingId === act.id}
                        style={styles.gpxPill}
                      >
                        <Ionicons name="share-outline" size={15} color="#1c1917" />
                        <Text style={styles.gpxLabel}>GPX</Text>
                      </Pressable>
                    </View>
                  </Pressable>
                );
              })
            )
          ) : savedRoutes.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="bookmark-outline" size={32} color="#a8a29e" />
              <Text style={styles.emptyText}>{t('library.noSavedPlans')}</Text>
            </View>
          ) : (
            savedRoutes.map((r) => (
              <View key={r.id} style={styles.card}>
                <View style={styles.cardTop}>
                  <View style={styles.iconBadge}>
                    <Ionicons name={sportIcon(r.sport)} size={18} color="#4a6b46" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle} numberOfLines={1}>
                      {r.name}
                    </Text>
                    <Text style={styles.cardSub}>
                      {r.distanceKm.toFixed(2)} km · {r.estimatedMinutes} min
                    </Text>
                  </View>
                  <Pressable onPress={() => handleDeleteSaved(r)} hitSlop={8}>
                    <Ionicons name="trash-outline" size={17} color="#b91c1c" />
                  </Pressable>
                </View>

                <View style={styles.cardActions}>
                  <Pressable onPress={() => handleNavigateSaved(r)} style={styles.navPill}>
                    <Ionicons name="navigate" size={14} color="#ffffff" />
                    <Text style={styles.navPillLabel}>{t('results.navigateLive')}</Text>
                  </Pressable>
                  <Pressable onPress={() => handlePreviewSaved(r)} style={styles.previewPill}>
                    <Ionicons name="play-circle-outline" size={15} color="#2f4c2c" />
                    <Text style={styles.previewPillLabel}>{t('mobile.preview')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void handleExportSaved(r)}
                    disabled={exportingId === r.id}
                    style={styles.gpxPill}
                  >
                    <Ionicons name="download-outline" size={14} color="#1c1917" />
                    <Text style={styles.gpxLabel}>GPX</Text>
                  </Pressable>
                </View>
              </View>
            ))
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f6f4ee' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },
  title: { fontSize: 20, fontWeight: '800', color: '#1c1917' },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segWrap: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 12,
    backgroundColor: '#eae6dc',
    borderRadius: 999,
    padding: 4,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    height: 38,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segBtnActive: { backgroundColor: '#ffffff' },
  segLabel: { fontSize: 13, fontWeight: '700', color: '#57534e' },
  segLabelActive: { color: '#1c1917' },
  listContent: { paddingHorizontal: 16, paddingBottom: 32, gap: 10 },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 56,
    gap: 10,
  },
  emptyText: { fontSize: 14, color: '#78716c', textAlign: 'center', paddingHorizontal: 24 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 14,
    gap: 10,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#e5efe4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 15, fontWeight: '700', color: '#1c1917' },
  cardSub: { fontSize: 12, color: '#57534e', marginTop: 2, fontVariant: ['tabular-nums'] },
  cardActions: { flexDirection: 'row', gap: 8 },
  navPill: {
    flex: 1,
    height: 38,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  navPillLabel: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  previewPill: {
    height: 38,
    paddingHorizontal: 13,
    borderRadius: 999,
    backgroundColor: '#e5efe4',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  previewPillLabel: { color: '#2f4c2c', fontSize: 13, fontWeight: '700' },
  gpxPill: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  gpxLabel: { color: '#1c1917', fontSize: 13, fontWeight: '700' },
});
