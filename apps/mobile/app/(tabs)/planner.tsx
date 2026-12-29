import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Pressable,
  Share,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import Reanimated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { encodeRoute, haversineMeters } from '@rotas/core';
import { RotasMap, type FocusTarget, type RotasMapRef } from '../../src/map/RotasMap';
import { useMobileStore, type SavedPlace, type SportMode } from '../../src/store/useMobileStore';
import { getCurrentFix, subscribeDeviceHeading } from '../../src/location/backgroundGps';
import {
  PlanCancelledError,
  generateAreaRoute,
  generateGapFillRoute,
  generateMultiWaypointRoute,
  generateNavigationRoute,
  type LatLngPoint,
  type PlannedRouteResult,
} from '../../src/routing/mobilePlanner';
import { shareRecordedGpx } from '../../src/utils/stravaGpx';
import { AsyncButton } from '../../src/components/AsyncButton';
import { PlanningOverlay } from '../../src/components/PlanningOverlay';
import { RoutePreviewPlayer } from '../../src/components/RoutePreviewPlayer';
import { LayersSheet } from '../../src/components/LayersSheet';
import { LibrarySheet } from '../../src/components/LibrarySheet';
import { GlassStack, GlassSurface } from '../../src/components/GlassSurface';
import { savePlannedRoute } from '../../src/storage/db';
import { generateDailyCatSpawns } from '../../src/utils/catEncounters';
import { CompassButton } from '../../src/components/CompassButton';
import { PlaceSearchModal } from '../../src/components/PlaceSearchModal';
import { SportSegmentedBar, SportTriggerPill } from '../../src/components/SportPickerPill';
import {
  RouteErrorModal,
  classifyPlanError,
  type RouteErrorState,
} from '../../src/components/RouteErrorModal';

type PlannerMode = 'navigate' | 'gapFill' | 'draw';

const GAP_DISTANCES = [2, 5, 8, 12];
const MAX_WAYPOINTS = 10;

function stitchPlannedRoute(
  base: PlannedRouteResult,
  leg: PlannedRouteResult,
  sport: SportMode,
): PlannedRouteResult {
  const mergedPath =
    base.path.length > 0 && leg.path.length > 0
      ? [...base.path, ...leg.path.slice(1)]
      : [...base.path, ...leg.path];
  const distanceKm = base.distanceKm + leg.distanceKm;
  const speedKmh = sport === 'bike' ? 16 : sport === 'run' ? 10 : 5;
  const estimatedMinutes = Math.max(1, Math.round((distanceKm / speedKmh) * 60));
  return {
    name: base.name,
    path: mergedPath,
    distanceKm,
    estimatedMinutes,
    newKm: base.newKm + leg.newKm,
    repeatKm: base.repeatKm + leg.repeatKm,
    usedFootwayFallback: Boolean(base.usedFootwayFallback || leg.usedFootwayFallback),
  };
}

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
  const plannerSport = useMobileStore((s) => s.plannerSport);
  const setPlannerSport = useMobileStore((s) => s.setPlannerSport);
  const appendAppNameToStrava = useMobileStore((s) => s.appendAppNameToStrava);
  const activities = useMobileStore((s) => s.activities);
  const catEncounters = useMobileStore((s) => s.catEncounters);
  const livePosition = useMobileStore((s) => s.livePosition);
  const lastKnownCenter = useMobileStore((s) => s.lastKnownCenter);
  const setLivePosition = useMobileStore((s) => s.setLivePosition);
  const activeLiveRoute = useMobileStore((s) => s.activeLiveRoute);
  const setActiveLiveRoute = useMobileStore((s) => s.setActiveLiveRoute);
  const pendingPreviewRoute = useMobileStore((s) => s.pendingPreviewRoute);
  const setPendingPreviewRoute = useMobileStore((s) => s.setPendingPreviewRoute);
  const avoidCompleted = useMobileStore((s) => s.avoidCompleted);
  const setAvoidCompleted = useMobileStore((s) => s.setAvoidCompleted);
  const closeLoop = useMobileStore((s) => s.closeLoop);
  const setCloseLoop = useMobileStore((s) => s.setCloseLoop);
  const includeFootways = useMobileStore((s) => s.includeFootways);
  const setIncludeFootways = useMobileStore((s) => s.setIncludeFootways);
  const bufferMeters = useMobileStore((s) => s.bufferMeters);
  const setBufferMeters = useMobileStore((s) => s.setBufferMeters);
  const noveltyPenalty = useMobileStore((s) => s.noveltyPenalty);
  const setNoveltyPenalty = useMobileStore((s) => s.setNoveltyPenalty);
  const showToast = useMobileStore((s) => s.showToast);

  const initialCenterCoord: [number, number] = lastKnownCenter ?? [2.1686, 41.3874];
  const initialLatLng: LatLngPoint = { lat: initialCenterCoord[1], lng: initialCenterCoord[0] };

  const [mode, setMode] = useState<PlannerMode>('navigate');
  const [isPlanningSheetOpen, setIsPlanningSheetOpen] = useState(false);
  const [dockHeight, setDockHeight] = useState(0);
  const resultSheetPos = useSharedValue(Dimensions.get('window').height * 0.72);
  const resultLocateStyle = useAnimatedStyle(() => ({
    top: Math.max(110, resultSheetPos.value - 58),
  }));
  const [targetKm, setTargetKm] = useState<number>(5);
  const [gapFillCenter, setGapFillCenter] = useState<LatLngPoint>(initialLatLng);
  const [drawPoints, setDrawPoints] = useState<LatLngPoint[]>([]);
  const [customStart, setCustomStart] = useState<SavedPlace | null>(null);
  const [destination, setDestination] = useState<LatLngPoint | null>(null);
  const [destinationLabel, setDestinationLabel] = useState<string | null>(null);
  const [waypoints, setWaypoints] = useState<LatLngPoint[]>([]);
  const [routeSnapshots, setRouteSnapshots] = useState<(PlannedRouteResult | null)[]>([]);
  const [navCloseLoop, setNavCloseLoop] = useState<boolean>(false);
  const [tappedWaypoint, setTappedWaypoint] = useState<LatLngPoint | null>(null);
  const [searchModalTarget, setSearchModalTarget] = useState<'start' | 'destination' | null>(null);
  const [pickingMapTarget, setPickingMapTarget] = useState<'start' | 'destination' | null>(null);

  const [planError, setPlanError] = useState<RouteErrorState | null>(null);
  const [mapCenter, setMapCenter] = useState<LatLngPoint>(initialLatLng);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [plannedRoute, setPlannedRoute] = useState<PlannedRouteResult | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isViewingRecorded, setIsViewingRecorded] = useState(false);
  const [isLayersOpen, setIsLayersOpen] = useState(false);
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [isSavingRoute, setIsSavingRoute] = useState(false);
  const [savedRouteId, setSavedRouteId] = useState<string | null>(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [showSportPicker, setShowSportPicker] = useState(false);
  const [showTuneOptions, setShowTuneOptions] = useState(false);
  const resultSnapPoints = useMemo(() => ['28%', '64%'], []);
  const [isLocating, setIsLocating] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [compassMode, setCompassMode] = useState<'north' | 'heading'>('north');
  const [deviceHeading, setDeviceHeading] = useState<number | null>(null);
  const [mapBearing, setMapBearing] = useState<number>(0);
  const planAbortRef = useRef<AbortController | null>(null);

  // Open animated preview immediately when a saved route is chosen from My routes
  useEffect(() => {
    if (!pendingPreviewRoute) return;
    const r = pendingPreviewRoute;
    queueMicrotask(() => {
      setPendingPreviewRoute(null);
      setTappedWaypoint(null);
      setWaypoints([]);
      setRouteSnapshots([]);
      setNavCloseLoop(false);
      setPlannerSport(r.sport);
      const isRecorded = r.isSavedPlan === false;
      setIsViewingRecorded(isRecorded);
      setSavedRouteId(isRecorded ? null : r.id);
      setPlannedRoute({
        name: r.name,
        path: r.path,
        distanceKm: r.distanceKm,
        estimatedMinutes: r.estimatedMinutes,
        newKm: 0,
        repeatKm: 0,
      });
      if (!isRecorded) {
        setActiveLiveRoute({
          name: r.name,
          path: r.path,
          distanceKm: r.distanceKm,
          destination: r.path[r.path.length - 1] ?? null,
          sport: r.sport,
        });
      }
      setIsPreviewing(true);
      setTimeout(() => {
        mapRef.current?.fitBounds(r.path);
      }, 120);
    });
  }, [pendingPreviewRoute, setPendingPreviewRoute, setActiveLiveRoute, setPlannerSport]);

  useEffect(() => {
    return subscribeDeviceHeading((deg) => {
      setDeviceHeading(deg);
    });
  }, []);

  const handleCompassPress = () => {
    if (compassMode === 'heading') {
      setCompassMode('north');
      mapRef.current?.snapToNorth();
    } else if (Math.abs(((mapBearing + 180) % 360) - 180) > 3) {
      mapRef.current?.snapToNorth();
    } else {
      setCompassMode('heading');
    }
  };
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

  // Quietly fetch GPS fix on mount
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
          setFocusTarget({ lat: fix.lat, lng: fix.lng, zoom: 14.2, nonce: Date.now() });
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
        zoom: mode === 'gapFill' && !plannedRoute ? zoomForGapKm(targetKm) : 15.5,
        nonce: Date.now(),
      });
    } finally {
      setIsLocating(false);
    }
  };

  const getOriginPoint = (): LatLngPoint =>
    customStart
      ? { lat: customStart.lat, lng: customStart.lng }
      : livePosition
        ? { lat: livePosition.lat, lng: livePosition.lng }
        : mapCenter;

  const replanMultiWaypoint = async (
    wps: LatLngPoint[],
    sport: SportMode,
    loop: boolean,
  ): Promise<boolean> => {
    if (isPlanning || wps.length < 2) return false;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const controller = new AbortController();
    planAbortRef.current = controller;
    setIsPlanning(true);
    try {
      const result = await generateMultiWaypointRoute({
        waypoints: wps,
        sport,
        closeLoop: loop,
        signal: controller.signal,
      });
      setTappedWaypoint(null);
      setIsViewingRecorded(false);
      setSavedRouteId(null);
      setPlannedRoute(result);
      setRouteSnapshots(new Array(Math.max(0, wps.length - 1)).fill(null));
      setActiveLiveRoute({
        name: result.name,
        path: result.path,
        distanceKm: result.distanceKm,
        destination: result.path[result.path.length - 1] ?? null,
        sport,
      });
      if (result.usedFootwayFallback) {
        showToast(t('plannerUi.footwayFallbackUsed'), 'info');
      }
      mapRef.current?.fitBounds(result.path);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      return true;
    } catch (err) {
      if (err instanceof PlanCancelledError) {
        showToast(t('mobile.planningCancelled'), 'info');
        return false;
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setPlanError(classifyPlanError(err));
      return false;
    } finally {
      planAbortRef.current = null;
      setIsPlanning(false);
    }
  };

  const appendWaypointAndRoute = async (newPt: LatLngPoint, label?: string) => {
    if (isPlanning) return;
    const baseWaypoints = waypoints.length > 0 ? waypoints : [getOriginPoint()];
    if (baseWaypoints.length >= MAX_WAYPOINTS) {
      showToast(t('plannerUi.maxStopsReached'), 'info');
      return;
    }
    const nextWaypoints = [...baseWaypoints, newPt];
    const prevWaypoints = waypoints;
    const prevSnapshots = routeSnapshots;
    const prevDest = destination;
    const prevDestLabel = destinationLabel;
    const existingRoute = plannedRoute;

    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setWaypoints(nextWaypoints);
    setDestination(newPt);
    setDestinationLabel(label ?? null);
    setTappedWaypoint(null);

    const controller = new AbortController();
    planAbortRef.current = controller;
    setIsPlanning(true);
    try {
      let result: PlannedRouteResult;
      let nextSnapshots: (PlannedRouteResult | null)[];
      if (existingRoute && baseWaypoints.length >= 2 && !navCloseLoop) {
        const leg = await generateNavigationRoute({
          start: baseWaypoints[baseWaypoints.length - 1],
          destination: newPt,
          sport: plannerSport,
          signal: controller.signal,
        });
        result = stitchPlannedRoute(existingRoute, leg, plannerSport);
        nextSnapshots = [...prevSnapshots, existingRoute];
      } else {
        result = await generateMultiWaypointRoute({
          waypoints: nextWaypoints,
          sport: plannerSport,
          closeLoop: navCloseLoop,
          signal: controller.signal,
        });
        nextSnapshots = existingRoute
          ? [...prevSnapshots, existingRoute]
          : new Array(Math.max(0, nextWaypoints.length - 1)).fill(null);
      }

      setIsViewingRecorded(false);
      setSavedRouteId(null);
      setRouteSnapshots(nextSnapshots);
      setPlannedRoute(result);
      setActiveLiveRoute({
        name: result.name,
        path: result.path,
        distanceKm: result.distanceKm,
        destination: result.path[result.path.length - 1] ?? null,
        sport: plannerSport,
      });
      if (result.usedFootwayFallback) {
        showToast(t('plannerUi.footwayFallbackUsed'), 'info');
      }
      if (nextWaypoints.length === 2) {
        mapRef.current?.fitBounds(result.path);
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      setWaypoints(prevWaypoints);
      setRouteSnapshots(prevSnapshots);
      setDestination(prevDest);
      setDestinationLabel(prevDestLabel);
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

  const handleUndoWaypoint = () => {
    if (isPlanning || waypoints.length === 0) return;
    void Haptics.selectionAsync();
    if (waypoints.length <= 2) {
      handleClearPlan();
      return;
    }
    const nextWaypoints = waypoints.slice(0, -1);
    const prevSnapshot = routeSnapshots[routeSnapshots.length - 1] ?? null;
    const nextSnapshots = routeSnapshots.slice(0, -1);
    setWaypoints(nextWaypoints);
    setRouteSnapshots(nextSnapshots);
    setDestination(nextWaypoints[nextWaypoints.length - 1] ?? null);
    setDestinationLabel(null);
    setSavedRouteId(null);
    if (prevSnapshot) {
      setPlannedRoute(prevSnapshot);
      setActiveLiveRoute({
        name: prevSnapshot.name,
        path: prevSnapshot.path,
        distanceKm: prevSnapshot.distanceKm,
        destination: prevSnapshot.path[prevSnapshot.path.length - 1] ?? null,
        sport: plannerSport,
      });
      mapRef.current?.fitBounds(prevSnapshot.path);
    } else if (plannedRoute) {
      void replanMultiWaypoint(nextWaypoints, plannerSport, navCloseLoop);
    }
  };

  const handleToggleNavCloseLoop = () => {
    if (isPlanning || waypoints.length < 2) return;
    void Haptics.selectionAsync();
    const nextLoop = !navCloseLoop;
    setNavCloseLoop(nextLoop);
    if (plannedRoute) {
      void replanMultiWaypoint(waypoints, plannerSport, nextLoop);
    }
  };

  const handlePlanRoute = async (
    overrideDest?: LatLngPoint,
    overrideSport?: SportMode,
    overrideMode?: PlannerMode,
  ) => {
    if (isPlanning) return;
    const activeSport = overrideSport ?? plannerSport;
    const activeMode = overrideMode ?? (overrideDest ? 'navigate' : mode);
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const controller = new AbortController();
    planAbortRef.current = controller;
    setIsPlanning(true);
    try {
      const origin: LatLngPoint = getOriginPoint();

      let result: PlannedRouteResult;
      if (activeMode === 'draw') {
        result = await generateAreaRoute({
          polygon: drawPoints,
          sport: activeSport,
          activities,
          signal: controller.signal,
        });
      } else if (activeMode === 'navigate') {
        if (!overrideDest && waypoints.length >= 2) {
          result = await generateMultiWaypointRoute({
            waypoints,
            sport: activeSport,
            closeLoop: navCloseLoop,
            signal: controller.signal,
          });
          setRouteSnapshots(new Array(Math.max(0, waypoints.length - 1)).fill(null));
        } else {
          const targetDest = overrideDest ?? destination;
          if (!targetDest) {
            Alert.alert(t('navigate.toolbarButton'), t('mobile.tapDestinationFirst'));
            return;
          }
          const initialWaypoints = [origin, targetDest];
          setWaypoints(initialWaypoints);
          setRouteSnapshots([null]);
          result = navCloseLoop
            ? await generateMultiWaypointRoute({
                waypoints: initialWaypoints,
                sport: activeSport,
                closeLoop: true,
                signal: controller.signal,
              })
            : await generateNavigationRoute({
                start: origin,
                destination: targetDest,
                sport: activeSport,
                signal: controller.signal,
              });
        }
      } else {
        result = await generateGapFillRoute({
          start: gapFillCenter,
          targetKm,
          sport: activeSport,
          activities,
          signal: controller.signal,
        });
      }

      setTappedWaypoint(null);
      setIsViewingRecorded(false);
      setSavedRouteId(null);
      setPlannedRoute(result);
      setActiveLiveRoute({
        name: result.name,
        path: result.path,
        distanceKm: result.distanceKm,
        destination: result.path[result.path.length - 1] ?? null,
        sport: activeSport,
      });
      if (result.usedFootwayFallback) {
        showToast(t('plannerUi.footwayFallbackUsed'), 'info');
      }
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

  const handleSelectPlace = (place: SavedPlace | 'current_location') => {
    if (searchModalTarget === 'start') {
      if (place === 'current_location') {
        setCustomStart(null);
        if (livePosition) {
          const pt = { lat: livePosition.lat, lng: livePosition.lng };
          setWaypoints((prev) => (prev.length > 0 ? [pt, ...prev.slice(1)] : prev));
          setFocusTarget({
            lat: livePosition.lat,
            lng: livePosition.lng,
            zoom: 15,
            nonce: Date.now(),
          });
        }
      } else {
        const pt = { lat: place.lat, lng: place.lng };
        setCustomStart(place);
        setWaypoints((prev) => (prev.length > 0 ? [pt, ...prev.slice(1)] : prev));
        setFocusTarget({ lat: place.lat, lng: place.lng, zoom: 15, nonce: Date.now() });
      }
    } else if (searchModalTarget === 'destination') {
      setMode('navigate');
      setIsPlanningSheetOpen(true);
      if (place === 'current_location' && livePosition) {
        const pt = { lat: livePosition.lat, lng: livePosition.lng };
        if (plannedRoute && waypoints.length >= 2 && !isViewingRecorded) {
          void appendWaypointAndRoute(pt, t('plannerUi.currentLocation'));
        } else {
          setDestination(pt);
          setDestinationLabel(t('plannerUi.currentLocation'));
          setWaypoints([getOriginPoint(), pt]);
          setTappedWaypoint(null);
          void handlePlanRoute(pt, undefined, 'navigate');
        }
      } else if (place !== 'current_location') {
        const pt = { lat: place.lat, lng: place.lng };
        if (plannedRoute && waypoints.length >= 2 && !isViewingRecorded) {
          void appendWaypointAndRoute(pt, place.label);
        } else {
          setDestination(pt);
          setDestinationLabel(place.label);
          setWaypoints([getOriginPoint(), pt]);
          setTappedWaypoint(null);
          setFocusTarget({ lat: pt.lat, lng: pt.lng, zoom: 15, nonce: Date.now() });
          void handlePlanRoute(pt, undefined, 'navigate');
        }
      }
    }
  };

  const handleCancelPlan = () => {
    planAbortRef.current?.abort();
  };

  const handleSwitchPostPlanSport = (nextSport: SportMode) => {
    if (nextSport === plannerSport) return;
    void Haptics.selectionAsync();
    setPlannerSport(nextSport);
    const canReplan =
      mode === 'gapFill' ||
      (mode === 'draw' && drawPoints.length >= 3) ||
      (mode === 'navigate' && (waypoints.length >= 2 || destination !== null));
    if (canReplan) {
      void handlePlanRoute(undefined, nextSport);
    } else if (plannedRoute) {
      // Loaded saved/recorded route: update ETA for the newly selected sport immediately
      const speedKmh = nextSport === 'bike' ? 16 : nextSport === 'run' ? 10 : 5;
      const estimatedMinutes = Math.max(1, Math.round((plannedRoute.distanceKm / speedKmh) * 60));
      setPlannedRoute({ ...plannedRoute, estimatedMinutes });
      setActiveLiveRoute({
        name: plannedRoute.name,
        path: plannedRoute.path,
        distanceKm: plannedRoute.distanceKm,
        destination: plannedRoute.path[plannedRoute.path.length - 1] ?? null,
        sport: nextSport,
      });
    }
  };

  const handleGoLive = () => {
    if (plannedRoute) {
      setActiveLiveRoute({
        name: plannedRoute.name,
        path: plannedRoute.path,
        distanceKm: plannedRoute.distanceKm,
        destination: plannedRoute.path[plannedRoute.path.length - 1] ?? null,
        sport: plannerSport,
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
        {
          name: plannedRoute.name,
          sport: plannerSport,
          appendAppName: appendAppNameToStrava,
        },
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
    setIsViewingRecorded(false);
    setSavedRouteId(null);
    mapRef.current?.setPreviewPosition(null);
    setPlannedRoute(null);
    setActiveLiveRoute(null);
    setDrawPoints([]);
    setDestination(null);
    setDestinationLabel(null);
    setWaypoints([]);
    setRouteSnapshots([]);
    setNavCloseLoop(false);
    setTappedWaypoint(null);
  };

  const persistPlannedRouteWithName = async (customName: string) => {
    if (!plannedRoute || plannedRoute.path.length < 2 || isSavingRoute) return;
    const finalName = customName.trim() || plannedRoute.name;
    setIsSavingRoute(true);
    try {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const id = `plan-${Date.now()}`;
      await savePlannedRoute({
        id,
        name: finalName,
        sport: plannerSport,
        distanceKm: plannedRoute.distanceKm,
        estimatedMinutes: plannedRoute.estimatedMinutes,
        path: plannedRoute.path,
        createdAt: new Date().toISOString(),
      });
      setSavedRouteId(id);
      setPlannedRoute((prev) => (prev ? { ...prev, name: finalName } : prev));
      setActiveLiveRoute({
        name: finalName,
        path: plannedRoute.path,
        distanceKm: plannedRoute.distanceKm,
        destination: plannedRoute.path[plannedRoute.path.length - 1] ?? null,
        sport: plannerSport,
      });
      showToast(t('library.routeSaved'), 'success');
    } finally {
      setIsSavingRoute(false);
    }
  };

  const handleSavePlannedRoute = () => {
    if (!plannedRoute || plannedRoute.path.length < 2 || isSavingRoute) return;
    if (savedRouteId) {
      void Haptics.selectionAsync();
      setIsLibraryOpen(true);
      return;
    }
    Alert.prompt(
      t('library.savePromptTitle'),
      t('library.savePromptBody'),
      [
        { text: t('draw.cancel'), style: 'cancel' },
        {
          text: t('library.save'),
          onPress: (inputName?: string) => {
            void persistPlannedRouteWithName(inputName || plannedRoute.name);
          },
        },
      ],
      'plain-text',
      plannedRoute.name,
    );
  };

  const handleShareRoute = async () => {
    if (!plannedRoute || plannedRoute.path.length < 2 || isSharing) return;
    setIsSharing(true);
    try {
      const encoded = encodeRoute(plannedRoute.path);
      const shareMode = plannerSport === 'bike' ? 'bike' : 'walk';
      const url = `https://www.rotas.cc/preview?route=${encodeURIComponent(encoded)}&name=${encodeURIComponent(plannedRoute.name)}&mode=${shareMode}&distance=${plannedRoute.distanceKm.toFixed(2)}`;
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

  const waypointDistanceKm = useMemo(() => {
    if (!tappedWaypoint) return null;
    const refPt = livePosition ?? mapCenter;
    return haversineMeters(refPt, tappedWaypoint) / 1000;
  }, [tappedWaypoint, livePosition, mapCenter]);

  const discoveredCatIds = useMemo(() => new Set(catEncounters.map((e) => e.id)), [catEncounters]);

  const dailyCatSpawns = useMemo(() => {
    const anchor = livePosition ? { lat: livePosition.lat, lng: livePosition.lng } : mapCenter;
    return generateDailyCatSpawns(anchor, activities, discoveredCatIds);
  }, [livePosition, mapCenter, activities, discoveredCatIds]);

  const displayedRoute = plannedRoute?.path || activeLiveRoute?.path || [];
  const activeRouteWaypoints =
    mode === 'navigate' && !isViewingRecorded && waypoints.length > 0
      ? waypoints
      : mode === 'navigate' && !isViewingRecorded && customStart
        ? [{ lat: customStart.lat, lng: customStart.lng }]
        : [];
  const pinPoint =
    mode === 'navigate' && activeRouteWaypoints.length >= 2
      ? tappedWaypoint
      : (tappedWaypoint ?? (mode === 'navigate' ? destination : null));

  return (
    <View style={styles.root}>
      <RotasMap
        ref={mapRef}
        fogEnabled={fogMode}
        activities={activities}
        catSpawns={dailyCatSpawns}
        onCatSpawnPress={(spawn) => {
          void Haptics.selectionAsync();
          const name = spawn.catId === 'limoncello' ? 'Limoncello' : 'Cappuccino';
          showToast(
            spawn.catId === 'limoncello'
              ? t('encounters.markerHintRare', { name })
              : t('encounters.markerHintDaily', { name }),
            'info',
          );
        }}
        livePosition={livePosition}
        deviceHeading={deviceHeading}
        compassMode={compassMode}
        onBearingChange={setMapBearing}
        activeRoute={displayedRoute}
        drawnPolygon={isPlanningSheetOpen && mode === 'draw' && !plannedRoute ? drawPoints : []}
        destinationPoint={pinPoint}
        routeWaypoints={activeRouteWaypoints}
        gapFill={
          isPlanningSheetOpen && mode === 'gapFill' && !plannedRoute
            ? { center: gapFillCenter, targetKm }
            : null
        }
        focusTarget={focusTarget}
        centerCoord={initialCenterCoord}
        initialZoom={14}
        onCenterChange={setMapCenter}
        onMapPress={(pt) => {
          if (pickingMapTarget) {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            const target = pickingMapTarget;
            setPickingMapTarget(null);
            setIsPlanningSheetOpen(true);
            setMode('navigate');
            if (target === 'start') {
              setCustomStart({
                label: t('plannerUi.droppedPin'),
                lat: pt.lat,
                lng: pt.lng,
              });
              setWaypoints((prev) => (prev.length > 0 ? [pt, ...prev.slice(1)] : [pt]));
            } else {
              setDestination(pt);
              setDestinationLabel(t('plannerUi.droppedPin'));
              void appendWaypointAndRoute(pt);
            }
            return;
          }
          if (!isPlanningSheetOpen && !plannedRoute) return;
          if (mode === 'navigate' && !isPreviewing && !isViewingRecorded) {
            void appendWaypointAndRoute(pt);
            return;
          }
          if (plannedRoute) return;
          void Haptics.selectionAsync();
          if (mode === 'gapFill') {
            setGapFillCenter(pt);
          } else if (mode === 'draw') {
            setDrawPoints((prev) => [...prev, pt]);
          } else {
            setTappedWaypoint(pt);
          }
        }}
      />

      {/* Top-left floating Search button */}
      <SafeAreaView style={styles.topLeft} edges={['top']} pointerEvents="box-none">
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setSearchModalTarget('destination');
          }}
          accessibilityLabel={t('plannerUi.enterDestination')}
        >
          <GlassSurface
            isInteractive
            fallbackColor="rgba(255,255,255,0.94)"
            style={styles.glassCircleBtn}
          >
            <Ionicons name="search" size={20} color="#1c1917" />
          </GlassSurface>
        </Pressable>
      </SafeAreaView>

      {/* Right-side vertical Liquid Glass floating map controls (top-right, decluttered: Library, Compass, Layers) */}
      <SafeAreaView style={styles.topRight} edges={['top']} pointerEvents="box-none">
        <GlassStack spacing={10} style={styles.rightControlsInner}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setIsLibraryOpen(true);
            }}
            accessibilityLabel={t('library.title')}
          >
            <GlassSurface
              isInteractive
              fallbackColor="rgba(255,255,255,0.94)"
              style={styles.glassCircleBtn}
            >
              <Ionicons name="bookmark-outline" size={20} color="#1c1917" />
            </GlassSurface>
          </Pressable>

          <CompassButton
            mode={compassMode}
            mapBearing={mapBearing}
            onPress={handleCompassPress}
            accessibilityLabel={t('map.compass')}
          />

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setIsLayersOpen(true);
            }}
            accessibilityLabel={t('mobile.layersTitle')}
          >
            <GlassSurface
              isInteractive
              fallbackColor="rgba(255,255,255,0.94)"
              style={styles.glassCircleBtn}
            >
              <Ionicons name="layers-outline" size={21} color="#1c1917" />
            </GlassSurface>
          </Pressable>
        </GlassStack>
      </SafeAreaView>

      {/* Bottom-right thumb-zone Locate Me button — dynamically floats 12px above whatever dock or draggable sheet is below */}
      {plannedRoute && !isPreviewing ? (
        <Reanimated.View style={[styles.locateFabTop, resultLocateStyle]}>
          <Pressable
            onPress={handleLocateMe}
            disabled={isLocating}
            accessibilityLabel={t('map.locateMe')}
          >
            <GlassSurface
              isInteractive
              fallbackColor="rgba(255,255,255,0.94)"
              style={styles.glassCircleBtn}
            >
              {isLocating ? (
                <ActivityIndicator size="small" color="#4a6b46" />
              ) : (
                <Ionicons name="locate" size={21} color="#1c1917" />
              )}
            </GlassSurface>
          </Pressable>
        </Reanimated.View>
      ) : (
        <Pressable
          onPress={handleLocateMe}
          disabled={isLocating}
          accessibilityLabel={t('map.locateMe')}
          style={[
            styles.locateFab,
            {
              bottom:
                (plannedRoute && isPreviewing) || isPlanningSheetOpen || tappedWaypoint
                  ? 98 + dockHeight + 12
                  : 104,
            },
          ]}
        >
          <GlassSurface
            isInteractive
            fallbackColor="rgba(255,255,255,0.94)"
            style={styles.glassCircleBtn}
          >
            {isLocating ? (
              <ActivityIndicator size="small" color="#4a6b46" />
            ) : (
              <Ionicons name="locate" size={21} color="#1c1917" />
            )}
          </GlassSurface>
        </Pressable>
      )}

      {/* Bottom Dock: Preview Player OR Planned Result OR Waypoint Card OR Clean 3-Tier Pre-Plan Sheet */}
      {plannedRoute && isPreviewing ? (
        <RoutePreviewPlayer
          routeName={plannedRoute.name}
          path={plannedRoute.path}
          sport={plannerSport}
          onHeightChange={setDockHeight}
          onPositionChange={handlePreviewPositionChange}
          onClose={() => {
            if (isViewingRecorded) {
              setIsPreviewing(false);
              setIsViewingRecorded(false);
              setPlannedRoute(null);
              mapRef.current?.setPreviewPosition(null);
            } else {
              setIsPreviewing(false);
              mapRef.current?.setPreviewPosition(null);
            }
          }}
        />
      ) : plannedRoute ? (
        <BottomSheet
          index={0}
          snapPoints={resultSnapPoints}
          animatedPosition={resultSheetPos}
          detached={true}
          bottomInset={98}
          style={styles.resultSheetOuter}
          backgroundStyle={styles.resultSheetBg}
          handleIndicatorStyle={styles.resultSheetHandle}
        >
          <BottomSheetScrollView
            contentContainerStyle={styles.resultSheetContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Header: Route title + stats + quiet Bookmark & Close icon buttons */}
            <View style={styles.previewHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.previewTitle} numberOfLines={1}>
                  {plannedRoute.name}
                </Text>
                <Text style={styles.previewSub}>
                  {plannedRoute.distanceKm.toFixed(2)} km · {plannedRoute.estimatedMinutes} min
                  {plannedRoute.newKm > 0 ? ` · ${plannedRoute.newKm.toFixed(1)} km new` : ''}
                </Text>
              </View>
              <Pressable
                onPress={handleSavePlannedRoute}
                disabled={isSavingRoute}
                accessibilityLabel={savedRouteId ? t('library.saved') : t('library.save')}
                style={[styles.headerIconBtn, savedRouteId && styles.headerIconBtnSaved]}
              >
                {isSavingRoute ? (
                  <ActivityIndicator size="small" color={savedRouteId ? '#ffffff' : '#1c1917'} />
                ) : (
                  <Ionicons
                    name={savedRouteId ? 'bookmark' : 'bookmark-outline'}
                    size={17}
                    color={savedRouteId ? '#ffffff' : '#1c1917'}
                  />
                )}
              </Pressable>
              <Pressable
                onPress={handleClearPlan}
                accessibilityLabel={t('results.newPlan')}
                style={styles.headerIconBtn}
              >
                <Ionicons name="close" size={18} color="#1c1917" />
              </Pressable>
            </View>

            {/* Multi-waypoint builder controls (Navigate mode) */}
            {mode === 'navigate' && waypoints.length >= 2 && !isViewingRecorded && (
              <View style={styles.waypointControlsWrap}>
                <View style={styles.waypointControlsRow}>
                  <View style={styles.stopsBadge}>
                    <Ionicons name="flag-outline" size={13} color="#44403c" />
                    <Text style={styles.stopsBadgeText}>
                      {t('plannerUi.stopsCount', { count: waypoints.length })}
                    </Text>
                  </View>

                  <Pressable
                    onPress={handleUndoWaypoint}
                    disabled={isPlanning}
                    style={styles.wpControlBtn}
                  >
                    <Ionicons name="arrow-undo-outline" size={15} color="#1c1917" />
                    <Text style={styles.wpControlLabel}>{t('plannerUi.undo')}</Text>
                  </Pressable>

                  <Pressable
                    onPress={handleToggleNavCloseLoop}
                    disabled={isPlanning}
                    style={[styles.wpControlBtn, navCloseLoop && styles.wpControlBtnActive]}
                  >
                    <Ionicons
                      name="repeat-outline"
                      size={15}
                      color={navCloseLoop ? '#ffffff' : '#1c1917'}
                    />
                    <Text
                      style={[styles.wpControlLabel, navCloseLoop && styles.wpControlLabelActive]}
                    >
                      {t('plannerUi.closeLoopShort')}
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={handleClearPlan}
                    disabled={isPlanning}
                    accessibilityLabel={t('plannerUi.clear')}
                    style={styles.wpClearBtn}
                  >
                    <Ionicons name="trash-outline" size={15} color="#b91c1c" />
                  </Pressable>
                </View>
                {waypoints.length < MAX_WAYPOINTS && (
                  <Text style={styles.wpHintText}>{t('plannerUi.tapMapToAddStop')}</Text>
                )}
              </View>
            )}

            {/* Collapsed Primary Row: ONLY 1 bold CTA + 1 quiet secondary */}
            <View style={styles.heroActionRow}>
              <Pressable onPress={handleGoLive} style={styles.heroPrimaryBtn}>
                <Ionicons name="navigate" size={17} color="#ffffff" />
                <Text style={styles.goLiveLabel}>{t('plannerUi.startNavigation')}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setIsPreviewing(true);
                  mapRef.current?.fitBounds(plannedRoute.path);
                }}
                style={styles.heroSecondaryBtn}
              >
                <Ionicons name="play-circle-outline" size={17} color="#2f4c2c" />
                <Text style={styles.heroSecondaryLabel}>{t('mobile.preview')}</Text>
              </Pressable>
            </View>

            {/* Expanded Section 1: Switch Sport (re-plans for new sport) */}
            <View style={styles.expandedSection}>
              <Text style={styles.sectionCaption}>{t('preferences.sport.title')}</Text>
              <SportSegmentedBar sport={plannerSport} onSelect={handleSwitchPostPlanSport} />
            </View>

            {/* Expanded Section 2: Collapsible Route Preferences (quiet row, not a bold CTA) */}
            <View style={styles.groupedCard}>
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setShowTuneOptions((v) => !v);
                }}
                style={styles.listRow}
              >
                <Ionicons name="options-outline" size={18} color="#44403c" />
                <Text style={styles.listRowLabel}>{t('plannerUi.routePreferences')}</Text>
                <Ionicons
                  name={showTuneOptions ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color="#78716c"
                />
              </Pressable>

              {showTuneOptions && (
                <View style={styles.tuneInlineBody}>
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
                    <Text style={styles.tuneItemLabel}>{t('preferences.includeFootways')}</Text>
                    <Switch
                      value={includeFootways}
                      onValueChange={setIncludeFootways}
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
                        <Ionicons name="remove" size={14} color="#1c1917" />
                      </Pressable>
                      <Pressable
                        onPress={() => setBufferMeters(Math.min(100, bufferMeters + 5))}
                        style={styles.tuneStepBtn}
                      >
                        <Ionicons name="add" size={14} color="#1c1917" />
                      </Pressable>
                    </View>
                  </View>
                  <AsyncButton
                    label={t('mobile.replanWithChanges')}
                    loading={isPlanning}
                    onPress={() => handlePlanRoute()}
                    style={styles.replanOutlineBtn}
                    textStyle={styles.replanOutlineLabel}
                    spinnerColor="#2f4c2c"
                  />
                </View>
              )}
            </View>

            {/* Expanded Section 3: Export & Share (standard iOS grouped list rows) */}
            <View style={styles.expandedSection}>
              <Text style={styles.sectionCaption}>{t('plannerUi.exportSection')}</Text>
              <View style={styles.groupedCard}>
                <Pressable
                  onPress={() => void handleExportGpx()}
                  disabled={isExporting}
                  style={styles.listRow}
                >
                  {isExporting ? (
                    <ActivityIndicator size="small" color="#44403c" />
                  ) : (
                    <Ionicons name="download-outline" size={18} color="#44403c" />
                  )}
                  <Text style={styles.listRowLabel}>{t('plannerUi.exportGpx')}</Text>
                  <Ionicons name="chevron-forward" size={16} color="#a8a29e" />
                </Pressable>
                <View style={styles.listDivider} />
                <Pressable
                  onPress={() => void handleShareRoute()}
                  disabled={isSharing}
                  style={styles.listRow}
                >
                  {isSharing ? (
                    <ActivityIndicator size="small" color="#44403c" />
                  ) : (
                    <Ionicons name="share-outline" size={18} color="#44403c" />
                  )}
                  <Text style={styles.listRowLabel}>{t('plannerUi.shareRouteLink')}</Text>
                  <Ionicons name="chevron-forward" size={16} color="#a8a29e" />
                </Pressable>
              </View>
            </View>
          </BottomSheetScrollView>
        </BottomSheet>
      ) : tappedWaypoint ? (
        /* Tap-on-map Waypoint Card (Komoot Screenshot 6) */
        <View
          style={styles.dock}
          onLayout={(e) => setDockHeight(Math.round(e.nativeEvent.layout.height))}
        >
          <View style={styles.waypointHeader}>
            <View>
              <Text style={styles.waypointTitle}>{t('plannerUi.waypoint')}</Text>
              {waypointDistanceKm != null && (
                <Text style={styles.waypointSub}>
                  {t('plannerUi.distanceAway', { km: waypointDistanceKm.toFixed(1) })}
                </Text>
              )}
            </View>
            <Pressable
              onPress={() => setTappedWaypoint(null)}
              hitSlop={10}
              style={styles.waypointClose}
            >
              <Ionicons name="close" size={20} color="#1c1917" />
            </Pressable>
          </View>

          <View style={styles.waypointBtnRow}>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setCustomStart({
                  label: `${tappedWaypoint.lat.toFixed(4)}, ${tappedWaypoint.lng.toFixed(4)}`,
                  lat: tappedWaypoint.lat,
                  lng: tappedWaypoint.lng,
                });
                setTappedWaypoint(null);
              }}
              style={styles.waypointPill}
            >
              <View style={[styles.abBadge, { backgroundColor: '#4a6b46' }]}>
                <Text style={styles.abBadgeText}>A</Text>
              </View>
              <Text style={styles.waypointPillLabel}>{t('plannerUi.startHere')}</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                const targetPt = tappedWaypoint;
                void appendWaypointAndRoute(targetPt);
              }}
              style={styles.waypointPill}
            >
              <View style={[styles.abBadge, { backgroundColor: '#ea580c' }]}>
                <Text style={styles.abBadgeText}>
                  {waypoints.length >= 2 ? String.fromCharCode(65 + waypoints.length) : 'B'}
                </Text>
              </View>
              <Text style={styles.waypointPillLabel}>
                {waypoints.length >= 2 ? t('plannerUi.addStop') : t('plannerUi.routeToHere')}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : !isPlanningSheetOpen ? (
        /* Map-first browsing state: compact floating "Plan route" pill above tab bar */
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setIsPlanningSheetOpen(true);
          }}
          style={styles.planRouteFab}
          accessibilityLabel={t('plannerUi.planRoute')}
        >
          <Ionicons name="map-outline" size={18} color="#ffffff" />
          <Text style={styles.planRouteFabLabel}>{t('plannerUi.planRoute')}</Text>
        </Pressable>
      ) : (
        /* Clean 3-Tier Pre-Plan Sheet: Header (Mode + Sport + Close) -> Single Mode Slot -> Primary CTA */
        <View
          style={styles.dock}
          onLayout={(e) => setDockHeight(Math.round(e.nativeEvent.layout.height))}
        >
          {/* Tier 1: Mode segmented control + compact independent Sport pill + close button */}
          <View style={styles.prePlanHeader}>
            <View style={styles.modeSegWrap}>
              {(
                [
                  { id: 'gapFill' as const, label: t('gapFill.toolbarButton') },
                  { id: 'draw' as const, label: t('toolbar.drawArea') },
                  { id: 'navigate' as const, label: t('navigate.toolbarButton') },
                ] as const
              ).map((m) => {
                const active = mode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setMode(m.id);
                      setTappedWaypoint(null);
                      setShowSportPicker(false);
                      if (m.id !== 'draw') setDrawPoints([]);
                      if (m.id !== 'navigate') {
                        setWaypoints([]);
                        setRouteSnapshots([]);
                        setNavCloseLoop(false);
                      }
                    }}
                    style={[styles.modeSegBtn, active && styles.modeSegBtnActive]}
                  >
                    <Text
                      style={[styles.modeSegText, active && styles.modeSegTextActive]}
                      numberOfLines={1}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <SportTriggerPill
              sport={plannerSport}
              open={showSportPicker}
              onPress={() => setShowSportPicker((v) => !v)}
            />

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setShowSportPicker(false);
                setIsPlanningSheetOpen(false);
              }}
              hitSlop={6}
              accessibilityLabel={t('draw.cancel')}
              style={styles.prePlanCloseBtn}
            >
              <Ionicons name="close" size={18} color="#44403c" />
            </Pressable>
          </View>

          {showSportPicker && (
            <SportSegmentedBar
              sport={plannerSport}
              onSelect={(sp) => {
                setPlannerSport(sp);
                setShowSportPicker(false);
              }}
            />
          )}

          {/* Tier 2: Single focused mode slot */}
          {mode === 'navigate' && (
            <>
              <View style={styles.abRow}>
                <Pressable onPress={() => setSearchModalTarget('start')} style={styles.abInputPill}>
                  <View style={[styles.abBadge, { backgroundColor: '#4a6b46' }]}>
                    <Text style={styles.abBadgeText}>A</Text>
                  </View>
                  <Text style={styles.abInputText} numberOfLines={1}>
                    {customStart ? customStart.label : t('plannerUi.currentLocation')}
                  </Text>
                </Pressable>
                {customStart && (
                  <Pressable
                    onPress={() => setCustomStart(null)}
                    hitSlop={8}
                    style={styles.abClear}
                  >
                    <Ionicons name="close" size={18} color="#78716c" />
                  </Pressable>
                )}
              </View>

              <View style={styles.abRow}>
                <Pressable
                  onPress={() => setSearchModalTarget('destination')}
                  style={styles.abInputPill}
                >
                  <View style={[styles.abBadge, { backgroundColor: '#ea580c' }]}>
                    <Text style={styles.abBadgeText}>B</Text>
                  </View>
                  <Text
                    style={[
                      styles.abInputText,
                      !destination && { color: '#78716c', fontWeight: '500' },
                    ]}
                    numberOfLines={1}
                  >
                    {destination
                      ? destinationLabel ||
                        `${destination.lat.toFixed(4)}, ${destination.lng.toFixed(4)}`
                      : t('plannerUi.enterDestination')}
                  </Text>
                </Pressable>
                {destination && (
                  <Pressable
                    onPress={() => {
                      setDestination(null);
                      setDestinationLabel(null);
                      setWaypoints([]);
                      setRouteSnapshots([]);
                      setNavCloseLoop(false);
                    }}
                    hitSlop={8}
                    style={styles.abClear}
                  >
                    <Ionicons name="close" size={18} color="#78716c" />
                  </Pressable>
                )}
              </View>

              {destination && (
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
              )}
            </>
          )}

          {mode === 'gapFill' && (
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
                    style={[styles.distChipLabel, targetKm === km && styles.distChipLabelActive]}
                  >
                    {km} km
                  </Text>
                </Pressable>
              ))}
            </View>
          )}

          {mode === 'draw' &&
            (drawPoints.length === 0 ? (
              <Text style={styles.hintText}>{t('mobile.tapAreaPoints', { count: 0 })}</Text>
            ) : (
              <View style={styles.drawActionsRow}>
                <View style={styles.drawCountPill}>
                  <Text style={styles.drawCountText}>{drawPoints.length} pts</Text>
                </View>
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setDrawPoints((p) => p.slice(0, -1));
                  }}
                  style={styles.drawActionBtn}
                >
                  <Ionicons name="arrow-undo-outline" size={16} color="#1c1917" />
                  <Text style={styles.drawActionLabel}>{t('draw.deleteLastPoint')}</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setDrawPoints([]);
                  }}
                  style={styles.drawClearBtn}
                >
                  <Ionicons name="trash-outline" size={15} color="#b91c1c" />
                </Pressable>
              </View>
            ))}

          {/* Tier 3: Single Primary CTA */}
          {(mode !== 'navigate' || destination !== null) && (
            <AsyncButton
              label={t('toolbar.plan')}
              loading={isPlanning}
              disabled={mode === 'draw' && drawPoints.length < 3}
              onPress={() => handlePlanRoute()}
              style={styles.planPillBtn}
              textStyle={styles.planLabel}
            />
          )}
        </View>
      )}

      <PlaceSearchModal
        visible={searchModalTarget !== null}
        target={searchModalTarget ?? 'destination'}
        biasCenter={livePosition ?? mapCenter}
        onClose={() => setSearchModalTarget(null)}
        onSelectPlace={handleSelectPlace}
        onPickOnMap={() => {
          const pickedTarget = searchModalTarget ?? 'destination';
          setMode('navigate');
          setIsPlanningSheetOpen(true);
          setPickingMapTarget(pickedTarget);
        }}
      />

      {pickingMapTarget && (
        <SafeAreaView style={styles.pickBannerWrap} edges={['top']} pointerEvents="box-none">
          <View style={styles.pickBanner}>
            <Ionicons
              name="pin"
              size={16}
              color={pickingMapTarget === 'start' ? '#4a6b46' : '#ea580c'}
            />
            <Text style={styles.pickBannerText} numberOfLines={1}>
              {pickingMapTarget === 'start'
                ? t('plannerUi.tapMapForStart')
                : t('plannerUi.tapMapForDestination')}
            </Text>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setPickingMapTarget(null);
              }}
              hitSlop={8}
              style={styles.pickBannerClose}
            >
              <Ionicons name="close" size={16} color="#1c1917" />
            </Pressable>
          </View>
        </SafeAreaView>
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

      <LibrarySheet
        visible={isLibraryOpen}
        initialTab="saved"
        onClose={() => setIsLibraryOpen(false)}
      />

      <LayersSheet visible={isLayersOpen} onClose={() => setIsLayersOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f6f4ee' },
  glassCircleBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  topLeft: {
    position: 'absolute',
    top: 8,
    left: 14,
    zIndex: 15,
  },
  topRight: {
    position: 'absolute',
    top: 8,
    right: 14,
    zIndex: 15,
  },
  locateFab: {
    position: 'absolute',
    right: 14,
    zIndex: 15,
  },
  locateFabTop: {
    position: 'absolute',
    right: 14,
    zIndex: 15,
  },
  planRouteFab: {
    position: 'absolute',
    bottom: 104,
    left: 16,
    height: 46,
    paddingHorizontal: 18,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
    zIndex: 15,
  },
  planRouteFabLabel: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  prePlanCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rightControlsInner: {
    gap: 10,
    alignItems: 'center',
  },
  dock: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 98,
    backgroundColor: '#f6f4ee',
    borderRadius: 26,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 16,
    gap: 10,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  prePlanHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modeSegWrap: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: '#eae6dc',
    borderRadius: 999,
    padding: 3,
    gap: 2,
  },
  modeSegBtn: {
    flex: 1,
    height: 32,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  modeSegBtnActive: { backgroundColor: '#1c1917' },
  modeSegText: { fontSize: 12, fontWeight: '700', color: '#44403c' },
  modeSegTextActive: { color: '#ffffff' },
  sportTriggerPill: {
    height: 38,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: '#e5efe4',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  sportTriggerPillOpen: { backgroundColor: '#4a6b46' },
  sportSegBar: {
    flexDirection: 'row',
    backgroundColor: '#eae6dc',
    borderRadius: 999,
    padding: 3,
    gap: 3,
  },
  sportSegBtn: {
    flex: 1,
    height: 34,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  sportSegBtnActive: { backgroundColor: '#4a6b46' },
  sportSegLabel: { fontSize: 12, fontWeight: '700', color: '#44403c' },
  sportSegLabelActive: { color: '#ffffff' },
  drawCountPill: {
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  drawCountText: { fontSize: 12, fontWeight: '800', color: '#44403c' },
  abRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  abInputPill: {
    flex: 1,
    height: 46,
    borderRadius: 999,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#ddd7ca',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 10,
  },
  abBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  abBadgeText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  abInputText: { flex: 1, fontSize: 15, fontWeight: '600', color: '#1c1917' },
  abClear: { padding: 4 },
  waypointHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  waypointTitle: { fontSize: 21, fontWeight: '800', color: '#1c1917' },
  waypointSub: { fontSize: 14, color: '#57534e', marginTop: 2 },
  waypointClose: { padding: 4 },
  waypointBtnRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  waypointPill: {
    flex: 1,
    height: 48,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  waypointPillLabel: { fontSize: 14, fontWeight: '700', color: '#1c1917' },
  chipRow: { flexDirection: 'row', gap: 6 },
  distChip: {
    flex: 1,
    height: 36,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  distChipActive: { backgroundColor: '#4a6b46' },
  distChipLabel: { fontSize: 12, fontWeight: '700', color: '#1c1917' },
  distChipLabelActive: { color: '#ffffff' },
  hintText: { fontSize: 12, color: '#57534e', fontWeight: '500', textAlign: 'center' },
  drawActionsRow: { flexDirection: 'row', gap: 8 },
  drawActionBtn: {
    flex: 1,
    height: 40,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  drawActionLabel: { fontSize: 13, fontWeight: '700', color: '#1c1917' },
  drawClearBtn: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: '#fef2f2',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  drawClearLabel: { fontSize: 13, fontWeight: '700', color: '#b91c1c' },
  planPillBtn: {
    height: 48,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  planLabel: { fontSize: 15, fontWeight: '700', color: '#ffffff' },
  previewHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  previewTitle: { fontSize: 16, fontWeight: '800', color: '#1c1917' },
  previewSub: { fontSize: 12, color: '#57534e', marginTop: 2 },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIconBtnSaved: { backgroundColor: '#4a6b46' },
  heroActionRow: { flexDirection: 'row', gap: 8 },
  heroPrimaryBtn: {
    flex: 1.65,
    height: 48,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  heroSecondaryBtn: {
    flex: 1,
    height: 48,
    borderRadius: 999,
    backgroundColor: '#e5efe4',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  heroSecondaryLabel: { fontSize: 14, fontWeight: '700', color: '#2f4c2c' },
  expandedSection: { gap: 6 },
  sectionCaption: {
    fontSize: 11,
    fontWeight: '800',
    color: '#78716c',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    paddingLeft: 4,
  },
  groupedCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    overflow: 'hidden',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  listRowLabel: { flex: 1, fontSize: 14, fontWeight: '600', color: '#1c1917' },
  listDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: '#e7e5e4',
    marginLeft: 42,
  },
  tuneInlineBody: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    paddingTop: 4,
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e7e5e4',
  },
  resultSheetOuter: {
    marginHorizontal: 14,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  resultSheetBg: {
    backgroundColor: '#f6f4ee',
    borderRadius: 26,
  },
  resultSheetHandle: {
    backgroundColor: '#d6d1c6',
    width: 38,
  },
  resultSheetContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 14,
  },
  tuneRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tuneItemLabel: { fontSize: 13, fontWeight: '600', color: '#1c1917' },
  tuneStepper: { flexDirection: 'row', gap: 6 },
  tuneStepBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  replanOutlineBtn: {
    height: 40,
    borderRadius: 999,
    backgroundColor: '#e5efe4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  replanOutlineLabel: { fontSize: 13, fontWeight: '700', color: '#2f4c2c' },
  goLiveLabel: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  waypointControlsWrap: { gap: 6 },
  waypointControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stopsBadge: {
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  stopsBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403c',
    fontVariant: ['tabular-nums'],
  },
  wpControlBtn: {
    flex: 1,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  wpControlBtnActive: {
    backgroundColor: '#4a6b46',
  },
  wpControlLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1c1917',
  },
  wpControlLabelActive: {
    color: '#ffffff',
  },
  wpClearBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#fef2f2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wpHintText: {
    fontSize: 11,
    fontWeight: '500',
    color: '#78716c',
    paddingLeft: 4,
  },
  pickBannerWrap: {
    position: 'absolute',
    top: 8,
    left: 68,
    right: 68,
    alignItems: 'center',
    zIndex: 25,
  },
  pickBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(246, 244, 238, 0.96)',
    borderRadius: 999,
    paddingLeft: 14,
    paddingRight: 8,
    paddingVertical: 9,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  pickBannerText: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '700',
    color: '#1c1917',
  },
  pickBannerClose: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
