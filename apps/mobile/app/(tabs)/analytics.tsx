import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  computeDivisionCoverage,
  computeGeometryBbox,
} from '@rotas/core';
import { RotasMap, type CityBadgeMarker, type FocusTarget } from '../../src/map/RotasMap';
import {
  loadCachedCities,
  saveCachedCities,
  type CachedCityAnalyticsRow,
} from '../../src/storage/db';
import { fetchCloudCoverage, saveCloudCoverage } from '../../src/api/client';
import { API_BASE } from '../../src/api/config';
import { useMobileStore } from '../../src/store/useMobileStore';

type SportFilter = 'all' | 'walk' | 'bike';
type SortMode = 'pct' | 'distance' | 'name';

function getPct(c: CachedCityAnalyticsRow): number {
  return c.totalMeters > 0 ? (c.coveredMeters / c.totalMeters) * 100 : 0;
}

function colorForPct(pct: number): string {
  if (pct >= 90) return '#15803d';
  if (pct >= 50) return '#22c58e';
  if (pct >= 25) return '#84cc16';
  if (pct >= 5) return '#f59e0b';
  return '#64748b';
}

/**
 * Fetches a city's GeoJSON Polygon/MultiPolygon boundary using Nominatim
 * (fast, lightweight, cached permanently in SQLite once fetched).
 */
async function fetchCityBoundaryGeometry(
  cityName: string,
  bbox?: [number, number, number, number],
): Promise<any | null> {
  try {
    const viewboxParam =
      Array.isArray(bbox) && bbox.length === 4
        ? `&viewbox=${bbox[0].toFixed(4)},${bbox[3].toFixed(4)},${bbox[2].toFixed(4)},${bbox[1].toFixed(4)}&bounded=1`
        : '';
    const url = `https://nominatim.openstreetmap.org/search?format=geojson&polygon_geojson=1&polygon_threshold=0.0002&limit=3&q=${encodeURIComponent(cityName)}${viewboxParam}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'RotasMobile/2.28 (https://www.rotas.cc)' },
    });
    if (!res.ok) return null;
    const fc = (await res.json()) as { features?: any[] };
    const poly = (fc.features || []).find(
      (f) => f?.geometry?.type === 'Polygon' || f?.geometry?.type === 'MultiPolygon',
    );
    return poly?.geometry ?? null;
  } catch {
    return null;
  }
}

/**
 * Fetches the street network for a bbox from our Overture Maps PMTiles Worker endpoint (POST /api/roads).
 */
async function fetchCityRoadsOverture(
  bbox: [number, number, number, number], // [w, s, e, n]
  sport: string,
): Promise<{ elements: any[] }> {
  const [w, s, e, n] = bbox;
  const res = await fetch(`${API_BASE}/api/roads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bbox: [s, w, n, e],
      mode: sport === 'bike' ? 'bike' : 'walk',
      safety: 'any',
    }),
  });
  if (!res.ok) return { elements: [] };
  const json = (await res.json()) as { elements?: any[] };
  return { elements: json.elements || [] };
}

export default function AnalyticsScreen() {
  const { t } = useTranslation();
  const user = useMobileStore((s) => s.user);
  const activities = useMobileStore((s) => s.activities);
  const showToast = useMobileStore((s) => s.showToast);

  const [cities, setCities] = useState<CachedCityAnalyticsRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sheetState, setSheetState] = useState<'peek' | 'half'>('half');
  const [sportFilter, setSportFilter] = useState<SportFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('pct');
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [loadingCityName, setLoadingCityName] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const hasAutoFocusedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const discoverCitiesFromActivities = useCallback(async (): Promise<CachedCityAnalyticsRow[]> => {
    if (activities.length === 0) return [];
    // Compute overall bbox of recent activities
    let minLat = 90,
      maxLat = -90,
      minLng = 180,
      maxLng = -180;
    for (const act of activities.slice(0, 60)) {
      for (const [lng, lat] of act.coordinates) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }
    }
    if (minLat > maxLat) return [];

    const divRes = await fetch(`${API_BASE}/api/neighborhoods`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bbox: [minLat - 0.01, minLng - 0.01, maxLat + 0.01, maxLng + 0.01],
      }),
    });
    if (!divRes.ok) return [];
    const divJson = (await divRes.json()) as { features?: any[] };
    const features = (divJson.features || []).filter(
      (f) => f?.geometry && (f.properties?.subtype === 'city' || f.properties?.admin_level === '8'),
    );

    const grid = buildActivitySegmentGrid(activities.map((a) => a.coordinates));
    const discovered: CachedCityAnalyticsRow[] = [];
    for (const feat of features.slice(0, 6)) {
      const bbox = computeGeometryBbox(feat.geometry);
      if (!bbox) continue;
      const [s, w, n, e] = bbox;
      const roadsData = await fetchCityRoadsOverture([w, s, e, n], 'walk');
      const divId = String(feat.id || feat.properties?.id || feat.properties?.name);
      const divName = String(feat.properties?.name || 'City');
      const result = computeDivisionCoverage(feat.geometry, roadsData, grid);
      if (result.totalMeters > 0) {
        discovered.push({
          divisionId: divId,
          divisionName: divName,
          subtype: 'city',
          sport: 'all',
          totalMeters: result.totalMeters,
          coveredMeters: result.coveredMeters,
          geometry: feat.geometry,
          bbox: [w, s, e, n],
          coveredSegments: result.coveredSegments,
          uncoveredSegments: result.uncoveredSegments,
        });
      }
    }

    if (discovered.length > 0) {
      await saveCachedCities(discovered).catch(() => {});
      if (user) {
        await saveCloudCoverage(
          discovered.map((d) => ({
            divisionId: d.divisionId,
            divisionName: d.divisionName,
            subtype: d.subtype,
            sport: d.sport,
            totalMeters: d.totalMeters,
            coveredMeters: d.coveredMeters,
            bbox: d.bbox,
          })),
        ).catch(() => {});
      }
    }
    return discovered;
  }, [activities, user]);

  const hydrate = useCallback(
    async (manual = false) => {
      setIsRefreshing(true);
      try {
        const local = await loadCachedCities().catch(() => []);
        if (!mountedRef.current) return;
        if (local.length > 0) {
          setCities(local);
        }
        let latestRows = local;
        if (user) {
          const cloud = await fetchCloudCoverage().catch(() => []);
          if (!mountedRef.current) return;
          if (cloud.length > 0) {
            const byKey = new Map(local.map((l) => [`${l.divisionId}:${l.sport}`, l]));
            latestRows = cloud
              .filter((r) => r.subtype === 'city')
              .map((r) => ({
                ...r,
                ...(byKey.get(`${r.divisionId}:${r.sport}`) || {}),
              }));
            setCities(latestRows);
          }
        }
        if ((manual || latestRows.length === 0) && activities.length > 0) {
          const discovered = await discoverCitiesFromActivities();
          if (!mountedRef.current) return;
          if (discovered.length > 0) {
            latestRows = discovered;
            setCities(discovered);
          }
        }
        if (latestRows[0]?.bbox && !hasAutoFocusedRef.current) {
          hasAutoFocusedRef.current = true;
          const [w, s, e, n] = latestRows[0].bbox;
          setFocusTarget({ lat: (s + n) / 2, lng: (w + e) / 2, zoom: 11.8, nonce: Date.now() });
        }

        // Hydrate missing city boundary polygons in background so colored city overlays always show
        const missingGeom = latestRows.filter((r) => !r.geometry && r.bbox);
        if (missingGeom.length > 0) {
          void (async () => {
            const hydrated: CachedCityAnalyticsRow[] = [];
            for (const row of missingGeom) {
              if (!mountedRef.current) return;
              const geom = await fetchCityBoundaryGeometry(row.divisionName, row.bbox);
              if (geom) {
                const updated: CachedCityAnalyticsRow = { ...row, geometry: geom };
                hydrated.push(updated);
                if (mountedRef.current) {
                  setCities((prev) =>
                    prev.map((c) =>
                      c.divisionId === row.divisionId && c.sport === row.sport
                        ? { ...c, geometry: geom }
                        : c,
                    ),
                  );
                }
              }
            }
            if (hydrated.length > 0) {
              await saveCachedCities(hydrated).catch(() => {});
            }
          })();
        }

        if (manual) {
          showToast(t('mobile.analyticsUpdated'), 'success');
        }
      } catch {
        if (manual && mountedRef.current) showToast(t('mobile.analyticsRefreshError'), 'error');
      } finally {
        if (mountedRef.current) setIsRefreshing(false);
      }
    },
    [user, activities.length, discoverCitiesFromActivities, showToast, t],
  );

  useEffect(() => {
    void hydrate(false);
  }, [hydrate]);

  const handleSelectCity = async (city: CachedCityAnalyticsRow) => {
    await Haptics.selectionAsync();
    const key = `${city.divisionId}:${city.sport}`;
    setSelectedId(key);
    setSheetState('peek');

    if (Array.isArray(city.bbox) && city.bbox.length === 4) {
      const [w, s, e, n] = city.bbox;
      setFocusTarget({
        lat: (s + n) / 2,
        lng: (w + e) / 2,
        zoom: 12.2,
        nonce: Date.now(),
      });
    }

    if (
      city.geometry &&
      ((city.coveredSegments && city.coveredSegments.length > 0) ||
        (city.uncoveredSegments && city.uncoveredSegments.length > 0))
    ) {
      return;
    }

    if (!Array.isArray(city.bbox) || city.bbox.length !== 4) return;
    setLoadingCityName(city.divisionName);
    try {
      let geometry = city.geometry;
      if (!geometry) {
        geometry = await fetchCityBoundaryGeometry(city.divisionName, city.bbox);
      }

      const roadsData = await fetchCityRoadsOverture(city.bbox, city.sport);
      let coveredSegments: [[number, number], [number, number]][] = city.coveredSegments || [];
      let uncoveredSegments: [[number, number], [number, number]][] = city.uncoveredSegments || [];

      if (roadsData.elements.length > 0 && geometry) {
        const grid = buildActivitySegmentGrid(activities.map((a) => a.coordinates));
        const cov = computeDivisionCoverage(geometry, roadsData, grid);
        coveredSegments = cov.coveredSegments;
        uncoveredSegments = cov.uncoveredSegments;
      }

      const updatedRow: CachedCityAnalyticsRow = {
        ...city,
        geometry,
        coveredSegments,
        uncoveredSegments,
      };

      setCities((prev) => prev.map((c) => (`${c.divisionId}:${c.sport}` === key ? updatedRow : c)));
      await saveCachedCities([updatedRow]).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load city streets.';
      Alert.alert(city.divisionName, msg);
    } finally {
      setLoadingCityName(null);
    }
  };

  const filteredCities = useMemo(() => {
    const base =
      sportFilter === 'all'
        ? cities
        : cities.filter((c) => c.sport === sportFilter || c.sport === 'all');
    return [...base].sort((a, b) => {
      if (sortMode === 'name') return a.divisionName.localeCompare(b.divisionName);
      if (sortMode === 'distance') return b.coveredMeters - a.coveredMeters;
      return getPct(b) - getPct(a);
    });
  }, [cities, sportFilter, sortMode]);

  const summary = useMemo(() => {
    let total = 0;
    let covered = 0;
    let completed = 0;
    for (const c of filteredCities) {
      total += c.totalMeters;
      covered += c.coveredMeters;
      if (getPct(c) >= 90) completed++;
    }
    return {
      count: filteredCities.length,
      completed,
      pct: total > 0 ? (covered / total) * 100 : 0,
      coveredKm: covered / 1000,
      totalKm: total / 1000,
    };
  }, [filteredCities]);

  const cityPolygons = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: 'FeatureCollection',
      features: filteredCities
        .filter((c) => c.geometry)
        .map((c) => ({
          type: 'Feature',
          properties: { color: colorForPct(getPct(c)) },
          geometry: c.geometry,
        })),
    };
  }, [filteredCities]);

  const cityBadges = useMemo<CityBadgeMarker[]>(() => {
    return filteredCities
      .filter((c) => Array.isArray(c.bbox) && c.bbox.length === 4)
      .map((c) => {
        const [w, s, e, n] = c.bbox!;
        const pct = getPct(c);
        return {
          id: `${c.divisionId}:${c.sport}`,
          label: `${c.divisionName} · ${pct.toFixed(1)}%`,
          coord: [(w + e) / 2, (s + n) / 2],
          color: colorForPct(pct),
        };
      });
  }, [filteredCities]);

  const coveredStreets = useMemo<GeoJSON.FeatureCollection>(() => {
    const segs: [[number, number], [number, number]][] = [];
    for (const c of filteredCities) {
      if (c.coveredSegments) segs.push(...c.coveredSegments);
    }
    return {
      type: 'FeatureCollection',
      features: segs.map(([a, b]) => ({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [
            [a[1], a[0]],
            [b[1], b[0]],
          ],
        },
      })),
    };
  }, [filteredCities]);

  const uncoveredStreets = useMemo<GeoJSON.FeatureCollection>(() => {
    const selected = filteredCities.find((c) => `${c.divisionId}:${c.sport}` === selectedId);
    const segs = selected?.uncoveredSegments || [];
    return {
      type: 'FeatureCollection',
      features: segs.map(([a, b]) => ({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [
            [a[1], a[0]],
            [b[1], b[0]],
          ],
        },
      })),
    };
  }, [filteredCities, selectedId]);

  const cycleSort = () => {
    setSortMode((m) => (m === 'pct' ? 'distance' : m === 'distance' ? 'name' : 'pct'));
  };

  return (
    <View style={styles.root}>
      <RotasMap
        isAnalyticsMode={true}
        cityPolygons={cityPolygons}
        cityBadges={cityBadges}
        onCityBadgePress={(key) => {
          const found = filteredCities.find((c) => `${c.divisionId}:${c.sport}` === key);
          if (found) void handleSelectCity(found);
        }}
        coveredStreets={coveredStreets}
        uncoveredStreets={uncoveredStreets}
        focusTarget={focusTarget}
      />

      {loadingCityName && (
        <View style={styles.loadingPill}>
          <ActivityIndicator size="small" color="#4a6b46" />
          <Text style={styles.loadingText}>
            {t('mobile.loadingCity', { city: loadingCityName })}
          </Text>
        </View>
      )}

      <View style={[styles.sheet, sheetState === 'half' && styles.sheetExpanded]}>
        <View style={styles.kpiRow}>
          <Pressable
            onPress={() => setSheetState((s) => (s === 'half' ? 'peek' : 'half'))}
            style={{ flex: 1 }}
          >
            <Text style={styles.title}>{t('coverage.title')}</Text>
            <Text style={styles.kpiSub}>
              {summary.completed}/{summary.count} · {summary.pct.toFixed(1)}% (
              {summary.coveredKm.toFixed(0)}/{summary.totalKm.toFixed(0)} km)
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void hydrate(true)}
            style={styles.refreshBtn}
            disabled={isRefreshing}
          >
            {isRefreshing ? (
              <ActivityIndicator size="small" color="#4a6b46" />
            ) : (
              <Ionicons name="refresh" size={16} color="#4a6b46" />
            )}
          </Pressable>
          <Pressable
            onPress={() => setSheetState((s) => (s === 'half' ? 'peek' : 'half'))}
            style={styles.toggleBtn}
          >
            <Ionicons
              name={sheetState === 'half' ? 'chevron-down' : 'chevron-up'}
              size={18}
              color="#1c1917"
            />
          </Pressable>
        </View>

        {sheetState === 'half' && (
          <>
            <View style={styles.filterRow}>
              {(['all', 'walk', 'bike'] as SportFilter[]).map((sf) => (
                <Pressable
                  key={sf}
                  onPress={() => setSportFilter(sf)}
                  style={[styles.filterChip, sportFilter === sf && styles.filterChipActive]}
                >
                  <Text style={[styles.filterText, sportFilter === sf && styles.filterTextActive]}>
                    {sf === 'all'
                      ? t('mobile.filterAll')
                      : sf === 'walk'
                        ? t('mobile.filterWalk')
                        : t('mobile.filterBike')}
                  </Text>
                </Pressable>
              ))}
              <Pressable onPress={cycleSort} style={[styles.filterChip, { marginLeft: 'auto' }]}>
                <Ionicons name="swap-vertical" size={12} color="#57534e" />
                <Text style={styles.filterText}>
                  {sortMode === 'pct' ? '%' : sortMode === 'distance' ? 'km' : 'A–Z'}
                </Text>
              </Pressable>
            </View>

            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 12 }}>
              {filteredCities.map((c) => {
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
          </>
        )}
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
    left: 14,
    right: 14,
    bottom: 98,
    backgroundColor: '#f6f4ee',
    borderRadius: 26,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  sheetExpanded: {
    height: '46%',
  },
  kpiRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  title: { fontSize: 16, fontWeight: '800', color: '#1c1917' },
  kpiSub: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4a6b46',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#e5efe4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterRow: { flexDirection: 'row', gap: 6, marginTop: 10, marginBottom: 10 },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
  },
  filterChipActive: { backgroundColor: '#e5efe4', borderWidth: 1, borderColor: '#4a6b46' },
  filterText: { fontSize: 11, fontWeight: '700', color: '#57534e' },
  filterTextActive: { color: '#2f4c2c' },
  card: {
    padding: 12,
    borderRadius: 16,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#eae6dc',
  },
  cardActive: { borderColor: '#4a6b46', backgroundColor: '#f0fdf4' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cityName: { fontSize: 14, fontWeight: '700', color: '#1c1917' },
  pctPill: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
    fontVariant: ['tabular-nums'],
  },
  cardSub: { fontSize: 12, color: '#57534e', marginTop: 4, fontVariant: ['tabular-nums'] },
});
