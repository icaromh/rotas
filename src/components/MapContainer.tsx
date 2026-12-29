import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

maplibregl.setWorkerUrl(maplibreWorkerUrl);
import { useTranslation } from 'react-i18next';
import { AlertModal } from './AlertModal';
import { useAppStore } from '../store/useAppStore';
import { buildCumulativeDistances, slicePathAtDistance } from '../utils/routeTimeline';
import { extractTurnWaypoints } from '../utils/gpxExport';
import { useLiveExplore } from '../hooks/useLiveExplore';
import {
  ENABLE_EXPERIMENTAL_MAP_THEMES,
  getEffectiveMapTheme,
  getPixelExplorerSvg,
} from '../utils/mapThemes';
import { getMapLibreStyle, is3DVectorTheme } from '../map/styles';
import { MapLibreFogLayer } from '../map/MapLibreFogLayer';
import {
  buildPlanningGraph,
  buildPlanningNetworkFC,
  buildScanBeamFC,
  createProbeRunners,
  stepProbeRunners,
} from '../utils/planningAnimation';
import { computeActivitySignature, resolveCompletedStreets } from '../utils/streetCompletion';

const MAX_AREA_KM2 = 4;
const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

export interface PolygonAction {
  type: 'undo' | 'finish' | 'cancel' | 'clear';
  nonce: number;
}

interface LatLng {
  lat: number;
  lng: number;
}

interface Props {
  onPolygonDrawn: (bounds: LatLng[], neighborhoodName: string | null) => void;
  onPolygonDeleted: () => void;
  setGlobalLoader: (loading: boolean, title?: string, sub?: string) => void;
  currentPolylineData: LatLng[];
  timelineDistanceKm: number | null;
  isSharedView: boolean;
  isDoneMode: boolean;
  stravaPaths?: any;
  showStravaPaths?: boolean;
  gapFillCenter?: LatLng | null;
  gapFillRadiusKm?: number;
  onGapFillCenterChange?: (pos: LatLng) => void;
  isDrawingPolygon?: boolean;
  onDrawingStateChange?: (drawing: boolean) => void;
  polygonAction?: PolygonAction | null;
  onDraftVertexCountChange?: (count: number) => void;
  isPlanning?: boolean;
  planningPolygon?: LatLng[] | null;
  planningRoads?: any | null;
  navigateStart?: LatLng | null;
  navigateEnd?: LatLng | null;
  isNavigateActive?: boolean;
  onNavigatePointPicked?: (pos: LatLng) => void;
  locateButtonClassName?: string;
}

function polygonAreaKm2(pts: LatLng[]): number {
  if (pts.length < 3) return 0;
  let avgLat = 0;
  for (const p of pts) avgLat += p.lat;
  avgLat /= pts.length;
  const kmLat = 111.32;
  const kmLng = 111.32 * Math.cos((avgLat * Math.PI) / 180);
  let area = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    area += pts[j].lng * kmLng * (pts[i].lat * kmLat) - pts[i].lng * kmLng * (pts[j].lat * kmLat);
  }
  return Math.abs(area) / 2;
}

function loopToRadiusKm(loopKm: number): number {
  return Math.max(0.18, Math.min(1.1, Math.sqrt(loopKm) * 0.22));
}

function createCircleRing(center: LatLng, radiusKm: number, steps = 64): [number, number][] {
  const latDeg = radiusKm / 111.32;
  const lngDeg = radiusKm / (111.32 * Math.cos((center.lat * Math.PI) / 180));
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    ring.push([center.lng + Math.cos(angle) * lngDeg, center.lat + Math.sin(angle) * latDeg]);
  }
  return ring;
}

function pointsToLineFC(pts: LatLng[]): GeoJSON.FeatureCollection {
  if (pts.length < 2) return EMPTY_FC;
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: pts.map((p) => [p.lng, p.lat]),
        },
      },
    ],
  };
}

function buildPolygonFC(
  draft: LatLng[],
  closed: LatLng[] | null,
  isDrawing: boolean,
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  const active = closed && closed.length >= 3 ? closed : isDrawing ? draft : [];

  if (active.length >= 3) {
    const ring = [...active.map((p) => [p.lng, p.lat]), [active[0].lng, active[0].lat]];
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: ring },
    });
  } else if (active.length === 2) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: active.map((p) => [p.lng, p.lat]) },
    });
  }

  if (isDrawing) {
    draft.forEach((p, idx) => {
      features.push({
        type: 'Feature',
        properties: { canClose: idx === 0 && draft.length >= 3 },
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
      });
    });
  }

  return { type: 'FeatureCollection', features };
}

function setGeoJSONSource(map: maplibregl.Map, id: string, data: GeoJSON.FeatureCollection): void {
  const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (src) src.setData(data);
}

function getNavigationArrowSvg(): string {
  return `<svg width="40" height="40" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 3px 6px rgba(15,23,42,0.42))">
    <path d="M18 4L30 29L18 23.5L6 29L18 4Z" fill="#2563eb" stroke="#ffffff" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>
  </svg>`;
}

function computeBearingDeg(from: LatLng, to: LatLng): number {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function getLiveNavPadding(map: maplibregl.Map): maplibregl.PaddingOptions {
  const h = map.getCanvas().clientHeight || window.innerHeight || 800;
  return {
    top: Math.round(h * 0.46),
    bottom: 130,
    left: 0,
    right: 0,
  };
}

/**
 * Registers a crisp right-pointing directional chevron image in MapLibre for route-flow arrows.
 */
function ensureRouteArrowImage(map: maplibregl.Map): void {
  if (map.hasImage('route-arrow')) return;
  const size = 28;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, size, size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Dark subtle halo for contrast over any route color
  ctx.beginPath();
  ctx.moveTo(9, 6);
  ctx.lineTo(19, 14);
  ctx.lineTo(9, 22);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.lineWidth = 6;
  ctx.stroke();

  // Crisp white directional chevron
  ctx.beginPath();
  ctx.moveTo(9, 6);
  ctx.lineTo(19, 14);
  ctx.lineTo(9, 22);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3.2;
  ctx.stroke();

  const imgData = ctx.getImageData(0, 0, size, size);
  map.addImage('route-arrow', imgData, { pixelRatio: 2 });
}

export const MapContainer: React.FC<Props> = ({
  onPolygonDrawn,
  onPolygonDeleted,
  currentPolylineData,
  timelineDistanceKm,
  isSharedView,
  isDoneMode,
  stravaPaths,
  showStravaPaths,
  gapFillCenter = null,
  gapFillRadiusKm = 2,
  onGapFillCenterChange,
  isDrawingPolygon = false,
  onDrawingStateChange,
  polygonAction = null,
  onDraftVertexCountChange,
  isPlanning = false,
  planningPolygon = null,
  planningRoads = null,
  navigateStart = null,
  navigateEnd = null,
  isNavigateActive = false,
  onNavigatePointPicked,
  locateButtonClassName,
}) => {
  const { t } = useTranslation();
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<maplibregl.Map | null>(null);
  const styleLoadedRef = useRef(false);

  const [isAlertOpen, setIsAlertOpen] = useState(false);
  const [alertMessage, setAlertMessage] = useState('');
  const [is3D, setIs3D] = useState(() =>
    is3DVectorTheme(getEffectiveMapTheme(useAppStore.getState().mapTheme)),
  );
  const [isFollowingLive, setIsFollowingLive] = useState(true);
  const isFollowingLiveRef = useRef(true);
  const livePositionRef = useRef<LatLng | null>(null);

  const stravaOpacity = useAppStore((state) => state.stravaOpacity);
  const stravaColor = useAppStore((state) => state.stravaColor);
  const fogMode = useAppStore((state) => state.fogMode);
  const rawMapTheme = useAppStore((state) => state.mapTheme);
  const mapTheme = getEffectiveMapTheme(rawMapTheme);
  const sportMode = useAppStore((state) => state.sportMode);
  const liveExplore = useAppStore((state) => state.liveExplore);
  const { position: livePosition, trail: liveTrail } = useLiveExplore(liveExplore);

  // Latest-state refs for event handlers and style.load re-hydration
  const currentThemeRef = useRef(mapTheme);
  const sportModeRef = useRef(sportMode);
  const fogModeRef = useRef(fogMode);
  const showStravaRef = useRef(Boolean(showStravaPaths));
  const stravaPathsRef = useRef(stravaPaths);
  const stravaColorRef = useRef(stravaColor);
  const stravaOpacityRef = useRef(stravaOpacity);
  const liveExploreRef = useRef(liveExplore);
  const liveTrailRef = useRef(liveTrail);
  const polylineRef = useRef(currentPolylineData);
  const timelineDistRef = useRef(timelineDistanceKm);
  const isSharedRef = useRef(isSharedView);
  const isDoneRef = useRef(isDoneMode);
  const gapFillCenterRef = useRef(gapFillCenter);
  const gapFillRadiusRef = useRef(gapFillRadiusKm);
  const isDrawingRef = useRef(isDrawingPolygon);

  const onPolygonDrawnRef = useRef(onPolygonDrawn);
  const onPolygonDeletedRef = useRef(onPolygonDeleted);
  const onGapFillCenterChangeRef = useRef(onGapFillCenterChange);
  const onDrawingStateChangeRef = useRef(onDrawingStateChange);
  const onDraftVertexCountChangeRef = useRef(onDraftVertexCountChange);
  const isNavigateActiveRef = useRef(isNavigateActive);
  const onNavigatePointPickedRef = useRef(onNavigatePointPicked);

  useEffect(() => {
    isFollowingLiveRef.current = isFollowingLive;
    sportModeRef.current = sportMode;
    fogModeRef.current = fogMode;
    showStravaRef.current = Boolean(showStravaPaths);
    stravaPathsRef.current = stravaPaths;
    stravaColorRef.current = stravaColor;
    stravaOpacityRef.current = stravaOpacity;
    liveExploreRef.current = liveExplore;
    liveTrailRef.current = liveTrail;
    polylineRef.current = currentPolylineData;
    timelineDistRef.current = timelineDistanceKm;
    isSharedRef.current = isSharedView;
    isDoneRef.current = isDoneMode;
    gapFillCenterRef.current = gapFillCenter;
    gapFillRadiusRef.current = gapFillRadiusKm;
    isDrawingRef.current = isDrawingPolygon;
    onPolygonDrawnRef.current = onPolygonDrawn;
    onPolygonDeletedRef.current = onPolygonDeleted;
    onGapFillCenterChangeRef.current = onGapFillCenterChange;
    onDrawingStateChangeRef.current = onDrawingStateChange;
    onDraftVertexCountChangeRef.current = onDraftVertexCountChange;
    isNavigateActiveRef.current = isNavigateActive;
    onNavigatePointPickedRef.current = onNavigatePointPicked;
  });

  const draftVerticesRef = useRef<LatLng[]>([]);
  const closedPolygonRef = useRef<LatLng[] | null>(null);
  const cumulativeKmRef = useRef<number[]>([]);
  const fogLayerRef = useRef<MapLibreFogLayer | null>(null);
  const completedStreetsRef = useRef<GeoJSON.FeatureCollection | null>(null);
  const completedStreetsSigRef = useRef<string>('');
  const streetResolveAbortRef = useRef<{ cancelled: boolean } | null>(null);
  const timelineMarkerRef = useRef<maplibregl.Marker | null>(null);
  const liveMarkerRef = useRef<maplibregl.Marker | null>(null);
  const locateMarkerRef = useRef<maplibregl.Marker | null>(null);
  const gapFillMarkersRef = useRef<maplibregl.Marker[]>([]);
  const navMarkersRef = useRef<maplibregl.Marker[]>([]);
  const routeCueMarkersRef = useRef<maplibregl.Marker[]>([]);
  const hasCenteredLiveRef = useRef(false);

  const syncDrawSource = useCallback((map: maplibregl.Map) => {
    setGeoJSONSource(
      map,
      'draw-polygon',
      buildPolygonFC(draftVerticesRef.current, closedPolygonRef.current, isDrawingRef.current),
    );
  }, []);

  const getHybridFogData = useCallback((): GeoJSON.FeatureCollection => {
    const rawFeatures = Array.isArray(stravaPathsRef.current?.features)
      ? stravaPathsRef.current.features
      : [];
    const matchedFeatures =
      completedStreetsRef.current &&
      completedStreetsRef.current.features.length > 0 &&
      completedStreetsSigRef.current === computeActivitySignature(stravaPathsRef.current)
        ? completedStreetsRef.current.features
        : [];

    if (matchedFeatures.length === 0) {
      return rawFeatures.length > 0 ? stravaPathsRef.current : EMPTY_FC;
    }
    return {
      type: 'FeatureCollection',
      features: [...rawFeatures, ...matchedFeatures],
    };
  }, []);

  const syncStravaLayer = useCallback((map: maplibregl.Map) => {
    const visible =
      showStravaRef.current && !fogModeRef.current && stravaPathsRef.current?.features;
    setGeoJSONSource(map, 'strava-paths', visible ? stravaPathsRef.current : EMPTY_FC);
    if (map.getLayer('strava-paths-line')) {
      const isPreviewingRoute =
        (isDoneRef.current || isSharedRef.current) && polylineRef.current.length > 0;
      map.setPaintProperty('strava-paths-line', 'line-color', stravaColorRef.current);
      map.setPaintProperty(
        'strava-paths-line',
        'line-opacity',
        isPreviewingRoute
          ? Math.min(stravaOpacityRef.current * 0.2, 0.14)
          : stravaOpacityRef.current,
      );
      map.setPaintProperty('strava-paths-line', 'line-width', isPreviewingRoute ? 2 : 3);
      map.setPaintProperty('strava-paths-line', 'line-blur', isPreviewingRoute ? 1.5 : 0);
    }
  }, []);

  const syncFogLayer = useCallback(
    (map: maplibregl.Map) => {
      const FOG_HIDDEN_LAYERS = [
        'landuse',
        'park-lowzoom',
        'landcover',
        'building-flat',
        'building-3d',
        'cycleway-case',
        'cycleway',
        'rail',
        'water-edge',
      ];
      const shouldShowFog = fogModeRef.current && (showStravaRef.current || liveExploreRef.current);

      // Simplify basemap to clean streets + labels when Fog of War is active
      for (const layerId of FOG_HIDDEN_LAYERS) {
        if (map.getLayer(layerId)) {
          map.setLayoutProperty(layerId, 'visibility', shouldShowFog ? 'none' : 'visible');
        }
      }

      if (!shouldShowFog) {
        if (map.getLayer('rotas-gpu-fog')) {
          map.removeLayer('rotas-gpu-fog');
        }
        return;
      }

      const mode = currentThemeRef.current === 'pixel' ? 'pixel' : 'clouds';
      if (!fogLayerRef.current) {
        fogLayerRef.current = new MapLibreFogLayer(mode);
      } else {
        fogLayerRef.current.setMode(mode);
      }

      fogLayerRef.current.setData(
        getHybridFogData(),
        liveExploreRef.current ? liveTrailRef.current : [],
      );

      if (!map.getLayer('rotas-gpu-fog')) {
        const beforeId = ['water-name', 'road-name', 'place-name', 'draw-polygon-fill'].find((id) =>
          map.getLayer(id),
        );
        map.addLayer(fogLayerRef.current, beforeId);
      }
    },
    [getHybridFogData],
  );

  const refreshCompletedStreets = useCallback(
    (map: maplibregl.Map) => {
      const paths = stravaPathsRef.current;
      if (!paths?.features?.length || (!showStravaRef.current && !fogModeRef.current)) {
        return;
      }
      if (map.getZoom() < 11.5) return;

      const sig = computeActivitySignature(paths);
      if (completedStreetsSigRef.current !== sig) {
        completedStreetsRef.current = null;
        completedStreetsSigRef.current = sig;
      }

      if (streetResolveAbortRef.current) {
        streetResolveAbortRef.current.cancelled = true;
      }
      const signal = { cancelled: false };
      streetResolveAbortRef.current = signal;

      const b = map.getBounds();
      const padLat = (b.getNorth() - b.getSouth()) * 0.25;
      const padLng = (b.getEast() - b.getWest()) * 0.25;
      const viewportBbox: [number, number, number, number] = [
        b.getSouth() - padLat,
        b.getWest() - padLng,
        b.getNorth() + padLat,
        b.getEast() + padLng,
      ];

      void resolveCompletedStreets(paths, viewportBbox, signal).then((fc) => {
        if (signal.cancelled || !styleLoadedRef.current) return;
        completedStreetsRef.current = fc;
        completedStreetsSigRef.current = sig;
        syncStravaLayer(map);
        syncFogLayer(map);
      });
    },
    [syncFogLayer, syncStravaLayer],
  );

  const syncRouteAndTimeline = useCallback((map: maplibregl.Map) => {
    const pts = polylineRef.current;
    const distKm = timelineDistRef.current;
    const shared = isSharedRef.current;
    const theme = currentThemeRef.current;

    if (timelineMarkerRef.current) {
      timelineMarkerRef.current.remove();
      timelineMarkerRef.current = null;
    }
    for (const m of routeCueMarkersRef.current) m.remove();
    routeCueMarkersRef.current = [];

    if (pts.length === 0) {
      setGeoJSONSource(map, 'route-base', EMPTY_FC);
      setGeoJSONSource(map, 'route-remaining', EMPTY_FC);
      setGeoJSONSource(map, 'route-traveled', EMPTY_FC);
      setGeoJSONSource(map, 'route-turn-cues', EMPTY_FC);
      return;
    }

    setGeoJSONSource(map, 'route-base', pointsToLineFC(pts));

    // Extract Start/Finish + turn-by-turn cues for visual navigation guidance
    const cues = extractTurnWaypoints(pts);
    const turnFeatures: GeoJSON.Feature[] = [];
    for (const cue of cues) {
      if (cue.type === 'Start') {
        const el = document.createElement('div');
        el.title = cue.desc;
        el.style.cssText =
          'width:22px;height:22px;border-radius:999px;background:#16a34a;color:#ffffff;font-size:10px;font-weight:900;display:flex;align-items:center;justify-content:center;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.3);';
        el.textContent = '▶';
        routeCueMarkersRef.current.push(
          new maplibregl.Marker({ element: el, anchor: 'center' })
            .setLngLat([cue.lng, cue.lat])
            .addTo(map),
        );
      } else if (cue.type === 'Finish') {
        const startPt = pts[0];
        const endPt = pts[pts.length - 1];
        const sameSpot =
          Math.abs(startPt.lat - endPt.lat) < 0.00015 &&
          Math.abs(startPt.lng - endPt.lng) < 0.00015;
        if (!sameSpot) {
          const el = document.createElement('div');
          el.title = cue.desc;
          el.style.cssText =
            'width:22px;height:22px;border-radius:999px;background:#0f172a;color:#ffffff;font-size:11px;font-weight:900;display:flex;align-items:center;justify-content:center;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.3);';
          el.textContent = '⚑';
          routeCueMarkersRef.current.push(
            new maplibregl.Marker({ element: el, anchor: 'center' })
              .setLngLat([cue.lng, cue.lat])
              .addTo(map),
          );
        }
      } else {
        turnFeatures.push({
          type: 'Feature',
          properties: { name: cue.name, desc: cue.desc },
          geometry: { type: 'Point', coordinates: [cue.lng, cue.lat] },
        });
      }
    }
    setGeoJSONSource(map, 'route-turn-cues', { type: 'FeatureCollection', features: turnFeatures });
    if (map.getLayer('route-base-line')) {
      const baseColor = shared ? '#10b981' : theme === 'pixel' ? '#22c58b' : '#ef4444';
      map.setPaintProperty('route-base-line', 'line-color', baseColor);
      map.setPaintProperty('route-base-line', 'line-width', shared ? 6 : 4);
      map.setPaintProperty('route-base-line', 'line-opacity', distKm === null ? 0.88 : 0);
    }

    if (distKm === null) {
      setGeoJSONSource(map, 'route-remaining', EMPTY_FC);
      setGeoJSONSource(map, 'route-traveled', EMPTY_FC);
      return;
    }

    const slice = slicePathAtDistance(pts, cumulativeKmRef.current, distKm);
    setGeoJSONSource(map, 'route-remaining', pointsToLineFC(slice.remainingPath));
    setGeoJSONSource(map, 'route-traveled', pointsToLineFC(slice.traveledPath));

    if (map.getLayer('route-remaining-line')) {
      const isLiveNav = liveExploreRef.current && shared;
      map.setPaintProperty(
        'route-remaining-line',
        'line-color',
        isLiveNav ? '#16a34a' : theme === 'pixel' ? '#6ee7b7' : '#fb7185',
      );
      map.setPaintProperty('route-remaining-line', 'line-width', isLiveNav ? 6 : 4);
      map.setPaintProperty('route-remaining-line', 'line-opacity', isLiveNav ? 0.96 : 0.78);
    }
    if (map.getLayer('route-traveled-line')) {
      const isLiveNav = liveExploreRef.current && shared;
      map.setPaintProperty(
        'route-traveled-line',
        'line-color',
        isLiveNav ? '#64748b' : theme === 'pixel' ? '#059669' : '#991b1b',
      );
      map.setPaintProperty('route-traveled-line', 'line-width', isLiveNav ? 4 : 5);
      map.setPaintProperty('route-traveled-line', 'line-opacity', isLiveNav ? 0.45 : 1);
    }

    if (slice.currentPosition && !liveExploreRef.current) {
      const el = document.createElement('div');
      if (theme === 'pixel') {
        el.innerHTML = getPixelExplorerSvg(sportModeRef.current);
        timelineMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([slice.currentPosition.lng, slice.currentPosition.lat])
          .addTo(map);
      } else {
        el.style.cssText =
          'width:14px;height:14px;border-radius:999px;background:#991b1b;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.35);';
        timelineMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([slice.currentPosition.lng, slice.currentPosition.lat])
          .addTo(map);
      }
    }
  }, []);

  const syncGapFillRings = useCallback((map: maplibregl.Map, fit = false) => {
    for (const m of gapFillMarkersRef.current) m.remove();
    gapFillMarkersRef.current = [];

    const center = gapFillCenterRef.current;
    const radiusKm = gapFillRadiusRef.current;
    if (!center) {
      setGeoJSONSource(map, 'gapfill-rings', EMPTY_FC);
      return;
    }

    const presetsKm = [8, 5, 2];
    const features: GeoJSON.Feature[] = [];

    for (const loopKm of presetsKm) {
      const rKm = loopToRadiusKm(loopKm);
      const isSelected = loopKm === radiusKm;
      const ring = createCircleRing(center, rKm);
      features.push({
        type: 'Feature',
        properties: { selected: isSelected },
        geometry: { type: 'Polygon', coordinates: [ring] },
      });

      const northLat = center.lat + rKm / 111.32;
      const badge = document.createElement('div');
      badge.style.cssText = `display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;border-radius:999px;padding:2px 8px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.28);pointer-events:none;${
        isSelected
          ? 'background:#10b981;color:#ffffff;border:2px solid #ffffff;'
          : 'background:rgba(15,23,42,0.85);color:#ffffff;border:1.5px solid rgba(255,255,255,0.75);'
      }`;
      badge.textContent = `~${loopKm} km`;
      gapFillMarkersRef.current.push(
        new maplibregl.Marker({ element: badge, anchor: 'center' })
          .setLngLat([center.lng, northLat])
          .addTo(map),
      );
    }

    if (!presetsKm.includes(radiusKm)) {
      const ring = createCircleRing(center, loopToRadiusKm(radiusKm));
      features.push({
        type: 'Feature',
        properties: { selected: true },
        geometry: { type: 'Polygon', coordinates: [ring] },
      });
    }

    setGeoJSONSource(map, 'gapfill-rings', { type: 'FeatureCollection', features });

    const pin = document.createElement('div');
    pin.style.cssText =
      'width:18px;height:18px;border-radius:999px;background:#10b981;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.4);pointer-events:none;';
    gapFillMarkersRef.current.push(
      new maplibregl.Marker({ element: pin, anchor: 'center' })
        .setLngLat([center.lng, center.lat])
        .addTo(map),
    );

    if (fit) {
      const activeRing = createCircleRing(center, loopToRadiusKm(radiusKm));
      const bounds = new maplibregl.LngLatBounds();
      for (const pt of activeRing) bounds.extend(pt);
      map.fitBounds(bounds, {
        padding: { top: 40, left: 40, right: 40, bottom: 180 },
        maxZoom: 15,
        duration: 400,
      });
    }
  }, []);

  const ensureOverlayLayers = useCallback(
    (map: maplibregl.Map) => {
      const addSourceIfMissing = (id: string) => {
        if (!map.getSource(id)) {
          map.addSource(id, { type: 'geojson', data: EMPTY_FC });
        }
      };

      addSourceIfMissing('strava-paths');
      if (!map.getLayer('strava-paths-line')) {
        map.addLayer({
          id: 'strava-paths-line',
          type: 'line',
          source: 'strava-paths',
          filter: ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': stravaColorRef.current,
            'line-width': 3,
            'line-opacity': stravaOpacityRef.current,
          },
        });
      }

      addSourceIfMissing('draw-polygon');
      if (!map.getLayer('draw-polygon-fill')) {
        map.addLayer({
          id: 'draw-polygon-fill',
          type: 'fill',
          source: 'draw-polygon',
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { 'fill-color': '#1f2937', 'fill-opacity': 0.18 },
        });
      }
      if (!map.getLayer('draw-polygon-line')) {
        map.addLayer({
          id: 'draw-polygon-line',
          type: 'line',
          source: 'draw-polygon',
          filter: ['==', ['geometry-type'], 'LineString'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#1f2937', 'line-width': 2.5, 'line-dasharray': [4, 3] },
        });
      }
      if (!map.getLayer('draw-polygon-vertices')) {
        map.addLayer({
          id: 'draw-polygon-vertices',
          type: 'circle',
          source: 'draw-polygon',
          filter: ['==', ['geometry-type'], 'Point'],
          paint: {
            'circle-radius': ['case', ['boolean', ['get', 'canClose'], false], 7, 5],
            'circle-color': ['case', ['boolean', ['get', 'canClose'], false], '#4a6b46', '#ffffff'],
            'circle-stroke-color': '#1f2937',
            'circle-stroke-width': 2,
          },
        });
      }

      addSourceIfMissing('gapfill-rings');
      if (!map.getLayer('gapfill-rings-fill')) {
        map.addLayer({
          id: 'gapfill-rings-fill',
          type: 'fill',
          source: 'gapfill-rings',
          paint: {
            'fill-color': '#10b981',
            'fill-opacity': ['case', ['boolean', ['get', 'selected'], false], 0.14, 0],
          },
        });
      }
      if (!map.getLayer('gapfill-rings-line-dashed-case')) {
        map.addLayer({
          id: 'gapfill-rings-line-dashed-case',
          type: 'line',
          source: 'gapfill-rings',
          filter: ['!', ['boolean', ['get', 'selected'], false]],
          paint: {
            'line-color': 'rgba(15, 23, 42, 0.55)',
            'line-width': 3.5,
            'line-dasharray': [3, 3],
          },
        });
      }
      if (!map.getLayer('gapfill-rings-line-dashed')) {
        map.addLayer({
          id: 'gapfill-rings-line-dashed',
          type: 'line',
          source: 'gapfill-rings',
          filter: ['!', ['boolean', ['get', 'selected'], false]],
          paint: {
            'line-color': '#ffffff',
            'line-width': 2,
            'line-opacity': 0.92,
            'line-dasharray': [4, 4],
          },
        });
      }
      if (!map.getLayer('gapfill-rings-line-solid-case')) {
        map.addLayer({
          id: 'gapfill-rings-line-solid-case',
          type: 'line',
          source: 'gapfill-rings',
          filter: ['boolean', ['get', 'selected'], false],
          paint: {
            'line-color': '#ffffff',
            'line-width': 6,
            'line-opacity': 0.92,
          },
        });
      }
      if (!map.getLayer('gapfill-rings-line-solid')) {
        map.addLayer({
          id: 'gapfill-rings-line-solid',
          type: 'line',
          source: 'gapfill-rings',
          filter: ['boolean', ['get', 'selected'], false],
          paint: { 'line-color': '#10b981', 'line-width': 3.5 },
        });
      }

      addSourceIfMissing('route-base');
      addSourceIfMissing('planning-scan');
      if (!map.getLayer('planning-scan-fill')) {
        map.addLayer({
          id: 'planning-scan-fill',
          type: 'fill',
          source: 'planning-scan',
          filter: ['==', ['get', 'kind'], 'area'],
          paint: { 'fill-color': '#10b981', 'fill-opacity': 0.14 },
        });
      }
      if (!map.getLayer('planning-scan-beam')) {
        map.addLayer({
          id: 'planning-scan-beam',
          type: 'line',
          source: 'planning-scan',
          filter: ['==', ['get', 'kind'], 'beam'],
          layout: { 'line-cap': 'round' },
          paint: {
            'line-color': '#34d399',
            'line-width': 6,
            'line-blur': 4,
            'line-opacity': 0.85,
          },
        });
      }

      addSourceIfMissing('planning-network');
      if (!map.getLayer('planning-network-line')) {
        map.addLayer({
          id: 'planning-network-line',
          type: 'line',
          source: 'planning-network',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#10b981', 'line-width': 2.2, 'line-opacity': 0.35 },
        });
      }

      addSourceIfMissing('planning-probes');
      if (!map.getLayer('planning-probes-glow')) {
        map.addLayer({
          id: 'planning-probes-glow',
          type: 'line',
          source: 'planning-probes',
          filter: ['==', ['get', 'kind'], 'trail'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#34d399',
            'line-width': 9,
            'line-blur': 5,
            'line-opacity': 0.65,
          },
        });
      }
      if (!map.getLayer('planning-probes-core')) {
        map.addLayer({
          id: 'planning-probes-core',
          type: 'line',
          source: 'planning-probes',
          filter: ['==', ['get', 'kind'], 'trail'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#ecfdf5', 'line-width': 3, 'line-opacity': 0.95 },
        });
      }
      if (!map.getLayer('planning-probes-heads')) {
        map.addLayer({
          id: 'planning-probes-heads',
          type: 'circle',
          source: 'planning-probes',
          filter: ['==', ['get', 'kind'], 'head'],
          paint: {
            'circle-radius': 5,
            'circle-color': '#fef08a',
            'circle-stroke-color': '#059669',
            'circle-stroke-width': 2,
          },
        });
      }

      if (!map.getLayer('route-base-line')) {
        map.addLayer({
          id: 'route-base-line',
          type: 'line',
          source: 'route-base',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#ef4444', 'line-width': 4, 'line-opacity': 0.88 },
        });
      }

      addSourceIfMissing('route-remaining');
      if (!map.getLayer('route-remaining-line')) {
        map.addLayer({
          id: 'route-remaining-line',
          type: 'line',
          source: 'route-remaining',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#fb7185', 'line-width': 4, 'line-opacity': 0.78 },
        });
      }

      addSourceIfMissing('route-traveled');
      if (!map.getLayer('route-traveled-line')) {
        map.addLayer({
          id: 'route-traveled-line',
          type: 'line',
          source: 'route-traveled',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#991b1b', 'line-width': 5, 'line-opacity': 1 },
        });
      }

      ensureRouteArrowImage(map);
      if (!map.getLayer('route-direction-arrows')) {
        map.addLayer({
          id: 'route-direction-arrows',
          type: 'symbol',
          source: 'route-base',
          layout: {
            'symbol-placement': 'line',
            'symbol-spacing': 75,
            'icon-image': 'route-arrow',
            'icon-size': 0.85,
            'icon-rotation-alignment': 'map',
            'icon-pitch-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: { 'icon-opacity': 0.95 },
        });
      }

      addSourceIfMissing('route-turn-cues');
      if (!map.getLayer('route-turn-cues-dots')) {
        map.addLayer({
          id: 'route-turn-cues-dots',
          type: 'circle',
          source: 'route-turn-cues',
          minzoom: 14.5,
          paint: {
            'circle-radius': 4,
            'circle-color': '#ffffff',
            'circle-stroke-color': '#1e293b',
            'circle-stroke-width': 2,
          },
        });
      }

      syncStravaLayer(map);
      syncFogLayer(map);
      refreshCompletedStreets(map);
      syncDrawSource(map);
      syncGapFillRings(map, false);
      syncRouteAndTimeline(map);
    },
    [
      refreshCompletedStreets,
      syncDrawSource,
      syncFogLayer,
      syncGapFillRings,
      syncRouteAndTimeline,
      syncStravaLayer,
    ],
  );

  const commitDraftPolygon = useCallback(() => {
    const map = mapInstance.current;
    const pts = [...draftVerticesRef.current];
    if (pts.length < 3) return;

    const areaKm2 = polygonAreaKm2(pts);
    draftVerticesRef.current = [];
    onDraftVertexCountChangeRef.current?.(0);
    onDrawingStateChangeRef.current?.(false);

    if (areaKm2 > MAX_AREA_KM2) {
      closedPolygonRef.current = null;
      if (map && styleLoadedRef.current) syncDrawSource(map);
      setAlertMessage(
        t('map.polygonTooLarge', { areaKm2: areaKm2.toFixed(2), maxArea: MAX_AREA_KM2 }),
      );
      setIsAlertOpen(true);
      return;
    }

    closedPolygonRef.current = pts;
    if (map && styleLoadedRef.current) syncDrawSource(map);
    onPolygonDrawnRef.current(pts, null);
  }, [syncDrawSource, t]);

  // Initialize MapLibre GL map
  useEffect(() => {
    if (!mapRef.current || mapInstance.current) return;

    const initialTheme = getEffectiveMapTheme(useAppStore.getState().mapTheme);
    const map = new maplibregl.Map({
      container: mapRef.current,
      style: getMapLibreStyle(initialTheme),
      center: [2.1686, 41.3874],
      zoom: 15.5,
      pitch: is3DVectorTheme(initialTheme) ? 48 : 0,
      maxPitch: 65,
      attributionControl: { compact: true },
    });

    mapInstance.current = map;
    (window as any).map = map;

    const onStyleReady = () => {
      styleLoadedRef.current = true;
      ensureOverlayLayers(map);
    };

    map.on('load', onStyleReady);
    map.on('style.load', onStyleReady);

    map.on('pitchend', () => {
      setIs3D(map.getPitch() > 5);
    });

    map.on('moveend', () => {
      if (styleLoadedRef.current) {
        refreshCompletedStreets(map);
      }
    });

    map.on('dragstart', () => {
      if (liveExploreRef.current && isFollowingLiveRef.current) {
        isFollowingLiveRef.current = false;
        setIsFollowingLive(false);
      }
    });

    map.on('click', (e: maplibregl.MapMouseEvent) => {
      if (isDrawingRef.current) {
        const draft = draftVerticesRef.current;
        if (draft.length >= 3) {
          const firstPx = map.project([draft[0].lng, draft[0].lat]);
          const dist = Math.hypot(e.point.x - firstPx.x, e.point.y - firstPx.y);
          if (dist <= 16) {
            commitDraftPolygon();
            return;
          }
        }
        const next = [...draft, { lat: e.lngLat.lat, lng: e.lngLat.lng }];
        draftVerticesRef.current = next;
        onDraftVertexCountChangeRef.current?.(next.length);
        if (styleLoadedRef.current) syncDrawSource(map);
        return;
      }

      if (gapFillCenterRef.current && onGapFillCenterChangeRef.current) {
        onGapFillCenterChangeRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng });
        return;
      }

      if (isNavigateActiveRef.current && onNavigatePointPickedRef.current) {
        onNavigatePointPickedRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      }
    });

    map.on('dblclick', (e: maplibregl.MapMouseEvent) => {
      if (isDrawingRef.current && draftVerticesRef.current.length >= 3) {
        e.preventDefault();
        commitDraftPolygon();
      }
    });

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && isDrawingRef.current) {
        draftVerticesRef.current = [];
        onDraftVertexCountChangeRef.current?.(0);
        onDrawingStateChangeRef.current?.(false);
        if (styleLoadedRef.current) syncDrawSource(map);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (streetResolveAbortRef.current) {
        streetResolveAbortRef.current.cancelled = true;
      }
      styleLoadedRef.current = false;
      map.remove();
      mapInstance.current = null;
      if ((window as any).map === map) delete (window as any).map;
    };
  }, [commitDraftPolygon, ensureOverlayLayers, refreshCompletedStreets, syncDrawSource]);

  // Switch MapLibre style & 3D pitch when mapTheme changes
  useEffect(() => {
    const map = mapInstance.current;
    if (!map || mapTheme === currentThemeRef.current) return;

    currentThemeRef.current = mapTheme;
    styleLoadedRef.current = false;
    const next3D = is3DVectorTheme(mapTheme);
    setIs3D(next3D);

    map.setStyle(getMapLibreStyle(mapTheme));
    map.easeTo({ pitch: next3D ? 48 : 0, duration: 450 });
  }, [mapTheme]);

  // Cursor feedback during polygon draw, gap-fill, or A->B navigation placement
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;
    map.getCanvas().style.cursor =
      isDrawingPolygon || gapFillCenter || isNavigateActive ? 'crosshair' : '';
    if (styleLoadedRef.current) syncDrawSource(map);
  }, [isDrawingPolygon, gapFillCenter, isNavigateActive, syncDrawSource]);

  // Handle toolbar polygon actions (undo, finish, cancel, clear)
  useEffect(() => {
    if (!polygonAction) return;
    const map = mapInstance.current;

    if (polygonAction.type === 'undo') {
      if (draftVerticesRef.current.length > 0) {
        const next = draftVerticesRef.current.slice(0, -1);
        draftVerticesRef.current = next;
        onDraftVertexCountChangeRef.current?.(next.length);
        if (map && styleLoadedRef.current) syncDrawSource(map);
      }
    } else if (polygonAction.type === 'finish') {
      commitDraftPolygon();
    } else if (polygonAction.type === 'cancel') {
      draftVerticesRef.current = [];
      onDraftVertexCountChangeRef.current?.(0);
      onDrawingStateChangeRef.current?.(false);
      if (map && styleLoadedRef.current) syncDrawSource(map);
    } else if (polygonAction.type === 'clear') {
      draftVerticesRef.current = [];
      closedPolygonRef.current = null;
      onDraftVertexCountChangeRef.current?.(0);
      if (map && styleLoadedRef.current) syncDrawSource(map);
      onPolygonDeletedRef.current();
    }
  }, [polygonAction, commitDraftPolygon, syncDrawSource]);

  // Clear drawn polygon & route when exiting Done mode
  useEffect(() => {
    if (!isDoneMode && !isSharedView) {
      closedPolygonRef.current = null;
      draftVerticesRef.current = [];
      const map = mapInstance.current;
      if (map && styleLoadedRef.current) {
        syncDrawSource(map);
        syncRouteAndTimeline(map);
      }
    }
  }, [isDoneMode, isSharedView, syncDrawSource, syncRouteAndTimeline]);

  // Fit bounds & update route polyline when currentPolylineData changes
  useEffect(() => {
    cumulativeKmRef.current = buildCumulativeDistances(currentPolylineData);
    const map = mapInstance.current;
    if (!map) return;

    if (styleLoadedRef.current) {
      syncRouteAndTimeline(map);
    }

    if (currentPolylineData.length > 0) {
      const bounds = new maplibregl.LngLatBounds();
      for (const p of currentPolylineData) bounds.extend([p.lng, p.lat]);

      const isMobile = window.innerWidth < 768;
      const padding =
        isDoneMode || isSharedView
          ? isMobile
            ? { top: 40, left: 32, right: 32, bottom: 130 }
            : { top: 50, left: 370, right: 50, bottom: 50 }
          : { top: 50, left: 50, right: 50, bottom: 50 };

      map.fitBounds(bounds, { padding, duration: 500 });
    }
  }, [currentPolylineData, isSharedView, isDoneMode, syncRouteAndTimeline]);

  // Update timeline layers & explorer marker
  useEffect(() => {
    const map = mapInstance.current;
    if (map && styleLoadedRef.current) {
      syncRouteAndTimeline(map);
    }
  }, [timelineDistanceKm, currentPolylineData, mapTheme, sportMode, syncRouteAndTimeline]);

  // Update Strava overlay & WebGL2 GPU Fog (auto-dims past paths during route preview)
  useEffect(() => {
    const map = mapInstance.current;
    if (map && styleLoadedRef.current) {
      syncStravaLayer(map);
      syncFogLayer(map);
      refreshCompletedStreets(map);
    }
  }, [
    stravaPaths,
    showStravaPaths,
    fogMode,
    stravaColor,
    stravaOpacity,
    mapTheme,
    isDoneMode,
    isSharedView,
    currentPolylineData,
    syncStravaLayer,
    syncFogLayer,
    refreshCompletedStreets,
  ]);

  // Sync live GPS trail into fog, blue navigation arrow, 45° tilt & lower-third follow camera
  useEffect(() => {
    const map = mapInstance.current;
    livePositionRef.current = livePosition;
    if (!map) return;

    if (styleLoadedRef.current) {
      syncFogLayer(map);
    }

    if (liveMarkerRef.current) {
      liveMarkerRef.current.remove();
      liveMarkerRef.current = null;
    }

    if (!liveExplore) {
      if (hasCenteredLiveRef.current) {
        map.easeTo({
          pitch: is3DVectorTheme(mapTheme) ? 48 : 0,
          bearing: 0,
          padding: { top: 0, bottom: 0, left: 0, right: 0 },
          duration: 450,
        });
      }
      hasCenteredLiveRef.current = false;
      isFollowingLiveRef.current = true;
      queueMicrotask(() => setIsFollowingLive(true));
      return;
    }

    if (!livePosition) return;

    // Derive heading from GPS sensor or last two recorded trail points
    let heading: number | null =
      typeof livePosition.heading === 'number' && Number.isFinite(livePosition.heading)
        ? livePosition.heading
        : null;
    if (heading === null && liveTrail.length >= 2) {
      const prev = liveTrail[liveTrail.length - 2];
      const curr = liveTrail[liveTrail.length - 1];
      if (Math.hypot(curr.lat - prev.lat, curr.lng - prev.lng) > 0.00002) {
        heading = computeBearingDeg(prev, curr);
      }
    }

    const isNavigatingRoute = polylineRef.current.length >= 2;
    const el = document.createElement('div');
    if (mapTheme === 'pixel') {
      el.innerHTML = getPixelExplorerSvg(sportMode);
      liveMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([livePosition.lng, livePosition.lat])
        .addTo(map);
    } else if (isNavigatingRoute) {
      el.innerHTML = getNavigationArrowSvg();
      liveMarkerRef.current = new maplibregl.Marker({
        element: el,
        anchor: 'center',
        rotationAlignment: 'map',
        pitchAlignment: 'map',
      })
        .setLngLat([livePosition.lng, livePosition.lat])
        .setRotation(heading ?? map.getBearing())
        .addTo(map);
    } else {
      el.style.cssText =
        'width:18px;height:18px;border-radius:999px;background:#2563eb;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(37,99,235,0.55);';
      liveMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([livePosition.lng, livePosition.lat])
        .addTo(map);
    }

    const navPadding = getLiveNavPadding(map);
    if (!hasCenteredLiveRef.current) {
      hasCenteredLiveRef.current = true;
      isFollowingLiveRef.current = true;
      setIsFollowingLive(true);
      map.flyTo({
        center: [livePosition.lng, livePosition.lat],
        zoom: Math.max(map.getZoom(), 17),
        pitch: 45,
        ...(heading !== null ? { bearing: heading } : {}),
        padding: navPadding,
        duration: 650,
      });
    } else if (isFollowingLiveRef.current) {
      map.easeTo({
        center: [livePosition.lng, livePosition.lat],
        pitch: 45,
        ...(heading !== null ? { bearing: heading } : {}),
        padding: navPadding,
        duration: 500,
      });
    }
  }, [liveExplore, livePosition, liveTrail, mapTheme, sportMode, syncFogLayer]);

  // Render Start (A) and Destination (B) markers during A->B Explore Navigation
  useEffect(() => {
    const map = mapInstance.current;
    for (const m of navMarkersRef.current) m.remove();
    navMarkersRef.current = [];
    if (!map || !isNavigateActive) return;

    const makeBadge = (label: string, bg: string) => {
      const el = document.createElement('div');
      el.style.cssText = `width:26px;height:26px;border-radius:999px;background:${bg};color:#ffffff;font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2.5px solid #ffffff;box-shadow:0 3px 8px rgba(0,0,0,0.3);pointer-events:none;`;
      el.textContent = label;
      return el;
    };

    if (navigateStart) {
      navMarkersRef.current.push(
        new maplibregl.Marker({ element: makeBadge('A', '#4a6b46'), anchor: 'center' })
          .setLngLat([navigateStart.lng, navigateStart.lat])
          .addTo(map),
      );
    }
    if (navigateEnd) {
      navMarkersRef.current.push(
        new maplibregl.Marker({ element: makeBadge('B', '#e11d48'), anchor: 'center' })
          .setLngLat([navigateEnd.lng, navigateEnd.lat])
          .addTo(map),
      );
    }
  }, [isNavigateActive, navigateStart, navigateEnd]);

  // Sync Gap-Fill concentric rings
  useEffect(() => {
    const map = mapInstance.current;
    if (map && styleLoadedRef.current) {
      syncGapFillRings(map, true);
    }
  }, [gapFillCenter, gapFillRadiusKm, syncGapFillRings]);

  // Live in-polygon street calculation animation while planning a route
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    const clearPlanningLayers = () => {
      if (!styleLoadedRef.current) return;
      setGeoJSONSource(map, 'planning-scan', EMPTY_FC);
      setGeoJSONSource(map, 'planning-network', EMPTY_FC);
      setGeoJSONSource(map, 'planning-probes', EMPTY_FC);
    };

    if (!isPlanning || !planningPolygon || planningPolygon.length < 3) {
      clearPlanningLayers();
      return;
    }

    // Zoom smoothly onto the demarcated polygon so the user watches the live calculation
    const bounds = new maplibregl.LngLatBounds();
    for (const p of planningPolygon) bounds.extend([p.lng, p.lat]);
    map.fitBounds(bounds, { padding: 70, duration: 500, maxZoom: 16.5 });

    const graph = planningRoads ? buildPlanningGraph(planningRoads, planningPolygon) : null;
    const runners = graph && graph.segments.length > 0 ? createProbeRunners(graph, 7) : [];

    if (styleLoadedRef.current) {
      setGeoJSONSource(
        map,
        'planning-network',
        graph && graph.segments.length > 0 ? buildPlanningNetworkFC(graph) : EMPTY_FC,
      );
    }

    let rafId = 0;
    const startTs = performance.now();
    let lastProbeStep = 0;
    let lastScanUpdate = 0;

    const tick = (now: number) => {
      if (styleLoadedRef.current) {
        const elapsed = now - startTs;

        // Smooth clipped scan beam strictly inside the polygon (~2.2s full ping-pong)
        if (now - lastScanUpdate >= 33) {
          lastScanUpdate = now;
          const phase = (elapsed % 2200) / 2200;
          setGeoJSONSource(map, 'planning-scan', buildScanBeamFC(planningPolygon, phase));

          if (map.getLayer('planning-scan-fill')) {
            const pulse = 0.08 + 0.09 * (0.5 + 0.5 * Math.sin(elapsed * 0.004));
            map.setPaintProperty('planning-scan-fill', 'fill-opacity', pulse);
          }
          if (graph && graph.segments.length > 0 && map.getLayer('planning-network-line')) {
            const netPulse = 0.28 + 0.2 * (0.5 + 0.5 * Math.sin(elapsed * 0.005));
            map.setPaintProperty('planning-network-line', 'line-opacity', netPulse);
          }
        }

        // Advance explorer probes along real connected streets inside the polygon (~13 steps/sec)
        if (graph && runners.length > 0 && now - lastProbeStep >= 75) {
          lastProbeStep = now;
          setGeoJSONSource(map, 'planning-probes', stepProbeRunners(graph, runners, 12));
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      clearPlanningLayers();
    };
  }, [isPlanning, planningPolygon, planningRoads]);

  const handleToggle3D = () => {
    const map = mapInstance.current;
    if (!map) return;
    const next = !is3D;
    setIs3D(next);
    map.easeTo({ pitch: next ? 48 : 0, duration: 400 });
  };

  const handleLocateMe = () => {
    const map = mapInstance.current;
    if (!map) return;

    // In Live GPS mode, immediately re-lock 45° auto-follow with lower-third offset
    if (liveExplore && livePositionRef.current) {
      isFollowingLiveRef.current = true;
      setIsFollowingLive(true);
      map.flyTo({
        center: [livePositionRef.current.lng, livePositionRef.current.lat],
        zoom: Math.max(map.getZoom(), 17),
        pitch: 45,
        padding: getLiveNavPadding(map),
        duration: 500,
      });
      return;
    }

    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      const lngLat: [number, number] = [pos.coords.longitude, pos.coords.latitude];
      if (locateMarkerRef.current) locateMarkerRef.current.remove();
      const el = document.createElement('div');
      el.style.cssText =
        'width:14px;height:14px;border-radius:999px;background:#3b82f6;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.3);';
      locateMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat(lngLat)
        .addTo(map);
      map.flyTo({ center: lngLat, zoom: 16 });
    });
  };

  return (
    <>
      <div className="absolute inset-0 z-0 pointer-events-auto">
        <div className="w-full h-full" ref={mapRef} id="map-container" />
      </div>

      {/* Floating Controls (2D/3D only when experimental vector themes are enabled + GPS Locate) */}
      <div
        className={`absolute ${
          locateButtonClassName ||
          'bottom-[calc(13.25rem+env(safe-area-inset-bottom))] right-3 md:top-auto md:bottom-8 md:right-3'
        } z-[1003] flex flex-col gap-2 pointer-events-auto`}
      >
        {ENABLE_EXPERIMENTAL_MAP_THEMES && (
          <button
            type="button"
            id="toggle-3d-btn"
            onClick={handleToggle3D}
            title={t('map.toggle3d')}
            className={`w-11 h-11 md:w-9 md:h-9 rounded-2xl md:rounded-xl shadow-lg md:shadow-md border text-xs font-extrabold flex items-center justify-center transition-colors cursor-pointer ${
              is3D
                ? 'bg-[#4a6b46] text-white border-[#4a6b46]'
                : 'bg-white text-gray-800 border-gray-200 hover:bg-gray-50'
            }`}
          >
            {is3D ? '3D' : '2D'}
          </button>
        )}
        <button
          type="button"
          id="locate-me-btn"
          onClick={handleLocateMe}
          title={liveExplore && !isFollowingLive ? t('live.recenter') : t('map.locateMe')}
          className={`h-11 md:h-9 rounded-2xl md:rounded-xl shadow-lg md:shadow-md border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            liveExplore && isFollowingLive
              ? 'w-11 md:w-9 bg-blue-600 border-blue-600 text-white'
              : liveExplore && !isFollowingLive
                ? 'px-3.5 md:px-3 bg-white hover:bg-blue-50 border-blue-300 text-blue-700 text-xs font-extrabold'
                : 'w-11 md:w-9 bg-white/95 hover:bg-gray-50 border-gray-200/80'
          }`}
        >
          <img
            src="/icons/gps-locate.svg"
            width="18"
            height="18"
            alt=""
            className={liveExplore && isFollowingLive ? 'invert brightness-0' : ''}
          />
          {liveExplore && !isFollowingLive && <span>{t('live.recenter')}</span>}
        </button>
      </div>

      <AlertModal
        isOpen={isAlertOpen}
        title={t('map.areaLimitTitle')}
        message={alertMessage}
        onClose={() => setIsAlertOpen(false)}
      />
    </>
  );
};
