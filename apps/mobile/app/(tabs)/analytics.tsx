import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import {
  buildActivitySegmentGrid,
  isSegmentCompleted,
} from '@rotas/core';
import { RotasMap, type FocusTarget } from '../../src/map/RotasMap';
import {
  loadCachedCities,
  saveCachedCities,
  type CachedCityAnalyticsRow,
} from '../../src/storage/db';
import { fetchCloudCoverage } from '../../src/api/client';
import { API_BASE } from '../../src/api/config';
import { useMobileStore } from '../../src/store/useMobileStore';

function getPct(c: CachedCityAnalyticsRow): number {
  return c.totalMeters > 0 ? (c.coveredMeters / c.totalMeters) * 100 : 0;
}

function colorForPct(pct: number): string {
  if (pct >= 90) return '#15803d';
  if (pct >= 50) return '#22c55e';
  if (pct >= 25) return '#84cc16';
  if (pct >= 5) return '#f59e0b';
  return '#64748b';
}

export default function AnalyticsScreen() {
  const { t } = useTranslation();
  const user = useMobileStore((s) => s.user);
  const activities = useMobileStore((s) => s.activities);
  const showToast = useMobileStore((s) => s.showToast);

  const [cities, setCities] = useState<CachedCityAnalyticsRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sheetState, setSheetState] = useState<'peek' | 'half'>('half');
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [loadingCityName, setLoadingCityName] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const hydrate = useCallback(async (manual = false) => {
    setIsRefreshing(true);
    try {
      const local = await loadCachedCities().catch(() => []);
      if (local.length > 0) {
        setCities(local);
      }
      if (user) {
        const cloud = await fetchCloudCoverage().catch(() => []);
        if (cloud.length > 0) {
          const byKey = new Map(local.map((l) => [`${l.divisionId}:${l.sport}`, l]));
          const merged: CachedCityAnalyticsRow[] = cloud
            .filter((r) => r.subtype === 'city')
            .map((r) => ({
              ...r,
              ...(byKey.get(`${r.divisionId}:${r.sport}`) || {}),
            }));
          setCities(merged);
          // Fly to first city automatically if none focused yet
          if (merged[0]?.bbox && !selectedId) {
            const [w, s, e, n] = merged[0].bbox;
            setFocusTarget({ lat: (s + n) / 2, lng: (w + e) / 2, zoom: 11.8, nonce: Date.now() });
          }
        }
      }
      if (manual) {
        showToast('Analytics updated.', 'success');
      }
    } catch {
      if (manual) showToast('Failed to refresh analytics.', 'error');
    } finally {
      setIsRefreshing(false);
    }
  }, [user, selectedId, showToast]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const handleSelectCity = async (city: CachedCityAnalyticsRow) => {
    await Haptics.selectionAsync();
    const key = `${city.divisionId}:${city.sport}`;
    setSelectedId(key);
    setSheetState('peek');

    // Immediately fly camera to the city's bbox
    if (Array.isArray(city.bbox) && city.bbox.length === 4) {
      const [w, s, e, n] = city.bbox;
      setFocusTarget({
        lat: (s + n) / 2,
        lng: (w + e) / 2,
        zoom: 12.2,
        nonce: Date.now(),
      });
    }

    // If streets & polygon are already cached locally, we're done!
    if (
      city.geometry &&
      ((city.coveredSegments && city.coveredSegments.length > 0) ||
        (city.uncoveredSegments && city.uncoveredSegments.length > 0))
    ) {
      return;
    }

    // Otherwise fetch boundary + roads on demand from Worker API and cache in SQLite
    if (!Array.isArray(city.bbox) || city.bbox.length !== 4) return;
    setLoadingCityName(city.divisionName);
    try {
      const [w, s, e, n] = city.bbox;
      const bboxParam = `${s},${w},${n},${e}`;

      // 1. Fetch city boundary polygon
      let geometry = city.geometry;
      if (!geometry) {
        const divRes = await fetch(`${API_BASE}/api/neighborhoods?bbox=${encodeURIComponent(bboxParam)}`);
        if (divRes.ok) {
          const divJson = (await divRes.json()) as { features?: any[] };
          const match = (divJson.features || []).find(
            (f) =>
              String(f.id) === String(city.divisionId) ||
              (f.properties?.name || '').toLowerCase() === city.divisionName.toLowerCase()
          );
          if (match?.geometry) {
            geometry = match.geometry;
          }
        }
      }

      // 2. Fetch roads in city bbox and classify covered vs uncovered against user's activities
      const roadsRes = await fetch(
        `${API_BASE}/api/roads?bbox=${encodeURIComponent(bboxParam)}&sport=${city.sport}`
      );
      let coveredSegments: [[number, number], [number, number]][] = city.coveredSegments || [];
      let uncoveredSegments: [[number, number], [number, number]][] = city.uncoveredSegments || [];

      if (roadsRes.ok) {
        const roadsJson = (await roadsRes.json()) as { features?: any[] };
        const grid = buildActivitySegmentGrid(activities.map((a) => a.coordinates));
        coveredSegments = [];
        uncoveredSegments = [];

        for (const feat of roadsJson.features || []) {
          const geom = feat.geometry;
          const lines: [number, number][][] =
            geom?.type === 'LineString'
              ? [geom.coordinates]
              : geom?.type === 'MultiLineString'
                ? geom.coordinates
                : [];

          for (const line of lines) {
            for (let i = 0; i < line.length - 1; i++) {
              const [lng1, lat1] = line[i];
              const [lng2, lat2] = line[i + 1];
              const seg: [[number, number], [number, number]] = [
                [lat1, lng1],
                [lat2, lng2],
              ];
              if (grid.segmentCount > 0 && isSegmentCompleted(lat1, lng1, lat2, lng2, grid)) {
                coveredSegments.push(seg);
              } else {
                uncoveredSegments.push(seg);
              }
            }
          }
        }
      }

      const updatedRow: CachedCityAnalyticsRow = {
        ...city,
        geometry,
        coveredSegments,
        uncoveredSegments,
      };

      setCities((prev) =>
        prev.map((c) => (`${c.divisionId}:${c.sport}` === key ? updatedRow : c))
      );
      await saveCachedCities([updatedRow]).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load city streets.';
      Alert.alert(city.divisionName, msg);
    } finally {
      setLoadingCityName(null);
    }
  };

  const summary = useMemo(() => {
    let total = 0;
    let covered = 0;
    let completed = 0;
    for (const c of cities) {
      total += c.totalMeters;
      covered += c.coveredMeters;
      if (getPct(c) >= 90) completed++;
    }
    return {
      count: cities.length,
      completed,
      pct: total > 0 ? (covered / total) * 100 : 0,
      coveredKm: covered / 1000,
      totalKm: total / 1000,
    };
  }, [cities]);

  const cityPolygons = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: 'FeatureCollection',
      features: cities
        .filter((c) => c.geometry)
        .map((c) => ({
          type: 'Feature',
          properties: { color: colorForPct(getPct(c)) },
          geometry: c.geometry,
        })),
    };
  }, [cities]);

  const coveredStreets = useMemo<GeoJSON.FeatureCollection>(() => {
    const segs: [[number, number], [number, number]][] = [];
    for (const c of cities) {
      if (c.coveredSegments) segs.push(...c.coveredSegments);
    }
    return {
      type: 'FeatureCollection',
      features: segs.map(([a, b]) => ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: [[a[1], a[0]], [b[1], b[0]]] },
      })),
    };
  }, [cities]);

  const uncoveredStreets = useMemo<GeoJSON.FeatureCollection>(() => {
    const selected = cities.find((c) => `${c.divisionId}:${c.sport}` === selectedId);
    const segs = selected?.uncoveredSegments || [];
    return {
      type: 'FeatureCollection',
      features: segs.map(([a, b]) => ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: [[a[1], a[0]], [b[1], b[0]]] },
      })),
    };
  }, [cities, selectedId]);

  return (
    <View style={styles.root}>
      <RotasMap
        isAnalyticsMode={true}
        cityPolygons={cityPolygons}
        coveredStreets={coveredStreets}
        uncoveredStreets={uncoveredStreets}
        focusTarget={focusTarget}
      />

      {loadingCityName && (
        <View style={styles.loadingPill}>
          <ActivityIndicator size="small" color="#4a6b46" />
          <Text style={styles.loadingText}>Loading {loadingCityName}...</Text>
        </View>
      )}

      <View style={[styles.sheet, sheetState === 'peek' ? { height: 132 } : { height: '48%' }]}>
        <Pressable
          onPress={() => setSheetState((s) => (s === 'half' ? 'peek' : 'half'))}
          style={styles.handleWrap}
        >
          <View style={styles.handle} />
        </Pressable>

        <View style={styles.kpiRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>{t('coverage.title')}</Text>
            <Text style={styles.kpiSub}>
              {summary.completed}/{summary.count} · {summary.pct.toFixed(1)}% ({summary.coveredKm.toFixed(0)}/{summary.totalKm.toFixed(0)} km)
            </Text>
          </View>
          <Pressable onPress={() => void hydrate(true)} style={styles.refreshBtn} disabled={isRefreshing}>
            {isRefreshing ? (
              <ActivityIndicator size="small" color="#4a6b46" />
            ) : (
              <Ionicons name="refresh" size={16} color="#4a6b46" />
            )}
          </Pressable>
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 16 }}>
          {cities.map((c) => {
            const key = `${c.divisionId}:${c.sport}`;
            const pct = getPct(c);
            const active = key === selectedId;
            return (
              <Pressable
                key={key}
                onPress={() => void handleSelectCity(c)}
                style={[styles.card, active && styles.cardActive]}
              >
                <View style={styles.cardTop}>
                  <Text style={styles.cityName}>{c.divisionName}</Text>
                  <Text style={[styles.pctPill, { backgroundColor: colorForPct(pct) }]}>
                    {pct.toFixed(1)}%
                  </Text>
                </View>
                <Text style={styles.cardSub}>
                  {(c.coveredMeters / 1000).toFixed(1)} / {(c.totalMeters / 1000).toFixed(1)} km
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  loadingPill: {
    position: 'absolute',
    top: 62,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.96)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 4,
  },
  loadingText: { fontSize: 12, fontWeight: '700', color: '#111827' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    elevation: 8,
  },
  handleWrap: { alignItems: 'center', paddingVertical: 10 },
  handle: { width: 40, height: 5, borderRadius: 3, backgroundColor: '#d1d5db' },
  kpiRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    gap: 8,
  },
  title: { fontSize: 16, fontWeight: '800', color: '#111827' },
  kpiSub: { fontSize: 12, fontWeight: '700', color: '#4a6b46', marginTop: 2 },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#f0fdf4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#f9fafb',
    borderWidth: 1,
    borderColor: '#f3f4f6',
  },
  cardActive: { borderColor: '#4a6b46', backgroundColor: '#f0fdf4' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cityName: { fontSize: 14, fontWeight: '700', color: '#111827' },
  pctPill: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  cardSub: { fontSize: 12, color: '#6b7280', marginTop: 4 },
});
