import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import {
  Map,
  Camera,
  GeoJSONSource,
  RasterSource,
  Images,
  Layer,
  Marker,
  type CameraRef,
  type StyleSpecification,
} from '@maplibre/maplibre-react-native';

const MAP_SPRITE_IMAGES = {
  'user-beam': require('../../assets/map/user-beam.png'),
  'nav-arrow': require('../../assets/map/nav-arrow.png'),
};
import { CLASSIC_VECTOR_STYLE, pointInGeometry, type LocalActivity } from '@rotas/core';
import { fetchWithApiFallback } from '../api/config';
import { loadCachedCities } from '../storage/db';
import {
  ensureTileServerHealthy,
  getCityStreetsTileUrlTemplate,
  getFogTileUrlTemplate,
  getTrackTileUrlTemplate,
  isNativeFogTilesAvailable,
  setFogActivities,
  setFogClearCompletedBlocks,
  setFogCompletedBlocks,
  setFogLiveState,
  setTrackTileStyle,
  subscribeTileServerRestarted,
} from '../../modules/rotas-fog-tiles';
import { loadAllCompletedBlocks } from '../storage/db';
import { useMobileStore } from '../store/useMobileStore';
import type { DailyCatSpawn } from '../utils/catEncounters';
import {
  SkiaFogOverlay,
  type MapPadding,
  type MapViewState,
  type SkiaFogOverlayRef,
} from './SkiaFogOverlay';
import { SkiaPreviewDot, type SkiaPreviewDotRef } from './SkiaPreviewDot';

export interface FocusTarget {
  lat: number;
  lng: number;
  zoom?: number;
  nonce: number;
}

export interface GapFillConfig {
  center: { lat: number; lng: number };
  targetKm: number;
}

export interface CityBadgeMarker {
  id: string;
  label: string;
  coord: [number, number]; // [lng, lat]
  color: string;
}

export interface RotasMapRef {
  setPreviewPosition: (pos: { lat: number; lng: number } | null) => void;
  flyTo: (
    lat: number,
    lng: number,
    zoom?: number,
    duration?: number,
    easing?: 'linear' | 'ease' | 'fly',
  ) => void;
  fitBounds: (coords: { lat: number; lng: number }[]) => void;
  snapToNorth: () => void;
}

interface Props {
  fogEnabled?: boolean;
  activities?: LocalActivity[];
  liveTrail?: { lat: number; lng: number }[];
  livePosition?: { lat: number; lng: number; heading?: number | null } | null;
  deviceHeading?: number | null;
  compassMode?: 'north' | 'heading';
  onBearingChange?: (bearing: number) => void;
  activeRoute?: { lat: number; lng: number }[];
  completedRoute?: { lat: number; lng: number }[];
  drawnPolygon?: { lat: number; lng: number }[];
  destinationPoint?: { lat: number; lng: number } | null;
  routeWaypoints?: { lat: number; lng: number }[];
  gapFill?: GapFillConfig | null;
  focusTarget?: FocusTarget | null;
  isLiveRecording?: boolean;
  isAnalyticsMode?: boolean;
  cityPolygons?: GeoJSON.FeatureCollection | null;
  cityBadges?: CityBadgeMarker[];
  onCityBadgePress?: (id: string) => void;
  coveredStreets?: GeoJSON.FeatureCollection | null;
  uncoveredStreets?: GeoJSON.FeatureCollection | null;
  cityStreetsTileUrl?: string | null;
  cityStreetsGen?: number;
  catSpawns?: DailyCatSpawn[];
  onCatSpawnPress?: (spawn: DailyCatSpawn) => void;
  onMapPress?: (coord: { lat: number; lng: number }) => void;
  onCenterChange?: (coord: { lat: number; lng: number }) => void;
  centerCoord?: [number, number];
  initialZoom?: number;
}

export function loopKmToRadiusKm(loopKm: number): number {
  return Math.max(0.35, Math.min(3.5, loopKm / 3.2));
}

function createCircleRing(
  center: { lat: number; lng: number },
  radiusKm: number,
  steps = 64,
): [number, number][] {
  const latDeg = radiusKm / 111.32;
  const lngDeg = radiusKm / (111.32 * Math.max(0.1, Math.cos((center.lat * Math.PI) / 180)));
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    ring.push([center.lng + Math.cos(angle) * lngDeg, center.lat + Math.sin(angle) * latDeg]);
  }
  return ring;
}

const LiveUserLayer = React.memo(function LiveUserLayer({
  livePosition,
  deviceHeading,
  isLiveRecording,
  hasActiveRoute,
}: {
  livePosition: { lat: number; lng: number; heading?: number | null } | null;
  deviceHeading?: number | null;
  isLiveRecording: boolean;
  hasActiveRoute: boolean;
}) {
  const effectiveHeading =
    typeof deviceHeading === 'number' && deviceHeading >= 0
      ? deviceHeading
      : typeof livePosition?.heading === 'number' && livePosition.heading >= 0
        ? livePosition.heading
        : null;

  const targetWithHeading = useMemo(
    () =>
      livePosition
        ? { lat: livePosition.lat, lng: livePosition.lng, heading: effectiveHeading }
        : null,
    [livePosition, effectiveHeading],
  );

  const [rendered, setRendered] = useState(targetWithHeading);
  const currentRef = useRef(targetWithHeading);

  useEffect(() => {
    if (!targetWithHeading) {
      currentRef.current = null;
      queueMicrotask(() => setRendered(null));
      return;
    }
    if (!currentRef.current) {
      currentRef.current = targetWithHeading;
      queueMicrotask(() => setRendered(targetWithHeading));
      return;
    }

    const startPos = { ...currentRef.current };
    const endPos = { ...targetWithHeading };
    const startTs = performance.now();
    const posChanged =
      Math.abs(endPos.lat - startPos.lat) > 1e-6 || Math.abs(endPos.lng - startPos.lng) > 1e-6;
    const durationMs = posChanged ? (isLiveRecording ? 950 : 350) : 140;
    let rafId = 0;
    let lastEmit = 0;

    const step = (now: number) => {
      const t = Math.min(1, (now - startTs) / durationMs);
      const lat = startPos.lat + (endPos.lat - startPos.lat) * t;
      const lng = startPos.lng + (endPos.lng - startPos.lng) * t;
      let heading = endPos.heading ?? startPos.heading ?? null;
      if (
        typeof startPos.heading === 'number' &&
        startPos.heading >= 0 &&
        typeof endPos.heading === 'number' &&
        endPos.heading >= 0
      ) {
        const delta = ((endPos.heading - startPos.heading + 540) % 360) - 180;
        heading = (startPos.heading + delta * t + 360) % 360;
      }
      const next = { lat, lng, heading };
      currentRef.current = next;

      // Update GeoJSON at ~30 fps without re-rendering parent RotasMap
      if (t >= 1 || now - lastEmit >= 33) {
        lastEmit = now;
        setRendered(next);
      }
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [targetWithHeading, isLiveRecording]);

  const data = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!rendered) return { type: 'FeatureCollection', features: [] };
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            heading:
              typeof rendered.heading === 'number' && rendered.heading >= 0 ? rendered.heading : 0,
          },
          geometry: {
            type: 'Point',
            coordinates: [rendered.lng, rendered.lat],
          },
        },
      ],
    };
  }, [rendered]);

  const isNavMode = isLiveRecording && hasActiveRoute;
  const showBeam = !isNavMode && effectiveHeading !== null;

  return (
    <GeoJSONSource id="user-pos" data={data}>
      {/* Always keep all user-pos layers mounted and toggle via layout.visibility
          to prevent MapLibre Fabric layer-swap freezes when starting Live navigation */}
      <Layer
        id="user-pos-beam"
        type="symbol"
        layout={{
          visibility: showBeam ? 'visible' : 'none',
          'icon-image': 'user-beam',
          'icon-size': 0.52,
          'icon-rotate': ['get', 'heading'],
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        }}
      />
      <Layer
        id="user-pos-halo"
        type="circle"
        layout={{
          visibility: isNavMode ? 'none' : 'visible',
        }}
        paint={{
          'circle-radius': 14,
          'circle-color': '#2563eb',
          'circle-opacity': 0.16,
        }}
      />
      <Layer
        id="user-pos-dot"
        type="circle"
        layout={{
          visibility: isNavMode ? 'none' : 'visible',
        }}
        paint={{
          'circle-radius': 8,
          'circle-color': '#2563eb',
          'circle-stroke-width': 3,
          'circle-stroke-color': '#ffffff',
        }}
      />
      <Layer
        id="user-pos-nav-arrow"
        type="symbol"
        layout={{
          visibility: isNavMode ? 'visible' : 'none',
          'icon-image': 'nav-arrow',
          'icon-size': 0.34,
          'icon-rotate': ['get', 'heading'],
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        }}
      />
    </GeoJSONSource>
  );
});

let nextMapInstanceId = 0;
let lastCityBoundaryLookupKey = '';
let cityBoundaryLookupInFlight = false;

export const RotasMap = forwardRef<RotasMapRef, Props>(
  (
    {
      fogEnabled = false,
      activities = [],
      liveTrail = [],
      livePosition = null,
      deviceHeading = null,
      compassMode = 'north',
      onBearingChange,
      activeRoute = [],
      completedRoute = [],
      drawnPolygon = [],
      destinationPoint = null,
      routeWaypoints = [],
      gapFill = null,
      focusTarget = null,
      isLiveRecording = false,
      isAnalyticsMode = false,
      cityPolygons = null,
      cityBadges = [],
      onCityBadgePress,
      coveredStreets = null,
      uncoveredStreets = null,
      cityStreetsTileUrl = null,
      cityStreetsGen = 0,
      catSpawns = [],
      onCatSpawnPress,
      onMapPress,
      onCenterChange,
      centerCoord = [2.1686, 41.3874],
      initialZoom = 14.5,
    },
    ref,
  ) => {
    const cameraRef = useRef<CameraRef>(null);
    const fogRef = useRef<SkiaFogOverlayRef>(null);
    const previewDotRef = useRef<SkiaPreviewDotRef>(null);
    const instanceIdRef = useRef<string>(`map-${++nextMapInstanceId}`);
    const [isFocused, setIsFocused] = useState(true);
    const isFocusedRef = useRef(true);
    useFocusEffect(
      useCallback(() => {
        isFocusedRef.current = true;
        setIsFocused(true);
        return () => {
          isFocusedRef.current = false;
          setIsFocused(false);
        };
      }, []),
    );
    const mapTheme = useMobileStore((s) => s.mapTheme);
    const clearCompletedBlocks = useMobileStore((s) => s.clearCompletedBlocks);
    const citySyncVersion = useMobileStore((s) => s.citySyncVersion);
    const showActivityTracks = useMobileStore((s) => s.showActivityTracks);
    const stravaColor = useMobileStore((s) => s.stravaColor);
    const stravaOpacity = useMobileStore((s) => s.stravaOpacity);
    const sharedMapCamera = useMobileStore((s) => s.sharedMapCamera);
    const setSharedMapCamera = useMobileStore((s) => s.setSharedMapCamera);
    const lastKnownCenter = useMobileStore((s) => s.lastKnownCenter);
    const currentCityBoundary = useMobileStore((s) => s.currentCityBoundary);
    const setCurrentCityBoundary = useMobileStore((s) => s.setCurrentCityBoundary);
    const lastAppliedCamSeqRef = useRef<number>(sharedMapCamera?.seq ?? 0);
    const lastPublishedCamRef = useRef<{
      lng: number;
      lat: number;
      zoom: number;
      bearing: number;
    } | null>(null);
    const [stableInitialViewState] = useState(() =>
      sharedMapCamera
        ? {
            center: sharedMapCamera.center,
            zoom: sharedMapCamera.zoom,
            bearing: sharedMapCamera.bearing,
          }
        : { center: centerCoord, zoom: initialZoom },
    );
    const [mapSize, setMapSize] = useState<{ width: number; height: number }>({
      width: 0,
      height: 0,
    });
    const [fogSource, setFogSource] = useState<{ url: string; gen: number } | null>(null);
    const [trackSource, setTrackSource] = useState<{ url: string; gen: number } | null>(null);
    const [recoveredCityStreetsSource, setRecoveredCityStreetsSource] = useState<{
      forPropUrl: string;
      forPropGen: number;
      url: string;
      recoveryGen: number;
    } | null>(null);
    const useSkiaFog = fogEnabled && !isNativeFogTilesAvailable;

    const updateFogSource = useCallback((url: string | null) => {
      if (!url) return;
      setFogSource((prev) => (prev?.url === url ? prev : { url, gen: (prev?.gen ?? 0) + 1 }));
    }, []);

    const updateTrackSource = useCallback((url: string | null) => {
      if (!url) return;
      setTrackSource((prev) => (prev?.url === url ? prev : { url, gen: (prev?.gen ?? 0) + 1 }));
    }, []);

    const effectiveCityStreetsSource =
      recoveredCityStreetsSource &&
      recoveredCityStreetsSource.forPropUrl === cityStreetsTileUrl &&
      recoveredCityStreetsSource.forPropGen === cityStreetsGen
        ? {
            url: recoveredCityStreetsSource.url,
            idKey: `${cityStreetsGen}-r${recoveredCityStreetsSource.recoveryGen}`,
          }
        : cityStreetsTileUrl
          ? { url: cityStreetsTileUrl, idKey: `${cityStreetsGen}-r0` }
          : null;

    const refreshNativeTileSources = useCallback(async () => {
      if (!isNativeFogTilesAvailable) return;
      if (isAnalyticsMode) {
        if (cityStreetsTileUrl) {
          const freshCityUrl = await getCityStreetsTileUrlTemplate();
          if (freshCityUrl) {
            setRecoveredCityStreetsSource((prev) =>
              prev?.forPropUrl === cityStreetsTileUrl &&
              prev?.forPropGen === cityStreetsGen &&
              prev.url === freshCityUrl
                ? prev
                : {
                    forPropUrl: cityStreetsTileUrl,
                    forPropGen: cityStreetsGen,
                    url: freshCityUrl,
                    recoveryGen: (prev?.recoveryGen ?? 0) + 1,
                  },
            );
          }
        }
        return;
      }
      if (fogEnabled) {
        const freshFogUrl = await getFogTileUrlTemplate();
        updateFogSource(freshFogUrl);
      }
      if (showActivityTracks) {
        const freshTrackUrl = await getTrackTileUrlTemplate();
        updateTrackSource(freshTrackUrl);
      }
    }, [
      isAnalyticsMode,
      cityStreetsTileUrl,
      cityStreetsGen,
      fogEnabled,
      showActivityTracks,
      updateFogSource,
      updateTrackSource,
    ]);

    // Recover native loopback tile server if iOS suspended/reclaimed NWListener while backgrounded.
    useEffect(() => {
      if (!isNativeFogTilesAvailable) return;
      let cancelled = false;
      const unsubscribeRestart = subscribeTileServerRestarted(() => {
        if (!cancelled) {
          void refreshNativeTileSources().catch(() => {});
        }
      });
      const appStateSub = AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active') {
          void ensureTileServerHealthy()
            .then(() => {
              if (!cancelled) return refreshNativeTileSources();
              return undefined;
            })
            .catch(() => {});
        }
      });
      return () => {
        cancelled = true;
        unsubscribeRestart();
        appStateSub.remove();
      };
    }, [refreshNativeTileSources]);

    // Sync historical activities, clearCompletedBlocks, and track style to native iOS Swift Tile engine
    // in a single serialized pipeline so setTrackTileStyle / setFogClearCompletedBlocks never race ahead
    // of setFogActivities on mount and point <RasterSource> at an empty dataset.
    // IMPORTANT: Never overwrite the singleton native engine from tabs where both fog and tracks are off
    // (e.g. Analytics, which passes activities=[]), otherwise switching to Live wipes all previously cleared fog!
    useEffect(() => {
      if (!isNativeFogTilesAvailable || isAnalyticsMode || (!fogEnabled && !showActivityTracks)) {
        return;
      }
      let cancelled = false;
      const tracks = activities.map((a) => a.coordinates);
      void (async () => {
        const actUrl = await setFogActivities(tracks, activities);
        if (cancelled) return;

        if (fogEnabled) {
          const blocks = clearCompletedBlocks ? await loadAllCompletedBlocks().catch(() => []) : [];
          if (cancelled) return;
          const blocksUrl = (await setFogCompletedBlocks(blocks)) ?? actUrl;
          if (cancelled) return;
          const fogUrl = (await setFogClearCompletedBlocks(clearCompletedBlocks)) ?? blocksUrl;
          if (!cancelled) {
            updateFogSource(fogUrl);
          }
        }

        if (showActivityTracks) {
          const tUrl =
            (await setTrackTileStyle(stravaColor, stravaOpacity)) ??
            (await getTrackTileUrlTemplate());
          if (!cancelled) {
            updateTrackSource(tUrl);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [
      activities,
      fogEnabled,
      showActivityTracks,
      isAnalyticsMode,
      clearCompletedBlocks,
      citySyncVersion,
      stravaColor,
      stravaOpacity,
      updateFogSource,
      updateTrackSource,
    ]);

    // Sync live recording trail to native Fog Tile engine (merges on top of historical activities)
    const liveTrailLen = liveTrail.length;
    const lastLiveFogSyncRef = useRef<number>(0);
    const wasLiveRecordingRef = useRef<boolean>(false);
    useEffect(() => {
      if (!isNativeFogTilesAvailable || !fogEnabled || isAnalyticsMode) return;
      if (!isLiveRecording) {
        if (wasLiveRecordingRef.current) {
          wasLiveRecordingRef.current = false;
          void setFogLiveState([], null, []).then((url) => {
            updateFogSource(url);
          });
        }
        return;
      }
      wasLiveRecordingRef.current = true;
      if (liveTrailLen === 0) return;
      const now = Date.now();
      if (liveTrailLen > 1 && now - lastLiveFogSyncRef.current < 6000) return;
      lastLiveFogSyncRef.current = now;
      let cancelled = false;
      const trailCoords = liveTrail.map((p) => [p.lng, p.lat]);
      const last = liveTrail[liveTrail.length - 1];
      const posCoord = last ? [last.lng, last.lat] : null;
      void setFogLiveState(trailCoords, posCoord, []).then((url) => {
        if (!cancelled) {
          updateFogSource(url);
        }
      });
      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isLiveRecording, liveTrailLen, fogEnabled, isAnalyticsMode, updateFogSource]);
    const initialViewState = useMemo<MapViewState>(
      () => ({
        center: centerCoord,
        zoom: initialZoom,
        bearing: 0,
        pitch: 0,
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [],
    );

    useImperativeHandle(
      ref,
      () => ({
        setPreviewPosition: (pos) => {
          previewDotRef.current?.updatePosition(pos);
        },
        flyTo: (lat, lng, zoom = 16, duration = 500, easing = 'ease') => {
          if (!cameraRef.current) return;
          void cameraRef.current
            .setStop({
              center: [lng, lat],
              zoom,
              duration,
              easing,
            })
            .catch(() => {});
        },
        fitBounds: (coords) => {
          if (!cameraRef.current || coords.length === 0) return;
          let minLng = Infinity;
          let maxLng = -Infinity;
          let minLat = Infinity;
          let maxLat = -Infinity;
          for (const pt of coords) {
            if (pt.lng < minLng) minLng = pt.lng;
            if (pt.lng > maxLng) maxLng = pt.lng;
            if (pt.lat < minLat) minLat = pt.lat;
            if (pt.lat > maxLat) maxLat = pt.lat;
          }
          if (!Number.isFinite(minLng)) return;
          // Use symmetric padding and extend south bound instead of asymmetric camera padding,
          // so MapLibre's reported center stays at exact screen center (keeps preview dot 100% aligned).
          const lngSpan = Math.max(0.004, maxLng - minLng);
          const latSpan = Math.max(0.004, maxLat - minLat);
          const padLng = lngSpan * 0.14;
          const padNorth = latSpan * 0.18;
          const padSouth = latSpan * 0.42; // leaves room for the bottom dock/preview player
          cameraRef.current.fitBounds(
            [minLng - padLng, minLat - padSouth, maxLng + padLng, maxLat + padNorth],
            {
              padding: { top: 44, right: 44, bottom: 44, left: 44 },
              duration: 500,
            },
          );
        },
        snapToNorth: () => {
          if (!cameraRef.current) return;
          void cameraRef.current
            .setStop({ bearing: 0, duration: 350, easing: 'ease' })
            .catch(() => {});
        },
      }),
      [],
    );

    const activePadding: MapPadding | undefined = useMemo(
      () => (isLiveRecording ? { top: 280, bottom: 120, left: 0, right: 0 } : undefined),
      [isLiveRecording],
    );

    // Imperatively glide camera smoothly during Live recording (avoids declarative <Camera> prop thrashing
    // on unrelated parent re-renders like the 1-second elapsed timer)
    const wasFollowingLiveRef = useRef(false);
    const lastCamPosRef = useRef<{ lat: number; lng: number; bearing: number } | null>(null);
    useEffect(() => {
      if (!cameraRef.current) return;
      if (!isLiveRecording) {
        if (wasFollowingLiveRef.current) {
          wasFollowingLiveRef.current = false;
          lastCamPosRef.current = null;
          void cameraRef.current
            .setStop({
              pitch: 0,
              bearing: compassMode === 'north' ? 0 : undefined,
              duration: 450,
              easing: 'ease',
            })
            .catch(() => {});
        }
        return;
      }
      if (!livePosition) return;
      const headingCandidate =
        typeof deviceHeading === 'number' && deviceHeading >= 0
          ? deviceHeading
          : typeof livePosition.heading === 'number' && livePosition.heading >= 0
            ? livePosition.heading
            : (lastCamPosRef.current?.bearing ?? 0);
      const bearing = compassMode === 'heading' ? headingCandidate : 0;

      const prev = lastCamPosRef.current;
      if (prev) {
        const dLatM = (livePosition.lat - prev.lat) * 111320;
        const dLngM =
          (livePosition.lng - prev.lng) * 111320 * Math.cos((livePosition.lat * Math.PI) / 180);
        const movedM = Math.hypot(dLatM, dLngM);
        const bearingDiff = Math.abs(((bearing - prev.bearing + 540) % 360) - 180);
        if (movedM < 1.5 && bearingDiff < 4) return;
      }

      const isFirstLock = !wasFollowingLiveRef.current;
      wasFollowingLiveRef.current = true;
      lastCamPosRef.current = { lat: livePosition.lat, lng: livePosition.lng, bearing };

      void cameraRef.current
        .setStop({
          center: [livePosition.lng, livePosition.lat],
          zoom: 16,
          pitch: 45,
          bearing,
          duration: isFirstLock ? 600 : 1050,
          easing: isFirstLock ? 'ease' : 'linear',
        })
        .catch(() => {});
    }, [isLiveRecording, livePosition, compassMode, deviceHeading]);

    // When idle (not recording) and compassMode === 'heading', smoothly rotate map bearing with iPhone compass
    const lastHeadingCamRef = useRef<number | null>(null);
    useEffect(() => {
      if (!cameraRef.current || isLiveRecording) return;
      if (compassMode !== 'heading') {
        lastHeadingCamRef.current = null;
        return;
      }
      if (typeof deviceHeading !== 'number' || deviceHeading < 0) return;
      if (lastHeadingCamRef.current !== null) {
        const diff = Math.abs(((deviceHeading - lastHeadingCamRef.current + 540) % 360) - 180);
        if (diff < 2.5) return;
      }
      lastHeadingCamRef.current = deviceHeading;
      void cameraRef.current
        .setStop({ bearing: deviceHeading, duration: 220, easing: 'linear' })
        .catch(() => {});
    }, [compassMode, deviceHeading, isLiveRecording]);

    // Resolve the city boundary containing the user's GPS pin so it renders as a dashed outline over Fog of War
    const gpsLat = livePosition?.lat ?? (lastKnownCenter ? lastKnownCenter[1] : null);
    const gpsLng = livePosition?.lng ?? (lastKnownCenter ? lastKnownCenter[0] : null);
    useEffect(() => {
      if (!fogEnabled || isAnalyticsMode || gpsLat === null || gpsLng === null) return;
      if (
        currentCityBoundary?.geometry &&
        pointInGeometry(gpsLat, gpsLng, currentCityBoundary.geometry)
      ) {
        return;
      }
      const lookupKey = `${gpsLat.toFixed(3)},${gpsLng.toFixed(3)}`;
      if (cityBoundaryLookupInFlight || lookupKey === lastCityBoundaryLookupKey) return;
      cityBoundaryLookupInFlight = true;
      lastCityBoundaryLookupKey = lookupKey;

      let cancelled = false;
      void (async () => {
        try {
          // 1. Fast offline lookup from locally cached city boundaries
          const cached = await loadCachedCities().catch(() => []);
          for (const row of cached) {
            if (row.geometry && pointInGeometry(gpsLat, gpsLng, row.geometry)) {
              if (!cancelled) {
                setCurrentCityBoundary({ name: row.divisionName, geometry: row.geometry });
              }
              return;
            }
          }

          // 2. Fallback to edge-cached Overture city polygons (~120ms)
          const pad = 0.02;
          const res = await fetchWithApiFallback('/api/neighborhoods', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              bbox: [gpsLat - pad, gpsLng - pad, gpsLat + pad, gpsLng + pad],
              mode: 'cities',
            }),
          }).catch(() => null);
          if (!res || !res.ok || cancelled) return;
          const json = (await res.json()) as { features?: any[] };
          for (const feat of json.features || []) {
            const geom = feat?.geometry;
            if (
              geom &&
              (geom.type === 'Polygon' || geom.type === 'MultiPolygon') &&
              pointInGeometry(gpsLat, gpsLng, geom)
            ) {
              const name = String(feat.properties?.name || '').trim();
              if (!cancelled) {
                setCurrentCityBoundary({ name, geometry: geom });
              }
              return;
            }
          }
        } finally {
          cityBoundaryLookupInFlight = false;
        }
      })();

      return () => {
        cancelled = true;
      };
    }, [fogEnabled, isAnalyticsMode, gpsLat, gpsLng, currentCityBoundary, setCurrentCityBoundary]);

    const currentCityBoundaryGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
      if (!fogEnabled || isAnalyticsMode || !currentCityBoundary?.geometry) {
        return { type: 'FeatureCollection', features: [] };
      }
      return {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { name: currentCityBoundary.name },
            geometry: currentCityBoundary.geometry,
          },
        ],
      };
    }, [fogEnabled, isAnalyticsMode, currentCityBoundary]);

    // Sync camera to the shared map location whenever this tab gains focus (Record <-> Planner <-> Progress)
    useEffect(() => {
      if (!isFocused || isLiveRecording || !sharedMapCamera || !cameraRef.current) return;
      if (sharedMapCamera.sourceId === instanceIdRef.current) return;
      if (sharedMapCamera.seq === lastAppliedCamSeqRef.current) return;
      lastAppliedCamSeqRef.current = sharedMapCamera.seq;
      lastPublishedCamRef.current = {
        lng: sharedMapCamera.center[0],
        lat: sharedMapCamera.center[1],
        zoom: sharedMapCamera.zoom,
        bearing: sharedMapCamera.bearing,
      };
      void cameraRef.current
        .setStop({
          center: sharedMapCamera.center,
          zoom: sharedMapCamera.zoom,
          bearing: sharedMapCamera.bearing,
          duration: 0,
        })
        .catch(() => {});
    }, [isFocused, isLiveRecording, sharedMapCamera]);

    // Imperatively fly camera when focusTarget changes (e.g., Locate Me or generated route)
    useEffect(() => {
      if (!focusTarget || !cameraRef.current) return;
      void cameraRef.current
        .setStop({
          center: [focusTarget.lng, focusTarget.lat],
          zoom: focusTarget.zoom ?? 16,
          duration: 500,
          easing: 'ease',
        })
        .catch(() => {});
    }, [focusTarget]);

    // Apply mapTheme (Classic / Minimal / Dark / Fantasy) & filter noisy layers when Fog or Analytics is active.
    // Progress (isAnalyticsMode) intentionally keeps its own clean Classic map instead of sharing Record/Planner's layers config.
    const effectiveTheme = isAnalyticsMode ? 'classic' : mapTheme;
    const mapStyleObject = useMemo(() => {
      const hiddenIds = new Set<string>();
      if (
        effectiveTheme === 'minimal' ||
        (fogEnabled && !isAnalyticsMode && effectiveTheme !== 'fantasy')
      ) {
        ['landuse', 'park-lowzoom', 'landcover', 'building-flat'].forEach((id) =>
          hiddenIds.add(id),
        );
      }
      if (effectiveTheme === 'fantasy') {
        // Match Google Maps RPG Fantasy spec: hide buildings, urban areas, business corridors, and land parcels
        ['landuse', 'building-flat'].forEach((id) => hiddenIds.add(id));
      }
      if (isAnalyticsMode || fogEnabled) {
        hiddenIds.add('place-name');
      }

      return {
        ...CLASSIC_VECTOR_STYLE,
        layers: CLASSIC_VECTOR_STYLE.layers.map((layer) => {
          if (hiddenIds.has(layer.id)) {
            return { ...layer, layout: { ...(layer as any).layout, visibility: 'none' } };
          }
          if (effectiveTheme === 'classic') return layer;

          const paint = { ...(layer as any).paint };
          if (effectiveTheme === 'minimal') {
            if (layer.id === 'background') {
              paint['background-color'] = '#f8fafc';
            } else if (layer.id === 'water') {
              paint['fill-color'] = '#bae6fd';
            } else if (layer.id === 'waterway') {
              paint['line-color'] = '#bae6fd';
            } else if (layer.type === 'line') {
              paint['line-color'] = layer.id.includes('case')
                ? '#cbd5e1'
                : layer.id.includes('major')
                  ? '#e2e8f0'
                  : '#ffffff';
            } else if (layer.type === 'symbol') {
              paint['text-color'] = '#334155';
              paint['text-halo-color'] = '#ffffff';
            }
          } else if (effectiveTheme === 'dark') {
            if (layer.id === 'background') {
              paint['background-color'] = '#0f172a';
            } else if (layer.id === 'water') {
              paint['fill-color'] = '#082f49';
            } else if (layer.id === 'waterway') {
              paint['line-color'] = '#082f49';
            } else if (layer.type === 'line') {
              paint['line-color'] = layer.id.includes('case')
                ? '#1e293b'
                : layer.id.includes('major')
                  ? '#64748b'
                  : '#334155';
            } else if (layer.type === 'symbol') {
              paint['text-color'] = '#f1f5f9';
              paint['text-halo-color'] = '#0f172a';
            }
          } else if (effectiveTheme === 'fantasy') {
            if (layer.id === 'background') {
              // natural.land
              paint['background-color'] = '#99cc66';
            } else if (layer.id === 'park-lowzoom') {
              // natural.land.landCover.forest
              paint['fill-color'] = '#97d384';
              paint['fill-opacity'] = 1;
            } else if (layer.id === 'landcover') {
              paint['fill-color'] = [
                'match',
                ['get', 'class'],
                'wood',
                '#97d384', // forest
                ['grass', 'farmland', 'scrub'],
                '#addd95', // shrub
                'sand',
                '#ffe3af', // sand
                'ice',
                '#fdfefe', // ice
                'wetland',
                '#88c2aa',
                '#99cc66', // natural.land fallback
              ];
              paint['fill-opacity'] = 1;
            } else if (layer.id === 'water') {
              // natural.water
              paint['fill-color'] = '#5095d4';
              paint['fill-opacity'] = 1;
            } else if (layer.id === 'waterway') {
              paint['line-color'] = '#5095d4';
            } else if (layer.id === 'path') {
              // infrastructure.roadNetwork.noTraffic.trail.unpaved
              paint['line-color'] = '#a97a5c';
            } else if (layer.type === 'line') {
              // infrastructure.roadNetwork (#f5f5dc fill & stroke, road strokeOpacity: 0 -> seamless parchment roads)
              paint['line-color'] = '#f5f5dc';
            } else if (layer.id === 'water-name') {
              // natural.water.lake label
              paint['text-color'] = '#73def9';
              paint['text-halo-color'] = '#346ea3';
              paint['text-halo-width'] = 1.4;
            } else if (layer.id === 'road-name') {
              // infrastructure.roadNetwork.road label
              paint['text-color'] = '#4c5f76';
              paint['text-halo-color'] = '#ffffff';
              paint['text-halo-width'] = 1.8;
            } else if (layer.id === 'place-name') {
              // political.city visible, political.neighborhood hidden
              paint['text-color'] = '#4b3621';
              paint['text-halo-color'] = '#f5f5dc';
              paint['text-halo-width'] = 2;
              return {
                ...layer,
                filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village']]],
                paint,
              };
            }
          }
          return { ...layer, paint };
        }),
      };
    }, [fogEnabled, isAnalyticsMode, effectiveTheme]);

    const activityTracksGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
      // On iOS native, activity tracks render via 120Hz RasterSource tiles (/tracks/{z}/{x}/{y}.png)
      // with spatial viewport culling — never serialize 2,000+ routes as GeoJSON over the RN bridge!
      if (isNativeFogTilesAvailable || !showActivityTracks || activities.length === 0) {
        return { type: 'FeatureCollection', features: [] };
      }
      return {
        type: 'FeatureCollection',
        features: activities
          .filter((a) => a.coordinates.length >= 2)
          .map((a) => ({
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: a.coordinates,
            },
          })),
      };
    }, [showActivityTracks, activities]);

    const completedRouteGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
      if (completedRoute.length < 2) return { type: 'FeatureCollection', features: [] };
      return {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: completedRoute.map((p) => [p.lng, p.lat]),
            },
          },
        ],
      };
    }, [completedRoute]);

    const routeGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
      if (activeRoute.length < 2) return { type: 'FeatureCollection', features: [] };
      return {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: activeRoute.map((p) => [p.lng, p.lat]),
            },
          },
        ],
      };
    }, [activeRoute]);

    const liveTrailGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
      if (liveTrail.length === 0) return { type: 'FeatureCollection', features: [] };
      const coords: [number, number][] = liveTrail.map((p) => [p.lng, p.lat]);
      if (livePosition) {
        const last = coords[coords.length - 1];
        if (
          !last ||
          Math.abs(last[0] - livePosition.lng) > 1e-6 ||
          Math.abs(last[1] - livePosition.lat) > 1e-6
        ) {
          coords.push([livePosition.lng, livePosition.lat]);
        }
      }
      if (coords.length < 2) return { type: 'FeatureCollection', features: [] };
      return {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: coords,
            },
          },
        ],
      };
    }, [liveTrail, livePosition]);

    const routeArrowsGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
      if (activeRoute.length < 2) return { type: 'FeatureCollection', features: [] };
      const features: GeoJSON.Feature[] = [];
      const toRad = Math.PI / 180;
      let accM = 0;
      const stepM = 75;

      for (let i = 1; i < activeRoute.length; i++) {
        const a = activeRoute[i - 1];
        const b = activeRoute[i];
        const dLat = (b.lat - a.lat) * 111320;
        const dLng = (b.lng - a.lng) * 111320 * Math.cos(a.lat * toRad);
        const segM = Math.hypot(dLat, dLng);
        if (segM < 1) continue;

        const bearing = ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360;
        accM += segM;
        if (accM >= stepM) {
          accM = 0;
          features.push({
            type: 'Feature',
            properties: { bearing },
            geometry: {
              type: 'Point',
              coordinates: [(a.lng + b.lng) * 0.5, (a.lat + b.lat) * 0.5],
            },
          });
        }
      }
      return { type: 'FeatureCollection', features };
    }, [activeRoute]);

    const routeEndsGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
      if (activeRoute.length < 2 || routeWaypoints.length >= 2) {
        return { type: 'FeatureCollection', features: [] };
      }
      const start = activeRoute[0];
      const end = activeRoute[activeRoute.length - 1];
      return {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { label: 'S', color: '#16a34a' },
            geometry: { type: 'Point', coordinates: [start.lng, start.lat] },
          },
          {
            type: 'Feature',
            properties: { label: 'F', color: '#ef4444' },
            geometry: { type: 'Point', coordinates: [end.lng, end.lat] },
          },
        ],
      };
    }, [activeRoute, routeWaypoints.length]);

    const drawnGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
      const features: GeoJSON.Feature[] = [];
      if (drawnPolygon.length >= 3) {
        const ring = [
          ...drawnPolygon.map((p) => [p.lng, p.lat]),
          [drawnPolygon[0].lng, drawnPolygon[0].lat],
        ];
        features.push({
          type: 'Feature',
          properties: { kind: 'poly' },
          geometry: { type: 'Polygon', coordinates: [ring] },
        });
      } else if (drawnPolygon.length === 2) {
        features.push({
          type: 'Feature',
          properties: { kind: 'line' },
          geometry: {
            type: 'LineString',
            coordinates: drawnPolygon.map((p) => [p.lng, p.lat]),
          },
        });
      }
      for (const pt of drawnPolygon) {
        features.push({
          type: 'Feature',
          properties: { kind: 'vertex' },
          geometry: { type: 'Point', coordinates: [pt.lng, pt.lat] },
        });
      }
      return { type: 'FeatureCollection', features };
    }, [drawnPolygon]);

    const destinationGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
      if (!destinationPoint) return { type: 'FeatureCollection', features: [] };
      return {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'Point',
              coordinates: [destinationPoint.lng, destinationPoint.lat],
            },
          },
        ],
      };
    }, [destinationPoint]);

    const gapFillGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
      if (!gapFill) return { type: 'FeatureCollection', features: [] };
      const { center, targetKm } = gapFill;
      const presetsKm = [8, 5, 2];
      const features: GeoJSON.Feature[] = [];

      for (const loopKm of presetsKm) {
        const rKm = loopKmToRadiusKm(loopKm);
        features.push({
          type: 'Feature',
          properties: { selected: loopKm === targetKm, label: `~${loopKm} km` },
          geometry: { type: 'Polygon', coordinates: [createCircleRing(center, rKm)] },
        });
      }

      if (!presetsKm.includes(targetKm)) {
        features.push({
          type: 'Feature',
          properties: { selected: true, label: `~${targetKm} km` },
          geometry: {
            type: 'Polygon',
            coordinates: [createCircleRing(center, loopKmToRadiusKm(targetKm))],
          },
        });
      }

      features.push({
        type: 'Feature',
        properties: { kind: 'center' },
        geometry: { type: 'Point', coordinates: [center.lng, center.lat] },
      });

      return { type: 'FeatureCollection', features };
    }, [gapFill]);

    const lastReportedBearingRef = useRef<number>(0);
    const handleViewportEvent = (event: any, isFinal: boolean) => {
      const { center, zoom: z, bearing, pitch } = event.nativeEvent || {};
      if (Array.isArray(center) && center.length >= 2 && typeof z === 'number') {
        const nextBearing = typeof bearing === 'number' ? bearing : 0;
        const nextState: MapViewState = {
          center: [center[0], center[1]],
          zoom: z,
          bearing: nextBearing,
          pitch: typeof pitch === 'number' ? pitch : 0,
        };
        fogRef.current?.updateViewState(nextState);
        previewDotRef.current?.updateViewState(nextState);
        if (
          onBearingChange &&
          (isFinal || Math.abs(nextBearing - lastReportedBearingRef.current) >= 1)
        ) {
          lastReportedBearingRef.current = nextBearing;
          onBearingChange(nextBearing);
        }
        if (isFinal && onCenterChange) {
          onCenterChange({ lng: center[0], lat: center[1] });
        }
        if (isFinal && isFocusedRef.current) {
          const prev = lastPublishedCamRef.current;
          const moved =
            !prev ||
            Math.abs(center[0] - prev.lng) > 0.00004 ||
            Math.abs(center[1] - prev.lat) > 0.00004 ||
            Math.abs(z - prev.zoom) > 0.05 ||
            Math.abs(nextBearing - prev.bearing) > 1;
          if (moved) {
            lastPublishedCamRef.current = {
              lng: center[0],
              lat: center[1],
              zoom: z,
              bearing: nextBearing,
            };
            setSharedMapCamera({
              center: [center[0], center[1]],
              zoom: z,
              bearing: nextBearing,
              sourceId: instanceIdRef.current,
            });
          }
        }
      }
    };

    return (
      <View
        style={styles.container}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          if (width > 0 && height > 0) {
            setMapSize({ width, height });
          }
        }}
      >
        <Map
          style={styles.map}
          mapStyle={mapStyleObject as unknown as StyleSpecification}
          logo={false}
          attribution={true}
          onRegionIsChanging={(e) => handleViewportEvent(e, false)}
          onRegionDidChange={(e) => handleViewportEvent(e, true)}
          onPress={(event) => {
            const coords = event.nativeEvent?.lngLat;
            if (Array.isArray(coords) && coords.length >= 2 && onMapPress) {
              onMapPress({ lng: coords[0], lat: coords[1] });
            }
          }}
        >
          <Camera
            ref={cameraRef}
            initialViewState={stableInitialViewState}
            padding={activePadding}
          />

          <Images images={MAP_SPRITE_IMAGES} />

          {cityPolygons && (
            <GeoJSONSource id="analytics-cities" data={cityPolygons}>
              <Layer
                id="analytics-cities-fill"
                type="fill"
                paint={{ 'fill-color': ['get', 'color'], 'fill-opacity': 0.14 }}
              />
              <Layer
                id="analytics-cities-line"
                type="line"
                paint={{ 'line-color': ['get', 'color'], 'line-width': 2.5 }}
              />
            </GeoJSONSource>
          )}

          {cityBadges.map((b) => (
            <Marker key={b.id} id={`badge-${b.id}`} lngLat={b.coord} anchor="center">
              <Pressable
                onPress={() => onCityBadgePress?.(b.id)}
                style={[styles.cityBadge, { backgroundColor: b.color }]}
              >
                <Text style={styles.cityBadgeText}>{b.label}</Text>
              </Pressable>
            </Marker>
          ))}

          {routeWaypoints.map((pt, idx) => {
            const label = String.fromCharCode(65 + (idx % 26));
            const isStart = idx === 0;
            const isFinal = idx === routeWaypoints.length - 1 && routeWaypoints.length > 1;
            const bgColor = isStart ? '#4a6b46' : isFinal ? '#ea580c' : '#1c1917';
            return (
              <Marker
                key={`wp-${idx}-${pt.lat.toFixed(5)}-${pt.lng.toFixed(5)}`}
                id={`route-waypoint-${idx}`}
                lngLat={[pt.lng, pt.lat]}
                anchor="center"
              >
                <View style={[styles.waypointPin, { backgroundColor: bgColor }]}>
                  <Text style={styles.waypointPinText}>{label}</Text>
                </View>
              </Marker>
            );
          })}

          {isAnalyticsMode && isNativeFogTilesAvailable && effectiveCityStreetsSource && (
            <RasterSource
              key={`city-streets-${effectiveCityStreetsSource.idKey}`}
              id={`city-streets-${effectiveCityStreetsSource.idKey}`}
              tiles={[effectiveCityStreetsSource.url]}
              tileSize={256}
              minzoom={0}
              maxzoom={16}
            >
              <Layer
                id={`city-streets-layer-${effectiveCityStreetsSource.idKey}`}
                type="raster"
                beforeId="water-name"
              />
            </RasterSource>
          )}

          {!isNativeFogTilesAvailable && uncoveredStreets && (
            <GeoJSONSource id="analytics-uncovered" data={uncoveredStreets}>
              <Layer
                id="analytics-uncovered-line"
                type="line"
                paint={{ 'line-color': '#94a3b8', 'line-width': 1.8, 'line-opacity': 0.8 }}
              />
            </GeoJSONSource>
          )}

          {!isNativeFogTilesAvailable && coveredStreets && (
            <GeoJSONSource id="analytics-covered" data={coveredStreets}>
              <Layer
                id="analytics-covered-line"
                type="line"
                paint={{ 'line-color': '#16a34a', 'line-width': 3.2, 'line-opacity': 0.95 }}
              />
            </GeoJSONSource>
          )}

          {showActivityTracks && !isAnalyticsMode && (
            <GeoJSONSource id="activity-tracks" data={activityTracksGeoJson}>
              <Layer
                id="activity-tracks-line"
                type="line"
                beforeId="water-name"
                paint={{
                  'line-color': stravaColor,
                  'line-width': 3,
                  'line-opacity': stravaOpacity,
                }}
                layout={{
                  'line-cap': 'round',
                  'line-join': 'round',
                }}
              />
            </GeoJSONSource>
          )}

          {showActivityTracks && !isAnalyticsMode && isNativeFogTilesAvailable && trackSource && (
            <RasterSource
              key={`track-tiles-${trackSource.gen}`}
              id={`track-tiles-${trackSource.gen}`}
              tiles={[trackSource.url]}
              tileSize={256}
              minzoom={0}
              maxzoom={16}
            >
              <Layer
                id={`track-tiles-layer-${trackSource.gen}`}
                type="raster"
                beforeId="water-name"
                paint={{
                  'raster-opacity': 1,
                  'raster-fade-duration': 0,
                }}
              />
            </RasterSource>
          )}

          {fogEnabled && isNativeFogTilesAvailable && fogSource && (
            <RasterSource
              key={`fog-tiles-${fogSource.gen}`}
              id={`fog-tiles-${fogSource.gen}`}
              tiles={[fogSource.url]}
              tileSize={256}
              minzoom={0}
              maxzoom={16}
            >
              <Layer
                id={`fog-tiles-layer-${fogSource.gen}`}
                type="raster"
                beforeId="water-name"
                paint={{
                  'raster-opacity': 1,
                  'raster-fade-duration': 0,
                }}
              />
            </RasterSource>
          )}

          <GeoJSONSource id="fog-current-city" data={currentCityBoundaryGeoJson}>
            <Layer
              id="fog-current-city-halo"
              type="line"
              paint={{
                'line-color': '#0f172a',
                'line-width': 4.2,
                'line-opacity': 0.45,
              }}
            />
            <Layer
              id="fog-current-city-dash"
              type="line"
              paint={{
                'line-color': '#f8fafc',
                'line-width': 2.2,
                'line-opacity': 0.92,
                'line-dasharray': [4, 3],
              }}
            />
          </GeoJSONSource>

          {!useSkiaFog && (
            <GeoJSONSource id="gapfill-rings" data={gapFillGeoJson}>
              <Layer
                id="gapfill-rings-fill"
                type="fill"
                filter={[
                  'all',
                  ['==', ['geometry-type'], 'Polygon'],
                  ['==', ['get', 'selected'], true],
                ]}
                paint={{ 'fill-color': '#4ade80', 'fill-opacity': 0.12 }}
              />
              <Layer
                id="gapfill-rings-other"
                type="line"
                filter={[
                  'all',
                  ['==', ['geometry-type'], 'Polygon'],
                  ['==', ['get', 'selected'], false],
                ]}
                paint={{
                  'line-color': '#e2e8f0',
                  'line-width': 1.8,
                  'line-opacity': 0.78,
                  'line-dasharray': [4, 4],
                }}
              />
              <Layer
                id="gapfill-rings-selected-shadow"
                type="line"
                filter={[
                  'all',
                  ['==', ['geometry-type'], 'Polygon'],
                  ['==', ['get', 'selected'], true],
                ]}
                paint={{
                  'line-color': '#0f172a',
                  'line-width': 7.5,
                  'line-opacity': 0.5,
                }}
              />
              <Layer
                id="gapfill-rings-selected-casing"
                type="line"
                filter={[
                  'all',
                  ['==', ['geometry-type'], 'Polygon'],
                  ['==', ['get', 'selected'], true],
                ]}
                paint={{
                  'line-color': '#ffffff',
                  'line-width': 5,
                  'line-opacity': 0.96,
                }}
              />
              <Layer
                id="gapfill-rings-selected"
                type="line"
                filter={[
                  'all',
                  ['==', ['geometry-type'], 'Polygon'],
                  ['==', ['get', 'selected'], true],
                ]}
                paint={{
                  'line-color': '#22c55e',
                  'line-width': 3,
                }}
              />
              <Layer
                id="gapfill-center-pin"
                type="circle"
                filter={['==', ['geometry-type'], 'Point']}
                paint={{
                  'circle-radius': 8,
                  'circle-color': '#10b981',
                  'circle-stroke-width': 3,
                  'circle-stroke-color': '#ffffff',
                }}
              />
            </GeoJSONSource>
          )}

          {!useSkiaFog && (
            <GeoJSONSource id="drawn-area" data={drawnGeoJson}>
              <Layer
                id="drawn-area-fill"
                type="fill"
                filter={['==', ['geometry-type'], 'Polygon']}
                paint={{ 'fill-color': '#4a6b46', 'fill-opacity': 0.18 }}
              />
              <Layer
                id="drawn-area-line"
                type="line"
                filter={[
                  'any',
                  ['==', ['geometry-type'], 'Polygon'],
                  ['==', ['geometry-type'], 'LineString'],
                ]}
                paint={{ 'line-color': '#4a6b46', 'line-width': 3 }}
              />
              <Layer
                id="drawn-area-vertices"
                type="circle"
                filter={['==', ['geometry-type'], 'Point']}
                paint={{
                  'circle-radius': 6,
                  'circle-color': '#ffffff',
                  'circle-stroke-width': 2.5,
                  'circle-stroke-color': '#4a6b46',
                }}
              />
            </GeoJSONSource>
          )}

          {!useSkiaFog && (
            <GeoJSONSource id="completed-route" data={completedRouteGeoJson}>
              <Layer
                id="completed-route-line"
                type="line"
                paint={{
                  'line-color': '#86efac',
                  'line-width': 5,
                  'line-opacity': 0.65,
                }}
                layout={{
                  'line-cap': 'round',
                  'line-join': 'round',
                }}
              />
            </GeoJSONSource>
          )}

          {!useSkiaFog && (
            <GeoJSONSource id="live-trail" data={liveTrailGeoJson}>
              <Layer
                id="live-trail-casing"
                type="line"
                paint={{
                  'line-color': '#ffffff',
                  'line-width': [
                    'interpolate',
                    ['exponential', 1.6],
                    ['zoom'],
                    12,
                    6,
                    15,
                    8.5,
                    18,
                    12,
                  ],
                  'line-opacity': 0.92,
                }}
                layout={{
                  'line-cap': 'round',
                  'line-join': 'round',
                }}
              />
              <Layer
                id="live-trail-line"
                type="line"
                paint={{
                  'line-color': '#16a34a',
                  'line-width': [
                    'interpolate',
                    ['exponential', 1.6],
                    ['zoom'],
                    12,
                    3.5,
                    15,
                    5,
                    18,
                    7.5,
                  ],
                  'line-opacity': 0.98,
                }}
                layout={{
                  'line-cap': 'round',
                  'line-join': 'round',
                }}
              />
            </GeoJSONSource>
          )}

          {!useSkiaFog && (
            <GeoJSONSource id="active-route" data={routeGeoJson}>
              <Layer
                id="active-route-casing"
                type="line"
                paint={{
                  'line-color': '#ffffff',
                  'line-width': isLiveRecording
                    ? ['interpolate', ['exponential', 1.6], ['zoom'], 12, 8, 15, 16, 17, 26, 19, 38]
                    : [
                        'interpolate',
                        ['exponential', 1.6],
                        ['zoom'],
                        12,
                        7,
                        15,
                        11,
                        17,
                        16,
                        19,
                        24,
                      ],
                  'line-opacity': 0.95,
                }}
                layout={{
                  'line-cap': 'round',
                  'line-join': 'round',
                }}
              />
              <Layer
                id="active-route-line"
                type="line"
                paint={{
                  'line-color': '#2563eb',
                  'line-width': isLiveRecording
                    ? ['interpolate', ['exponential', 1.6], ['zoom'], 12, 5, 15, 11, 17, 19, 19, 28]
                    : [
                        'interpolate',
                        ['exponential', 1.6],
                        ['zoom'],
                        12,
                        4.5,
                        15,
                        7.5,
                        17,
                        11,
                        19,
                        17,
                      ],
                }}
                layout={{
                  'line-cap': 'round',
                  'line-join': 'round',
                }}
              />
            </GeoJSONSource>
          )}

          {!useSkiaFog && (
            <GeoJSONSource id="active-route-arrows" data={routeArrowsGeoJson}>
              <Layer
                id="active-route-arrows-symbol"
                type="symbol"
                layout={{
                  'text-field': '▲',
                  'text-font': ['Noto Sans Bold'],
                  'text-size': isLiveRecording ? 15 : 12,
                  'text-rotate': ['get', 'bearing'],
                  'text-rotation-alignment': 'map',
                  'text-allow-overlap': true,
                  'text-ignore-placement': true,
                }}
                paint={{
                  'text-color': '#ffffff',
                  'text-halo-color': '#1d4ed8',
                  'text-halo-width': 1.5,
                }}
              />
            </GeoJSONSource>
          )}

          {!useSkiaFog && (
            <GeoJSONSource id="active-route-ends" data={routeEndsGeoJson}>
              <Layer
                id="active-route-ends-circle"
                type="circle"
                paint={{
                  'circle-radius': 10,
                  'circle-color': ['get', 'color'],
                  'circle-stroke-width': 2.5,
                  'circle-stroke-color': '#ffffff',
                }}
              />
              <Layer
                id="active-route-ends-label"
                type="symbol"
                layout={{
                  'text-field': ['get', 'label'],
                  'text-font': ['Noto Sans Bold'],
                  'text-size': 10,
                  'text-allow-overlap': true,
                  'text-ignore-placement': true,
                }}
                paint={{
                  'text-color': '#ffffff',
                }}
              />
            </GeoJSONSource>
          )}

          {!useSkiaFog && (
            <GeoJSONSource id="nav-dest" data={destinationGeoJson}>
              <Layer
                id="nav-dest-dot"
                type="circle"
                paint={{
                  'circle-radius': 9,
                  'circle-color': '#ef4444',
                  'circle-stroke-width': 3,
                  'circle-stroke-color': '#ffffff',
                }}
              />
            </GeoJSONSource>
          )}

          {!useSkiaFog && (
            <LiveUserLayer
              livePosition={livePosition}
              deviceHeading={deviceHeading}
              isLiveRecording={isLiveRecording}
              hasActiveRoute={activeRoute.length >= 2}
            />
          )}

          {/* Daily Cappuccino & Limoncello mystery markers — always rendered on top of Fog of War */}
          {catSpawns
            .filter((s) => !s.discovered)
            .map((spawn) => {
              const isRare = spawn.catId === 'limoncello';
              return (
                <Marker key={spawn.id} id={spawn.id} lngLat={[spawn.lng, spawn.lat]}>
                  <Pressable
                    onPress={() => onCatSpawnPress?.(spawn)}
                    style={[
                      styles.catMarkerOuter,
                      isRare ? styles.catMarkerOuterRare : styles.catMarkerOuterDaily,
                    ]}
                    hitSlop={8}
                  >
                    <View
                      style={[
                        styles.catMarkerInner,
                        isRare ? styles.catMarkerInnerRare : styles.catMarkerInnerDaily,
                      ]}
                    >
                      <Ionicons
                        name={isRare ? 'sparkles' : 'paw'}
                        size={15}
                        color={isRare ? '#1c1917' : '#ffffff'}
                      />
                    </View>
                  </Pressable>
                </Marker>
              );
            })}
        </Map>

        {!isNativeFogTilesAvailable && (
          <SkiaFogOverlay
            ref={fogRef}
            visible={fogEnabled}
            width={mapSize.width}
            height={mapSize.height}
            initialViewState={initialViewState}
            padding={activePadding}
            activities={activities}
            liveTrail={liveTrail}
            livePosition={livePosition}
            activeRoute={activeRoute}
            completedRoute={completedRoute}
            drawnPolygon={drawnPolygon}
            destinationPoint={destinationPoint}
            isLiveRecording={isLiveRecording}
            gapFill={gapFill}
          />
        )}

        <SkiaPreviewDot
          ref={previewDotRef}
          width={mapSize.width}
          height={mapSize.height}
          initialViewState={initialViewState}
          padding={activePadding}
        />
      </View>
    );
  },
);

const styles = StyleSheet.create({
  container: { flex: 1 },
  map: { flex: 1 },
  cityBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: '#ffffff',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 4,
  },
  cityBadgeText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '800',
  },
  waypointPin: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2.5,
    borderColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  waypointPinText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '800',
  },
  catMarkerOuter: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  catMarkerOuterDaily: {
    backgroundColor: 'rgba(180, 83, 9, 0.28)',
  },
  catMarkerOuterRare: {
    backgroundColor: 'rgba(251, 191, 36, 0.36)',
  },
  catMarkerInner: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  catMarkerInnerDaily: {
    backgroundColor: '#b45309',
  },
  catMarkerInnerRare: {
    backgroundColor: '#fbbf24',
  },
});
