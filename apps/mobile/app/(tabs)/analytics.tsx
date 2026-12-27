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
  type LocalActivity,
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

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function computeActivitiesBbox(
  activities: LocalActivity[],
): [number, number, number, number] | null {
  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  for (const act of activities.slice(0, 120)) {
    for (const [lng, lat] of act.coordinates) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
  }
  if (minLat > maxLat) return null;
  return [minLat - 0.02, minLng - 0.02, maxLat + 0.02, maxLng + 0.02];
}

/**
 * Fetches Overture city polygons inside a [minLat, minLng, maxLat, maxLng] bbox in a single fast call.
 */
async function fetchOvertureCityPolygons(
  bbox: [number, number, number, number],
): Promise<
  Array<{ id: string; name: string; geometry: any; bbox: [number, number, number, number] }>
> {
  try {
    const res = await fetch(`${API_BASE}/api/neighborhoods`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bbox }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: any[] };
    const out: Array<{
      id: string;
      name: string;
      geometry: any;
      bbox: [number, number, number, number];
    }> = [];
    for (const feat of data.features || []) {
      const geom = feat?.geometry;
      if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) continue;
      const subtype = feat.properties?.subtype;
      if (subtype && subtype !== 'locality' && subtype !== 'localadmin' && subtype !== 'city') {
        continue;
      }
      const name = feat.properties?.name;
      if (!name) continue;
      const gb = computeGeometryBbox(geom);
      if (!gb) continue;
      const [s, w, n, e] = gb;
      out.push({
        id: String(feat.properties?.id || name),
        name,
        geometry: geom,
        bbox: [w, s, e, n],
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Fallback boundary lookup via Nominatim when a city falls outside the recent activities bbox.
 */
async function fetchCityBoundaryFallback(
  cityName: string,
): Promise<{ geometry: any; bbox: [number, number, number, number] } | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=geojson&polygon_geojson=1&polygon_threshold=0.0003&limit=3&q=${encodeURIComponent(cityName)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'RotasMobile/2.29 (https://www.rotas.cc)' },
    });
    if (!res.ok) return null;
    const fc = (await res.json()) as { features?: any[] };
    const poly = (fc.features || []).find(
      (f) => f?.geometry?.type === 'Polygon' || f?.geometry?.type === 'MultiPolygon',
    );
    if (!poly?.geometry) return null;
    const gb = computeGeometryBbox(poly.geometry);
    if (!gb) return null;
    const [s, w, n, e] = gb;
    return { geometry: poly.geometry, bbox: [w, s, e, n] };
  } catch {
    return null;
  }
}

/**
 * Fetches the street network for a [w, s, e, n] bbox from our Overture Maps PMTiles Worker endpoint.
 */
async function fetchCityRoadsOverture(
  bbox: [number, number, number, number],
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

function dedupeCities(rows: CachedCityAnalyticsRow[]): CachedCityAnalyticsRow[] {
  const map = new Map<string, CachedCityAnalyticsRow>();
  for (const row of rows) {
    const k = normalizeName(row.divisionName || row.divisionId);
    const existing = map.get(k);
    if (!existing) {
      map.set(k, row);
    } else {
      // Prefer the entry with geometry/segments or higher covered meters
      const existingScore =
        (existing.geometry ? 100000 : 0) +
        ((existing.coveredSegments?.length || 0) > 0 ? 50000 : 0) +
        existing.coveredMeters;
      const nextScore =
        (row.geometry ? 100000 : 0) +
        ((row.coveredSegments?.length || 0) > 0 ? 50000 : 0) +
        row.coveredMeters;
      if (nextScore > existingScore) {
        map.set(k, {
          ...row,
          geometry: row.geometry ?? existing.geometry,
          bbox: row.bbox ?? existing.bbox,
          coveredSegments:
            (row.coveredSegments?.length || 0) > 0 ? row.coveredSegments : existing.coveredSegments,
          uncoveredSegments:
            (row.uncoveredSegments?.length || 0) > 0
              ? row.uncoveredSegments
              : existing.uncoveredSegments,
        });
      }
    }
  }
  return Array.from(map.values());
}

export default function AnalyticsScreen() {
  const { t } = useTranslation();
  const user = useMobileStore((s) => s.user);
  const activities = useMobileStore((s) => s.activities);
  const showToast = useMobileStore((s) => s.showToast);

  const [cities, setCities] = useState<CachedCityAnalyticsRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sheetState, setSheetState] = useState<'peek' | 'half'>('half');
  const [sortMode, setSortMode] = useState<SortMode>('pct');
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [loadingCityName, setLoadingCityName] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const hasAutoFocusedRef = useRef(false);
  const mountedRef = useRef(true);
  const activitiesRef = useRef(activities);
  activitiesRef.current = activities;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const discoverCitiesFromActivities = useCallback(async (): Promise<CachedCityAnalyticsRow[]> => {
    const acts = activitiesRef.current;
    const actBbox = computeActivitiesBbox(acts);
    if (!actBbox) return [];

    const features = await fetchOvertureCityPolygons(actBbox);
    if (features.length === 0) return [];

    const grid = buildActivitySegmentGrid(acts.map((a) => a.coordinates));
    const discovered: CachedCityAnalyticsRow[] = [];

    for (const feat of features.slice(0, 8)) {
      const roadsData = await fetchCityRoadsOverture(feat.bbox, 'walk').catch(() => ({
        elements: [],
      }));
      if (roadsData.elements.length === 0) continue;
      const result = computeDivisionCoverage(feat.geometry, roadsData, grid);
      if (result.totalMeters > 0 && result.coveredMeters > 50) {
        discovered.push({
          divisionId: feat.id,
          divisionName: feat.name,
          subtype: 'city',
          sport: 'all',
          totalMeters: result.totalMeters,
          coveredMeters: result.coveredMeters,
          geometry: feat.geometry,
          bbox: feat.bbox,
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
  }, [user]);

  const hydrate = useCallback(
    async (manual = false) => {
      setIsRefreshing(true);
      try {
        const local = await loadCachedCities().catch(() => []);
        if (!mountedRef.current) return;
        let latestRows = dedupeCities(local);
        if (latestRows.length > 0) {
          setCities(latestRows);
        }

        if (user) {
          const cloud = await fetchCloudCoverage().catch(() => []);
          if (!mountedRef.current) return;
          if (cloud.length > 0) {
            const byName = new Map(local.map((l) => [normalizeName(l.divisionName), l]));
            const merged = cloud
              .filter((r) => r.subtype === 'city')
              .map((r) => {
                const cached = byName.get(normalizeName(r.divisionName));
                return {
                  ...r,
                  geometry: cached?.geometry ?? r.geometry,
                  bbox: cached?.bbox ?? r.bbox,
                  coveredSegments: cached?.coveredSegments ?? r.coveredSegments,
                  uncoveredSegments: cached?.uncoveredSegments ?? r.uncoveredSegments,
                };
              });
            latestRows = dedupeCities(merged);
            setCities(latestRows);
          }
        }

        if ((manual || latestRows.length === 0) && activitiesRef.current.length > 0) {
          const discovered = await discoverCitiesFromActivities();
          if (!mountedRef.current) return;
          if (discovered.length > 0) {
            latestRows = dedupeCities(discovered);
            setCities(latestRows);
          }
        }

        // Hydrate missing city polygons & bboxes in ONE fast Overture Maps call
        const missingGeom = latestRows.filter((r) => !r.geometry || !r.bbox);
        if (missingGeom.length > 0) {
          void (async () => {
            const actBbox = computeActivitiesBbox(activitiesRef.current);
            const overturePolys = actBbox ? await fetchOvertureCityPolygons(actBbox) : [];
            const byNormName = new Map(overturePolys.map((p) => [normalizeName(p.name), p]));

            const hydrated: CachedCityAnalyticsRow[] = [];
            for (const row of missingGeom) {
              if (!mountedRef.current) return;
              const match = byNormName.get(normalizeName(row.divisionName));
              let geometry = row.geometry ?? match?.geometry ?? null;
              let bbox = row.bbox ?? match?.bbox ?? undefined;
              if (!geometry || !bbox) {
                const fb = await fetchCityBoundaryFallback(row.divisionName);
                if (fb) {
                  geometry = fb.geometry;
                  bbox = fb.bbox;
                }
              }
              if (geometry && bbox) {
                const updated: CachedCityAnalyticsRow = { ...row, geometry, bbox };
                hydrated.push(updated);
                if (mountedRef.current) {
                  setCities((prev) =>
                    prev.map((c) =>
                      normalizeName(c.divisionName) === normalizeName(row.divisionName)
                        ? { ...c, geometry, bbox }
                        : c,
                    ),
                  );
                }
              }
            }
            if (hydrated.length > 0) {
              await saveCachedCities(hydrated).catch(() => {});
              if (!hasAutoFocusedRef.current && hydrated[0].bbox && mountedRef.current) {
                hasAutoFocusedRef.current = true;
                const [w, s, e, n] = hydrated[0].bbox;
                setFocusTarget({
                  lat: (s + n) / 2,
                  lng: (w + e) / 2,
                  zoom: 11.8,
                  nonce: Date.now(),
                });
              }
            }
          })();
        } else if (latestRows[0]?.bbox && !hasAutoFocusedRef.current) {
          hasAutoFocusedRef.current = true;
          const [w, s, e, n] = latestRows[0].bbox;
          setFocusTarget({ lat: (s + n) / 2, lng: (w + e) / 2, zoom: 11.8, nonce: Date.now() });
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
    [user, discoverCitiesFromActivities, showToast, t],
  );

  useEffect(() => {
    void hydrate(false);
  }, [hydrate]);

  const handleSelectCity = async (city: CachedCityAnalyticsRow) => {
    await Haptics.selectionAsync();
    const key = normalizeName(city.divisionName || city.divisionId);
    setSelectedId(key);
    setSheetState('peek');

    let geometry = city.geometry;
    let bbox = city.bbox;

    if (Array.isArray(bbox) && bbox.length === 4) {
      const [w, s, e, n] = bbox;
      setFocusTarget({
        lat: (s + n) / 2,
        lng: (w + e) / 2,
        zoom: 12.6,
        nonce: Date.now(),
      });
    }

    if (
      geometry &&
      bbox &&
      ((city.coveredSegments && city.coveredSegments.length > 0) ||
        (city.uncoveredSegments && city.uncoveredSegments.length > 0))
    ) {
      return;
    }

    setLoadingCityName(city.divisionName);
    try {
      // Ensure geometry & bbox exist even for cloud-synced rows that arrived without bbox
      if (!geometry || !bbox) {
        const actBbox = computeActivitiesBbox(activitiesRef.current);
        if (actBbox) {
          const polys = await fetchOvertureCityPolygons(actBbox);
          const match = polys.find(
            (p) => normalizeName(p.name) === normalizeName(city.divisionName),
          );
          if (match) {
            geometry = match.geometry;
            bbox = match.bbox;
          }
        }
        if (!geometry || !bbox) {
          const fb = await fetchCityBoundaryFallback(city.divisionName);
          if (fb) {
            geometry = fb.geometry;
            bbox = fb.bbox;
          }
        }
      }

      if (!geometry || !bbox) return;

      const [w, s, e, n] = bbox;
      setFocusTarget({
        lat: (s + n) / 2,
        lng: (w + e) / 2,
        zoom: 12.6,
        nonce: Date.now(),
      });

      const roadsData = await fetchCityRoadsOverture(bbox, city.sport);
      let coveredSegments: [[number, number], [number, number]][] = city.coveredSegments || [];
      let uncoveredSegments: [[number, number], [number, number]][] = city.uncoveredSegments || [];

      if (roadsData.elements.length > 0) {
        const grid = buildActivitySegmentGrid(activitiesRef.current.map((a) => a.coordinates));
        const cov = computeDivisionCoverage(geometry, roadsData, grid);
        coveredSegments = cov.coveredSegments;
        uncoveredSegments = cov.uncoveredSegments;
      }

      const updatedRow: CachedCityAnalyticsRow = {
        ...city,
        geometry,
        bbox,
        coveredSegments,
        uncoveredSegments,
      };

      setCities((prev) =>
        prev.map((c) => (normalizeName(c.divisionName || c.divisionId) === key ? updatedRow : c)),
      );
      await saveCachedCities([updatedRow]).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load city streets.';
      Alert.alert(city.divisionName, msg);
    } finally {
      setLoadingCityName(null);
    }
  };

  const sortedCities = useMemo(() => {
    return [...cities].sort((a, b) => {
      if (sortMode === 'name') return a.divisionName.localeCompare(b.divisionName);
      if (sortMode === 'distance') return b.coveredMeters - a.coveredMeters;
      return getPct(b) - getPct(a);
    });
  }, [cities, sortMode]);

  const summary = useMemo(() => {
    let total = 0;
    let covered = 0;
    let completed = 0;
    for (const c of sortedCities) {
      total += c.totalMeters;
      covered += c.coveredMeters;
      if (getPct(c) >= 90) completed++;
    }
    return {
      count: sortedCities.length,
      completed,
      pct: total > 0 ? (covered / total) * 100 : 0,
      coveredKm: covered / 1000,
      totalKm: total / 1000,
    };
  }, [sortedCities]);

  const cityPolygons = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: 'FeatureCollection',
      features: sortedCities
        .filter((c) => c.geometry)
        .map((c) => ({
          type: 'Feature',
          properties: { color: colorForPct(getPct(c)) },
          geometry: c.geometry,
        })),
    };
  }, [sortedCities]);

  const cityBadges = useMemo<CityBadgeMarker[]>(() => {
    return sortedCities
      .filter((c) => Array.isArray(c.bbox) && c.bbox.length === 4)
      .map((c) => {
        const [w, s, e, n] = c.bbox!;
        const pct = getPct(c);
        return {
          id: normalizeName(c.divisionName || c.divisionId),
          label: `${c.divisionName} · ${pct.toFixed(1)}%`,
          coord: [(w + e) / 2, (s + n) / 2],
          color: colorForPct(pct),
        };
      });
  }, [sortedCities]);

  const coveredStreets = useMemo<GeoJSON.FeatureCollection>(() => {
    const selected = sortedCities.find(
      (c) => normalizeName(c.divisionName || c.divisionId) === selectedId,
    );
    const segs = selected?.coveredSegments || [];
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
  }, [sortedCities, selectedId]);

  const uncoveredStreets = useMemo<GeoJSON.FeatureCollection>(() => {
    const selected = sortedCities.find(
      (c) => normalizeName(c.divisionName || c.divisionId) === selectedId,
    );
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
  }, [sortedCities, selectedId]);

  const cycleSort = () => {
    void Haptics.selectionAsync();
    setSortMode((m) => (m === 'pct' ? 'distance' : m === 'distance' ? 'name' : 'pct'));
  };

  return (
    <View style={styles.root}>
      <RotasMap
        isAnalyticsMode={true}
        cityPolygons={cityPolygons}
        cityBadges={cityBadges}
        onCityBadgePress={(key) => {
          const found = sortedCities.find(
            (c) => normalizeName(c.divisionName || c.divisionId) === key,
          );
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
          <Pressable onPress={cycleSort} style={styles.sortPill}>
            <Ionicons name="swap-vertical" size={12} color="#57534e" />
            <Text style={styles.sortText}>
              {sortMode === 'pct' ? '%' : sortMode === 'distance' ? 'km' : 'A–Z'}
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
          <ScrollView
            style={{ flex: 1, marginTop: 10 }}
            contentContainerStyle={{ gap: 8, paddingBottom: 12 }}
          >
            {sortedCities.map((c) => {
              const key = normalizeName(c.divisionName || c.divisionId);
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
    backgroundColor: 'rgba(246,244,238,0.96)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 4,
  },
  loadingText: { fontSize: 12, fontWeight: '700', color: '#1c1917' },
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
  sortPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 18,
    backgroundColor: '#eae6dc',
  },
  sortText: { fontSize: 12, fontWeight: '700', color: '#57534e' },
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
