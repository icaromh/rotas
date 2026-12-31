import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { haversineMeters, type LocalActivity } from '@rotas/core';
import {
  deleteLocalActivity,
  deleteSavedPlannedRoute,
  loadCachedCities,
  loadSavedPlannedRoutes,
  type CachedCityAnalyticsRow,
  type SavedPlannedRouteRow,
} from '../storage/db';
import { deleteCloudActivity } from '../api/client';
import { useMobileStore } from '../store/useMobileStore';
import { shareRecordedGpx } from '../utils/stravaGpx';
import { loadRecentActivityImpacts, type RecentActivityImpact } from '../utils/cityProgressUpdater';
import { computeProgressStats } from '../utils/achievements';
import {
  computeActivityDiscoveryMetrics,
  computeActivityNewAreaPct,
} from '../utils/activityShareGeometry';
import { ActivityShareModal, type ActivityShareData } from './ActivityShareModal';

interface LibrarySheetProps {
  visible: boolean;
  initialTab?: 'recorded' | 'imported' | 'saved';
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
  const catEncounters = useMobileStore((s) => s.catEncounters);
  const removeActivity = useMobileStore((s) => s.removeActivity);
  const appendAppNameToStrava = useMobileStore((s) => s.appendAppNameToStrava);
  const setActiveLiveRoute = useMobileStore((s) => s.setActiveLiveRoute);
  const setPendingPreviewRoute = useMobileStore((s) => s.setPendingPreviewRoute);
  const showToast = useMobileStore((s) => s.showToast);

  const [tab, setTab] = useState<'recorded' | 'imported' | 'saved'>(initialTab);
  const [importedLimit, setImportedLimit] = useState(60);
  const [savedRoutes, setSavedRoutes] = useState<SavedPlannedRouteRow[]>([]);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [shareActivity, setShareActivity] = useState<ActivityShareData | null>(null);
  const [recentImpactsById, setRecentImpactsById] = useState<Record<string, RecentActivityImpact>>(
    {},
  );
  const [cachedCities, setCachedCities] = useState<CachedCityAnalyticsRow[]>([]);
  const [explorerLevel, setExplorerLevel] = useState<number | undefined>(undefined);

  const reloadSaved = useCallback(async () => {
    const [rows, impacts, loadedCities] = await Promise.all([
      loadSavedPlannedRoutes().catch(() => []),
      loadRecentActivityImpacts().catch(() => []),
      loadCachedCities().catch(() => []),
    ]);
    setSavedRoutes(rows);
    setCachedCities(loadedCities);
    const map: Record<string, RecentActivityImpact> = {};
    for (const item of impacts) {
      map[item.id] = item;
    }
    setRecentImpactsById(map);
    const stats = computeProgressStats(activities, loadedCities, catEncounters.length);
    setExplorerLevel(stats.explorerLevel);
  }, [activities, catEncounters.length]);

  const [prevVisible, setPrevVisible] = useState(visible);
  if (prevVisible !== visible) {
    setPrevVisible(visible);
    if (visible) {
      setTab(initialTab);
      setImportedLimit(60);
    }
  }

  useEffect(() => {
    if (!visible) return;
    queueMicrotask(() => {
      void reloadSaved();
    });
  }, [visible, reloadSaved]);

  const recordedActivities = useMemo(
    () => activities.filter((a) => a.id.startsWith('live-')),
    [activities],
  );

  const importedActivities = useMemo(
    () => activities.filter((a) => !a.id.startsWith('live-')),
    [activities],
  );

  const sourceStats = useMemo(() => {
    const recKm = recordedActivities.reduce((sum, a) => sum + computeActivityKm(a.coordinates), 0);
    const impKm = importedActivities.reduce((sum, a) => sum + computeActivityKm(a.coordinates), 0);
    return { recKm, impKm };
  }, [recordedActivities, importedActivities]);

  const handleDeleteActivity = (act: LocalActivity) => {
    Alert.alert(
      t('library.deleteActivityTitle'),
      t('library.deleteActivityConfirm', { name: act.name }),
      [
        { text: t('draw.cancel'), style: 'cancel' },
        {
          text: t('live.discard'),
          style: 'destructive',
          onPress: async () => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            removeActivity(act.id);
            await deleteLocalActivity(act.id).catch(() => {});
            void deleteCloudActivity(act.id);
            showToast(t('library.activityDeleted'), 'info');
          },
        },
      ],
    );
  };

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

  const handleShareActivityCard = (act: LocalActivity) => {
    if (act.coordinates.length < 2) return;
    void Haptics.selectionAsync();
    const km = computeActivityKm(act.coordinates);
    const impact = recentImpactsById[act.id];
    const computed = !impact
      ? computeActivityDiscoveryMetrics(act, activities, cachedCities)
      : null;
    const matchedCachedCity = impact?.cityName
      ? cachedCities.find((c) => c.divisionName.toLowerCase() === impact.cityName?.toLowerCase())
      : undefined;
    const newKm = impact ? impact.newKm : computed?.newKm;
    const newAreaPct = impact ? computeActivityNewAreaPct(impact.newKm, km) : computed?.newAreaPct;
    const parsedDate = new Date(act.importedAt);
    const dateLabel = Number.isNaN(parsedDate.getTime())
      ? act.importedAt.slice(0, 10)
      : parsedDate.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
    setShareActivity({
      activityId: act.id,
      title: act.name,
      sport: act.sport,
      dateLabel,
      totalKm: km,
      newKm,
      newAreaPct,
      cityName: impact?.cityName ?? computed?.cityName,
      cityCountry: impact?.cityCountry ?? matchedCachedCity?.country ?? computed?.cityCountry,
      cityDeltaPct: impact?.deltaPct ?? computed?.cityDeltaPct,
      explorerLevel,
      routes: [act.coordinates],
      activityCount: 1,
    });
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
            <Text
              style={[styles.segLabel, tab === 'recorded' && styles.segLabelActive]}
              numberOfLines={1}
            >
              {t('library.recorded')} ({recordedActivities.length})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setTab('imported')}
            style={[styles.segBtn, tab === 'imported' && styles.segBtnActive]}
          >
            <Text
              style={[styles.segLabel, tab === 'imported' && styles.segLabelActive]}
              numberOfLines={1}
            >
              {t('library.imported')} ({importedActivities.length})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setTab('saved')}
            style={[styles.segBtn, tab === 'saved' && styles.segBtnActive]}
          >
            <Text
              style={[styles.segLabel, tab === 'saved' && styles.segLabelActive]}
              numberOfLines={1}
            >
              {t('library.savedPlans')} ({savedRoutes.length})
            </Text>
          </Pressable>
        </View>

        <View style={styles.sourceSummaryStrip}>
          <Text style={styles.sourceSummaryText} numberOfLines={1}>
            {t('library.sourceRotas')}: {recordedActivities.length} · {sourceStats.recKm.toFixed(1)}{' '}
            km
          </Text>
          <Text style={styles.sourceSummaryDot}>·</Text>
          <Text style={styles.sourceSummaryText} numberOfLines={1}>
            {t('library.sourceExternal')}: {importedActivities.length} ·{' '}
            {sourceStats.impKm.toFixed(1)} km
          </Text>
        </View>

        <ScrollView contentContainerStyle={styles.listContent}>
          {tab === 'recorded' || tab === 'imported' ? (
            (tab === 'recorded' ? recordedActivities : importedActivities).length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons
                  name={tab === 'recorded' ? 'radio-button-on-outline' : 'cloud-download-outline'}
                  size={32}
                  color="#a8a29e"
                />
                <Text style={styles.emptyText}>
                  {tab === 'recorded' ? t('library.noRecorded') : t('library.noImported')}
                </Text>
              </View>
            ) : (
              <>
                {(tab === 'recorded'
                  ? recordedActivities
                  : importedActivities.slice(0, importedLimit)
                ).map((act) => {
                  const km = computeActivityKm(act.coordinates);
                  const isRotasRec = act.id.startsWith('live-');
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
                          <View style={styles.titleSourceRow}>
                            <Text style={[styles.cardTitle, { flex: 1 }]} numberOfLines={1}>
                              {act.name}
                            </Text>
                            <View
                              style={[
                                styles.sourceBadge,
                                isRotasRec ? styles.sourceBadgeRotas : styles.sourceBadgeExternal,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.sourceBadgeText,
                                  isRotasRec
                                    ? styles.sourceBadgeTextRotas
                                    : styles.sourceBadgeTextExternal,
                                ]}
                              >
                                {isRotasRec
                                  ? t('library.sourceRotas')
                                  : t('library.sourceExternal')}
                              </Text>
                            </View>
                          </View>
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
                          <Ionicons name="eye-outline" size={15} color="#2f4c2c" />
                          <Text style={styles.previewPillLabel}>{t('library.view')}</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => handleShareActivityCard(act)}
                          style={styles.sharePill}
                        >
                          <Ionicons name="share-social-outline" size={15} color="#ffffff" />
                          <Text style={styles.sharePillLabel}>{t('library.shareStory')}</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void handleExportActivity(act)}
                          disabled={exportingId === act.id}
                          style={styles.gpxPill}
                        >
                          <Ionicons name="download-outline" size={15} color="#1c1917" />
                          <Text style={styles.gpxLabel}>GPX</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => handleDeleteActivity(act)}
                          style={styles.deleteBtn}
                          accessibilityLabel={t('library.deleteActivityTitle')}
                        >
                          <Ionicons name="trash-outline" size={16} color="#b91c1c" />
                        </Pressable>
                      </View>
                    </Pressable>
                  );
                })}
                {tab === 'imported' && importedActivities.length > importedLimit && (
                  <Pressable
                    onPress={() => setImportedLimit((n) => n + 60)}
                    style={styles.showMoreBtn}
                  >
                    <Text style={styles.showMoreText}>
                      {t('library.showMore', {
                        count: importedActivities.length - importedLimit,
                      })}
                    </Text>
                  </Pressable>
                )}
              </>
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
        <ActivityShareModal
          visible={shareActivity !== null}
          activity={shareActivity}
          onClose={() => setShareActivity(null)}
        />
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
  sharePill: {
    height: 38,
    paddingHorizontal: 13,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  sharePillLabel: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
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
  sourceSummaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: '#edeae1',
  },
  sourceSummaryText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#44403c',
    fontVariant: ['tabular-nums'],
  },
  sourceSummaryDot: {
    fontSize: 12,
    fontWeight: '800',
    color: '#a8a29e',
  },
  titleSourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sourceBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  sourceBadgeRotas: {
    backgroundColor: '#e5efe4',
  },
  sourceBadgeExternal: {
    backgroundColor: '#eae6dc',
  },
  sourceBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  sourceBadgeTextRotas: {
    color: '#2f4c2c',
  },
  sourceBadgeTextExternal: {
    color: '#57534e',
  },
  showMoreBtn: {
    marginTop: 4,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  showMoreText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1c1917',
  },
  deleteBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#fee2e2',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
  },
});
