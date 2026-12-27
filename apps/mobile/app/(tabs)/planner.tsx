import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { encodeRoute } from '@rotas/core';
import { RotasMap, type FocusTarget, type RotasMapRef } from '../../src/map/RotasMap';
import { useMobileStore } from '../../src/store/useMobileStore';
import { getCurrentFix } from '../../src/location/backgroundGps';
import {
  PlanCancelledError,
  generateAreaRoute,
  generateGapFillRoute,
  generateNavigationRoute,
  type LatLngPoint,
  type PlannedRouteResult,
} from '../../src/routing/mobilePlanner';
import { shareRecordedGpx } from '../../src/utils/stravaGpx';
import { AsyncButton } from '../../src/components/AsyncButton';
import { PlanningOverlay } from '../../src/components/PlanningOverlay';
import { RoutePreviewPlayer } from '../../src/components/RoutePreviewPlayer';
import { LayersSheet } from '../../src/components/LayersSheet';
import {
  RouteErrorModal,
  classifyPlanError,
  type RouteErrorState,
} from '../../src/components/RouteErrorModal';

interface GeocoderResult {
  place_id: string;
  display_name: string;
  lat: string;
  lon: string;
}

type PlannerMode = 'gapFill' | 'draw' | 'navigate';

const GAP_DISTANCES = [2, 5, 8, 12];

function zoomForGapKm(km: number): number {
  if (km <= 2) return 14.3;
  if (km <= 5) return 13.1;
  if (km <= 8) return 12.4;
  return 11.8;
}

export default function PlannerScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const fogMode = useMobileStore((s) => s.fogMode);
  const setFogMode = useMobileStore((s) => s.setFogMode);
  const sportMode = useMobileStore((s) => s.sportMode);
  const setSportMode = useMobileStore((s) => s.setSportMode);
  const activities = useMobileStore((s) => s.activities);
  const livePosition = useMobileStore((s) => s.livePosition);
  const lastKnownCenter = useMobileStore((s) => s.lastKnownCenter);
  const setLivePosition = useMobileStore((s) => s.setLivePosition);
  const activeLiveRoute = useMobileStore((s) => s.activeLiveRoute);
  const setActiveLiveRoute = useMobileStore((s) => s.setActiveLiveRoute);
  const avoidCompleted = useMobileStore((s) => s.avoidCompleted);
  const setAvoidCompleted = useMobileStore((s) => s.setAvoidCompleted);
  const closeLoop = useMobileStore((s) => s.closeLoop);
  const setCloseLoop = useMobileStore((s) => s.setCloseLoop);
  const bufferMeters = useMobileStore((s) => s.bufferMeters);
  const setBufferMeters = useMobileStore((s) => s.setBufferMeters);
  const noveltyPenalty = useMobileStore((s) => s.noveltyPenalty);
  const setNoveltyPenalty = useMobileStore((s) => s.setNoveltyPenalty);
  const showToast = useMobileStore((s) => s.showToast);

  const initialCenterCoord: [number, number] = lastKnownCenter ?? [2.1686, 41.3874];
  const initialLatLng: LatLngPoint = { lat: initialCenterCoord[1], lng: initialCenterCoord[0] };

  const [mode, setMode] = useState<PlannerMode>('gapFill');
  const [targetKm, setTargetKm] = useState<number>(5);
  const [gapFillCenter, setGapFillCenter] = useState<LatLngPoint>(initialLatLng);
  const [drawPoints, setDrawPoints] = useState<LatLngPoint[]>([]);
  const [destination, setDestination] = useState<LatLngPoint | null>(null);
  const [destinationLabel, setDestinationLabel] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<GeocoderResult[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [planError, setPlanError] = useState<RouteErrorState | null>(null);
  const [mapCenter, setMapCenter] = useState<LatLngPoint>(initialLatLng);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [plannedRoute, setPlannedRoute] = useState<PlannedRouteResult | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isLayersOpen, setIsLayersOpen] = useState(false);
  const [isTuneOpen, setIsTuneOpen] = useState(false);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const planAbortRef = useRef<AbortController | null>(null);
  const mapRef = useRef<RotasMapRef>(null);
  const lastPreviewCamRef = useRef<number>(0);

  const handlePreviewPositionChange = useCallback((pos: LatLngPoint | null, follow: boolean) => {
    mapRef.current?.setPreviewPosition(pos);
    if (pos && follow) {
      const now = Date.now();
      if (now - lastPreviewCamRef.current >= 750) {
        lastPreviewCamRef.current = now;
        mapRef.current?.flyTo(pos.lat, pos.lng, 16, 700, 'linear');
      }
    }
  }, []);

  // Fetch initial GPS fix quietly on mount; only pan camera if we moved > 250m from persisted last center
  const initialLatRef = useRef(initialLatLng.lat);
  const initialLngRef = useRef(initialLatLng.lng);
  useEffect(() => {
    let cancelled = false;
    void getCurrentFix()
      .then((fix) => {
        if (cancelled || !fix) return;
        setLivePosition(fix);
        setMapCenter({ lat: fix.lat, lng: fix.lng });
        setGapFillCenter({ lat: fix.lat, lng: fix.lng });
        const dLatM = (fix.lat - initialLatRef.current) * 111320;
        const dLngM =
          (fix.lng - initialLngRef.current) * 111320 * Math.cos((fix.lat * Math.PI) / 180);
        if (Math.hypot(dLatM, dLngM) > 250) {
          setFocusTarget({ lat: fix.lat, lng: fix.lng, zoom: zoomForGapKm(5), nonce: Date.now() });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [setLivePosition]);

  const handleLocateMe = async () => {
    if (isLocating) return;
    await Haptics.selectionAsync();
    setIsLocating(true);
    try {
      const fix = await getCurrentFix();
      if (!fix) {
        showToast(t('mobile.gpsDenied'), 'error');
        return;
      }
      setLivePosition(fix);
      setMapCenter({ lat: fix.lat, lng: fix.lng });
      if (mode === 'gapFill' && !plannedRoute) {
        setGapFillCenter({ lat: fix.lat, lng: fix.lng });
      }
      setFocusTarget({
        lat: fix.lat,
        lng: fix.lng,
        zoom: mode === 'gapFill' && !plannedRoute ? zoomForGapKm(targetKm) : 16,
        nonce: Date.now(),
      });
    } finally {
      setIsLocating(false);
    }
  };

  // Debounced Nominatim address/place search biased around current map center
  const mapCenterRef = useRef(mapCenter);
  mapCenterRef.current = mapCenter;
  useEffect(() => {
    const q = searchQuery.trim();
    if (mode !== 'navigate' || q.length < 3) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }
    let cancelled = false;
    setIsSearching(true);
    const timer = setTimeout(() => {
      const c = mapCenterRef.current;
      const d = 0.12;
      const viewbox = `${(c.lng - d).toFixed(4)},${(c.lat + d).toFixed(4)},${(c.lng + d).toFixed(4)},${(c.lat - d).toFixed(4)}`;
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=4&addressdetails=0&viewbox=${viewbox}&q=${encodeURIComponent(q)}`;
      void fetch(url, {
        headers: { 'User-Agent': 'RotasMobile/2.28 (https://www.rotas.cc)' },
      })
        .then((res) => (res.ok ? res.json() : []))
        .then((rows: GeocoderResult[]) => {
          if (!cancelled && Array.isArray(rows)) setSearchResults(rows);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setIsSearching(false);
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, mode]);

  const handleSelectSearchResult = (item: GeocoderResult) => {
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    void Haptics.selectionAsync();
    Keyboard.dismiss();
    const shortName = item.display_name.split(',').slice(0, 2).join(',').trim();
    setDestination({ lat, lng });
    setDestinationLabel(shortName);
    setSearchQuery(shortName);
    setSearchResults([]);
    setFocusTarget({ lat, lng, zoom: 15.2, nonce: Date.now() });
  };

  const handlePlanRoute = async () => {
    if (isPlanning) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const controller = new AbortController();
    planAbortRef.current = controller;
    setIsPlanning(true);
    try {
      const origin: LatLngPoint = livePosition
        ? { lat: livePosition.lat, lng: livePosition.lng }
        : mapCenter;

      let result: PlannedRouteResult;
      if (mode === 'draw') {
        result = await generateAreaRoute({
          polygon: drawPoints,
          sport: sportMode,
          activities,
          signal: controller.signal,
        });
      } else if (mode === 'navigate') {
        if (!destination) {
          Alert.alert(t('navigate.toolbarButton'), t('mobile.tapDestinationFirst'));
          return;
        }
        result = await generateNavigationRoute({
          start: origin,
          destination,
          sport: sportMode,
          signal: controller.signal,
        });
      } else {
        result = await generateGapFillRoute({
          start: gapFillCenter,
          targetKm,
          sport: sportMode,
          activities,
          signal: controller.signal,
        });
      }

      setPlannedRoute(result);
      setActiveLiveRoute({ name: result.name, path: result.path, distanceKm: result.distanceKm });
      mapRef.current?.fitBounds(result.path);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof PlanCancelledError) {
        showToast(t('mobile.planningCancelled'), 'info');
        return;
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setPlanError(classifyPlanError(err));
    } finally {
      planAbortRef.current = null;
      setIsPlanning(false);
    }
  };

  const handleCancelPlan = () => {
    planAbortRef.current?.abort();
  };

  const handleGoLive = () => {
    if (plannedRoute) {
      setActiveLiveRoute({
        name: plannedRoute.name,
        path: plannedRoute.path,
        distanceKm: plannedRoute.distanceKm,
      });
    }
    router.push('/(tabs)/live');
  };

  const handleExportGpx = async () => {
    if (!plannedRoute || plannedRoute.path.length < 2 || isExporting) return;
    setIsExporting(true);
    try {
      const now = Date.now();
      await shareRecordedGpx(
        plannedRoute.path.map((p, idx) => ({ lat: p.lat, lng: p.lng, ts: now + idx * 5000 })),
        { name: plannedRoute.name, sport: sportMode },
      );
      showToast(t('mobile.gpxReady'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('mobile.gpxError'), 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleClearPlan = () => {
    setIsPreviewing(false);
    setIsTuneOpen(false);
    mapRef.current?.setPreviewPosition(null);
    setPlannedRoute(null);
    setActiveLiveRoute(null);
    setDrawPoints([]);
    setDestination(null);
    setDestinationLabel(null);
    setSearchQuery('');
    setSearchResults([]);
  };

  const handleShareRoute = async () => {
    if (!plannedRoute || plannedRoute.path.length < 2 || isSharing) return;
    setIsSharing(true);
    try {
      const encoded = encodeRoute(plannedRoute.path);
      const url = `https://www.rotas.cc/preview?r=${encoded}`;
      await Share.share({
        title: plannedRoute.name,
        message: `${plannedRoute.name} (${plannedRoute.distanceKm.toFixed(2)} km) — ${url}`,
        url,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('mobile.shareError'), 'error');
    } finally {
      setIsSharing(false);
    }
  };

  const displayedRoute = plannedRoute?.path || activeLiveRoute?.path || [];

  return (
    <View style={styles.root}>
      <RotasMap
        ref={mapRef}
        fogEnabled={fogMode}
        activities={activities}
        livePosition={livePosition}
        activeRoute={displayedRoute}
        drawnPolygon={mode === 'draw' && !plannedRoute ? drawPoints : []}
        destinationPoint={mode === 'navigate' ? destination : null}
        gapFill={mode === 'gapFill' && !plannedRoute ? { center: gapFillCenter, targetKm } : null}
        focusTarget={focusTarget}
        centerCoord={initialCenterCoord}
        initialZoom={zoomForGapKm(5)}
        onCenterChange={setMapCenter}
        onMapPress={(pt) => {
          if (plannedRoute) return;
          if (mode === 'gapFill') {
            void Haptics.selectionAsync();
            setGapFillCenter(pt);
          } else if (mode === 'draw') {
            void Haptics.selectionAsync();
            setDrawPoints((prev) => [...prev, pt]);
          } else if (mode === 'navigate') {
            void Haptics.selectionAsync();
            Keyboard.dismiss();
            setDestination(pt);
            setDestinationLabel(null);
            setSearchResults([]);
          }
        }}
      />

      {/* Top-Right Floating Controls (Safe-Area Aware) */}
      <SafeAreaView style={styles.topRight} edges={['top']}>
        <View style={styles.topRow}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setIsLayersOpen(true);
            }}
            style={styles.roundBtn}
            accessibilityLabel="Layers"
          >
            <Ionicons name="layers-outline" size={20} color="#374151" />
          </Pressable>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setFogMode(!fogMode);
            }}
            style={[styles.pillBtn, fogMode && styles.pillBtnActive]}
          >
            <Ionicons name="cloud-outline" size={18} color={fogMode ? '#ffffff' : '#374151'} />
            <Text style={[styles.pillLabel, fogMode && styles.pillLabelActive]}>
              {t('activities.fogOfWar')}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>

      {/* GPS Locate Button above bottom dock */}
      <Pressable
        onPress={handleLocateMe}
        disabled={isLocating}
        style={[styles.locateBtn, plannedRoute ? { bottom: 215 } : { bottom: 196 }]}
        accessibilityLabel={t('map.locateMe')}
      >
        {isLocating ? (
          <ActivityIndicator size="small" color="#4a6b46" />
        ) : (
          <Ionicons name="locate" size={20} color="#1f2937" />
        )}
      </Pressable>

      {/* Bottom Dock: Preview Player OR Route Result OR Mode Controls */}
      {plannedRoute && isPreviewing ? (
        <RoutePreviewPlayer
          routeName={plannedRoute.name}
          path={plannedRoute.path}
          sport={sportMode}
          onPositionChange={handlePreviewPositionChange}
          onClose={() => {
            setIsPreviewing(false);
            mapRef.current?.setPreviewPosition(null);
          }}
        />
      ) : plannedRoute ? (
        <View style={styles.dock}>
          <View style={styles.previewHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.previewTitle}>{plannedRoute.name}</Text>
              <Text style={styles.previewSub}>
                {plannedRoute.distanceKm.toFixed(2)} km · {plannedRoute.estimatedMinutes} min
                {plannedRoute.newKm > 0 ? ` · ${plannedRoute.newKm.toFixed(1)} km new` : ''}
              </Text>
            </View>
            <Pressable onPress={handleClearPlan} style={styles.resetChip}>
              <Ionicons name="refresh" size={14} color="#374151" />
              <Text style={styles.resetChipLabel}>{t('results.newPlan')}</Text>
            </Pressable>
          </View>

          {/* Inline Route Tuning Accordion */}
          <Pressable onPress={() => setIsTuneOpen((v) => !v)} style={styles.tuneToggle}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="options-outline" size={15} color="#374151" />
              <Text style={styles.tuneLabel}>{t('mobile.tuneRoute')}</Text>
            </View>
            <Ionicons name={isTuneOpen ? 'chevron-up' : 'chevron-down'} size={16} color="#6b7280" />
          </Pressable>

          {isTuneOpen && (
            <View style={styles.tuneBox}>
              <View style={styles.tuneRow}>
                <Text style={styles.tuneItemLabel}>{t('preferences.avoidCompleted')}</Text>
                <Switch
                  value={avoidCompleted}
                  onValueChange={setAvoidCompleted}
                  trackColor={{ true: '#4a6b46' }}
                />
              </View>
              <View style={styles.tuneRow}>
                <Text style={styles.tuneItemLabel}>{t('preferences.closeLoop')}</Text>
                <Switch
                  value={closeLoop}
                  onValueChange={setCloseLoop}
                  trackColor={{ true: '#4a6b46' }}
                />
              </View>
              <View style={styles.tuneRow}>
                <Text style={styles.tuneItemLabel}>
                  {t('preferences.routeBuffer')} ({bufferMeters} m)
                </Text>
                <View style={styles.tuneStepper}>
                  <Pressable
                    onPress={() => setBufferMeters(Math.max(0, bufferMeters - 5))}
                    style={styles.tuneStepBtn}
                  >
                    <Ionicons name="remove" size={14} color="#111827" />
                  </Pressable>
                  <Pressable
                    onPress={() => setBufferMeters(Math.min(100, bufferMeters + 5))}
                    style={styles.tuneStepBtn}
                  >
                    <Ionicons name="add" size={14} color="#111827" />
                  </Pressable>
                </View>
              </View>
              <AsyncButton
                label={t('mobile.replanWithChanges')}
                loading={isPlanning}
                onPress={handlePlanRoute}
                style={styles.replanBtn}
                textStyle={{ fontSize: 13 }}
              />
            </View>
          )}

          <Pressable onPress={handleGoLive} style={styles.goLiveBtn}>
            <Ionicons name="navigate" size={17} color="#ffffff" />
            <Text style={styles.goLiveLabel}>{t('results.navigateLive')}</Text>
          </Pressable>

          <View style={styles.actionRow}>
            <Pressable
              onPress={() => {
                setIsPreviewing(true);
                if (plannedRoute) mapRef.current?.fitBounds(plannedRoute.path);
              }}
              style={[styles.regenBtn, { backgroundColor: '#e5efe4' }]}
            >
              <Ionicons name="play-circle-outline" size={16} color="#2f4c2c" />
              <Text style={[styles.regenLabel, { color: '#2f4c2c' }]}>{t('mobile.preview')}</Text>
            </Pressable>
            <AsyncButton
              label="GPX"
              loading={isExporting}
              onPress={handleExportGpx}
              style={styles.gpxBtn}
              icon={<Ionicons name="download-outline" size={16} color="#ffffff" />}
            />
            <AsyncButton
              label={t('mobile.share')}
              loading={isSharing}
              onPress={handleShareRoute}
              style={[styles.gpxBtn, { backgroundColor: '#4a6b46' }]}
              icon={<Ionicons name="share-outline" size={16} color="#ffffff" />}
            />
          </View>
        </View>
      ) : (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={90}
          style={styles.dockWrap}
          pointerEvents="box-none"
        >
          <View style={styles.dockStatic}>
            <View style={styles.modeRow}>
              <Pressable
                onPress={() => {
                  setMode('draw');
                  setDestination(null);
                }}
                style={[styles.modeBtn, mode === 'draw' && styles.modeBtnActive]}
              >
                <Ionicons
                  name="shapes-outline"
                  size={16}
                  color={mode === 'draw' ? '#ffffff' : '#1f2937'}
                />
                <Text style={[styles.modeLabel, mode === 'draw' && styles.modeLabelActive]}>
                  {t('toolbar.drawArea')}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setMode('gapFill');
                  setDrawPoints([]);
                  setDestination(null);
                }}
                style={[styles.modeBtn, mode === 'gapFill' && styles.modeBtnActive]}
              >
                <Ionicons
                  name="sparkles-outline"
                  size={16}
                  color={mode === 'gapFill' ? '#ffffff' : '#1f2937'}
                />
                <Text style={[styles.modeLabel, mode === 'gapFill' && styles.modeLabelActive]}>
                  {t('gapFill.toolbarButton')}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setMode('navigate');
                  setDrawPoints([]);
                }}
                style={[styles.modeBtn, mode === 'navigate' && styles.modeBtnActive]}
              >
                <Ionicons
                  name="navigate-outline"
                  size={16}
                  color={mode === 'navigate' ? '#ffffff' : '#1f2937'}
                />
                <Text style={[styles.modeLabel, mode === 'navigate' && styles.modeLabelActive]}>
                  {t('navigate.toolbarButton')}
                </Text>
              </Pressable>
            </View>

            {/* Mode-specific secondary row */}
            {mode === 'gapFill' && (
              <>
                <View style={styles.chipRow}>
                  {GAP_DISTANCES.map((km) => (
                    <Pressable
                      key={km}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setTargetKm(km);
                        setFocusTarget({
                          lat: gapFillCenter.lat,
                          lng: gapFillCenter.lng,
                          zoom: zoomForGapKm(km),
                          nonce: Date.now(),
                        });
                      }}
                      style={[styles.distChip, targetKm === km && styles.distChipActive]}
                    >
                      <Text
                        style={[
                          styles.distChipLabel,
                          targetKm === km && styles.distChipLabelActive,
                        ]}
                      >
                        ~{km} km
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.hintText}>{t('mobile.tapCircleMoveHint')}</Text>
              </>
            )}

            {mode === 'draw' && (
              <View style={styles.hintRow}>
                <Text style={styles.hintText}>
                  {drawPoints.length < 3
                    ? t('mobile.tapAreaPoints', { count: drawPoints.length })
                    : t('mobile.areaPointsReady', { count: drawPoints.length })}
                </Text>
                {drawPoints.length > 0 && (
                  <Pressable onPress={() => setDrawPoints((p) => p.slice(0, -1))}>
                    <Text style={styles.undoText}>{t('draw.deleteLastPoint')}</Text>
                  </Pressable>
                )}
              </View>
            )}

            {mode === 'navigate' && (
              <>
                <View style={styles.searchBar}>
                  <Ionicons name="search" size={16} color="#6b7280" />
                  <TextInput
                    value={searchQuery}
                    onChangeText={(txt) => {
                      setSearchQuery(txt);
                      if (txt.trim().length === 0) {
                        setDestination(null);
                        setDestinationLabel(null);
                      }
                    }}
                    placeholder={t('mobile.searchDestinationPlaceholder')}
                    placeholderTextColor="#9ca3af"
                    returnKeyType="search"
                    style={styles.searchInput}
                  />
                  {isSearching ? (
                    <ActivityIndicator size="small" color="#4a6b46" />
                  ) : searchQuery.length > 0 ? (
                    <Pressable
                      onPress={() => {
                        setSearchQuery('');
                        setSearchResults([]);
                        setDestination(null);
                        setDestinationLabel(null);
                      }}
                      hitSlop={8}
                    >
                      <Ionicons name="close-circle" size={18} color="#9ca3af" />
                    </Pressable>
                  ) : null}
                </View>

                {searchResults.length > 0 && (
                  <View style={styles.searchResultsBox}>
                    {searchResults.map((item) => (
                      <Pressable
                        key={String(item.place_id)}
                        onPress={() => handleSelectSearchResult(item)}
                        style={styles.searchResultRow}
                      >
                        <Ionicons name="location-outline" size={15} color="#4a6b46" />
                        <Text style={styles.searchResultText} numberOfLines={1}>
                          {item.display_name}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                )}

                <View style={styles.hintRow}>
                  <Text style={styles.hintText} numberOfLines={1}>
                    {destination
                      ? destinationLabel ||
                        t('mobile.destPinned', {
                          lat: destination.lat.toFixed(4),
                          lng: destination.lng.toFixed(4),
                        })
                      : t('mobile.tapToPinDest')}
                  </Text>
                </View>
                <View style={styles.chipRow}>
                  {[
                    { val: 2 as const, label: t('mobile.detourDirect') },
                    { val: 5 as const, label: t('mobile.detourBalanced') },
                    { val: 10 as const, label: t('mobile.detourExplore') },
                  ].map((opt) => (
                    <Pressable
                      key={opt.val}
                      onPress={() => setNoveltyPenalty(opt.val)}
                      style={[styles.distChip, noveltyPenalty === opt.val && styles.distChipActive]}
                    >
                      <Text
                        style={[
                          styles.distChipLabel,
                          noveltyPenalty === opt.val && styles.distChipLabelActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}

            <View style={styles.actionRow}>
              <View style={styles.sportToggle}>
                <Pressable
                  onPress={() => setSportMode('bike')}
                  style={[styles.sportBtn, sportMode === 'bike' && styles.sportBtnActive]}
                >
                  <Ionicons
                    name="bicycle"
                    size={18}
                    color={sportMode === 'bike' ? '#111827' : '#6b7280'}
                  />
                </Pressable>
                <Pressable
                  onPress={() => setSportMode('walk')}
                  style={[styles.sportBtn, sportMode === 'walk' && styles.sportBtnActive]}
                >
                  <Ionicons
                    name="walk"
                    size={18}
                    color={sportMode === 'walk' ? '#111827' : '#6b7280'}
                  />
                </Pressable>
              </View>

              <Pressable
                onPress={handlePlanRoute}
                style={[styles.planBtn, isPlanning && { opacity: 0.7 }]}
                disabled={isPlanning}
              >
                {isPlanning ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <>
                    <Ionicons name="arrow-forward" size={17} color="#ffffff" />
                    <Text style={styles.planLabel}>{t('toolbar.plan')}</Text>
                  </>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      )}

      <PlanningOverlay
        visible={isPlanning}
        message={t('mobile.planningMessage')}
        cancelLabel={t('draw.cancel')}
        onCancel={handleCancelPlan}
      />

      <RouteErrorModal
        error={planError}
        onDismiss={() => setPlanError(null)}
        onRetry={() => {
          void handlePlanRoute();
        }}
      />

      <LayersSheet visible={isLayersOpen} onClose={() => setIsLayersOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f4f3ef' },
  topRight: { position: 'absolute', top: 8, right: 12, zIndex: 10 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  roundBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 4,
  },
  pillBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.95)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 4,
  },
  pillBtnActive: { backgroundColor: '#4a6b46' },
  pillLabel: { fontSize: 12, fontWeight: '800', color: '#374151' },
  pillLabelActive: { color: '#ffffff' },
  locateBtn: {
    position: 'absolute',
    right: 12,
    width: 44,
    height: 44,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 4,
  },
  dock: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    backgroundColor: 'rgba(255,255,255,0.97)',
    borderRadius: 24,
    padding: 12,
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 6,
  },
  dockWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
  },
  dockStatic: {
    backgroundColor: 'rgba(255,255,255,0.97)',
    borderRadius: 24,
    padding: 12,
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 6,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#f3f4f6',
    borderRadius: 12,
    paddingHorizontal: 10,
    height: 40,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#111827',
    fontWeight: '600',
  },
  searchResultsBox: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    overflow: 'hidden',
  },
  searchResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e5e7eb',
  },
  searchResultText: {
    flex: 1,
    fontSize: 12.5,
    color: '#1f2937',
    fontWeight: '600',
  },
  modeRow: { flexDirection: 'row', gap: 6 },
  modeBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 14,
    backgroundColor: '#f3f4f6',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
  },
  modeBtnActive: { backgroundColor: '#4a6b46' },
  modeLabel: { fontSize: 12, fontWeight: '700', color: '#1f2937' },
  modeLabelActive: { color: '#ffffff' },
  chipRow: { flexDirection: 'row', gap: 6 },
  distChip: {
    flex: 1,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#f3f4f6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  distChipActive: { backgroundColor: '#e5efe4', borderWidth: 1, borderColor: '#4a6b46' },
  distChipLabel: { fontSize: 12, fontWeight: '700', color: '#4b5563' },
  distChipLabelActive: { color: '#2f4c2c' },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    minHeight: 34,
  },
  hintText: { fontSize: 12, color: '#4b5563', fontWeight: '600', flex: 1 },
  undoText: { fontSize: 12, color: '#dc2626', fontWeight: '700', marginLeft: 8 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sportToggle: {
    flexDirection: 'row',
    backgroundColor: '#f3f4f6',
    borderRadius: 14,
    padding: 4,
  },
  sportBtn: {
    width: 42,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sportBtnActive: { backgroundColor: '#ffffff' },
  planBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: '#111827',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  planLabel: { fontSize: 14, fontWeight: '800', color: '#ffffff' },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  previewTitle: { fontSize: 16, fontWeight: '800', color: '#111827' },
  previewSub: { fontSize: 12, fontWeight: '600', color: '#4b5563', marginTop: 2 },
  resetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#f3f4f6',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
  },
  resetChipLabel: { fontSize: 12, fontWeight: '700', color: '#374151' },
  goLiveBtn: {
    minHeight: 46,
    borderRadius: 14,
    backgroundColor: '#2563eb',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  goLiveLabel: { fontSize: 15, fontWeight: '800', color: '#ffffff' },
  gpxBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 14,
    backgroundColor: '#111827',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  gpxLabel: { fontSize: 13, fontWeight: '800', color: '#ffffff' },
  regenBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 14,
    backgroundColor: '#f3f4f6',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  regenLabel: { fontSize: 13, fontWeight: '800', color: '#111827' },
  tuneToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f3f4f6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  tuneLabel: { fontSize: 12, fontWeight: '700', color: '#374151' },
  tuneBox: {
    backgroundColor: '#f9fafb',
    borderRadius: 14,
    padding: 10,
    gap: 8,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  tuneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tuneItemLabel: { fontSize: 12, fontWeight: '700', color: '#1f2937' },
  tuneStepper: { flexDirection: 'row', gap: 6 },
  tuneStepBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  replanBtn: {
    minHeight: 38,
    borderRadius: 10,
    backgroundColor: '#111827',
  },
});
