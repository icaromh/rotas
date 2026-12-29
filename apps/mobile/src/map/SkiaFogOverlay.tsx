import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import {
  BlurMask,
  Canvas,
  Circle,
  Group,
  Image as SkiaImage,
  Paint,
  Path,
  Rect,
  Skia,
  type SkImage,
  type SkPath,
} from '@shopify/react-native-skia';
import type { LocalActivity } from '@rotas/core';

export interface MapViewState {
  center: [number, number]; // [lng, lat]
  zoom: number;
  bearing: number; // degrees clockwise from north
  pitch: number; // degrees (0..60)
}

export interface MapPadding {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

export interface SkiaFogOverlayRef {
  updateViewState: (next: MapViewState) => void;
}

interface LatLng {
  lat: number;
  lng: number;
}

interface Props {
  visible: boolean;
  width: number;
  height: number;
  initialViewState: MapViewState;
  padding?: MapPadding;
  activities: LocalActivity[];
  liveTrail: LatLng[];
  livePosition?: { lat: number; lng: number; heading?: number | null } | null;
  activeRoute?: LatLng[];
  completedRoute?: LatLng[];
  drawnPolygon?: LatLng[];
  destinationPoint?: LatLng | null;
  isLiveRecording?: boolean;
  gapFill?: { center: LatLng; targetKm: number } | null;
  completedBlocks?: GeoJSON.Feature<GeoJSON.Polygon>[];
}

// Moody cool-slate cloud billows over dark unexplored fog (high contrast vs. warm cream streets)
const CLOUD_BILLOW_MATRIX = [
  0, 0, 0, 0, 0.62, 0, 0, 0, 0, 0.72, 0, 0, 0, 0, 0.86, 1.45, 0, 0, 0, -0.52,
];

const CLOUD_SHADOW_MATRIX = [
  0, 0, 0, 0, 0.08, 0, 0, 0, 0, 0.13, 0, 0, 0, 0, 0.22, 1.3, 0, 0, 0, -0.42,
];

const EARTH_CIRCUMFERENCE_M = 40_075_016.686;
const CAMERA_TO_CENTER_FACTOR = 1.5;

function lngToNormX(lng: number): number {
  return (lng + 180) / 360;
}

function latToNormY(lat: number): number {
  const clamped = Math.max(-85.051129, Math.min(85.051129, lat));
  const sinLat = Math.sin((clamped * Math.PI) / 180);
  return 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
}

function preprojectLatLngs(pts: LatLng[]): Float64Array {
  const arr = new Float64Array(pts.length * 2);
  for (let i = 0; i < pts.length; i++) {
    arr[i * 2] = lngToNormX(pts[i].lng);
    arr[i * 2 + 1] = latToNormY(pts[i].lat);
  }
  return arr;
}

/**
 * Bakes the static procedural Perlin cloud mist ONCE per viewport size into an offscreen SkImage
 * at 0.5x resolution (4x less VRAM & 4x faster bake, visually identical for low-freq clouds).
 * Eliminates 5 octaves of per-pixel FractalNoise shader evaluation on every pan/zoom frame.
 */
function bakeCloudMistImage(width: number, height: number): SkImage | null {
  const bw = Math.max(1, Math.ceil(width * 0.5));
  const bh = Math.max(1, Math.ceil(height * 0.5));
  const surface = Skia.Surface.MakeOffscreen(bw, bh) ?? Skia.Surface.Make(bw, bh);
  if (!surface) return null;

  const canvas = surface.getCanvas();
  const rect = Skia.XYWHRect(0, 0, bw, bh);

  // Base stormy slate fog
  const basePaint = Skia.Paint();
  basePaint.setColor(Skia.Color('rgba(26, 38, 58, 0.87)'));
  canvas.drawRect(rect, basePaint);

  // Cool-slate cloud billows (frequencies doubled to match 0.5x backing scale)
  const billowShader = Skia.Shader.MakeFractalNoise(0.011, 0.011, 3, 11, 0, 0);
  const billowFilter = Skia.ColorFilter.MakeMatrix(CLOUD_BILLOW_MATRIX);
  const billowPaint = Skia.Paint();
  billowPaint.setAlphaf(0.26);
  billowPaint.setShader(billowShader);
  billowPaint.setColorFilter(billowFilter);
  canvas.drawRect(rect, billowPaint);

  // Deeper cloud shadow troughs
  const shadowShader = Skia.Shader.MakeFractalNoise(0.018, 0.018, 2, 27, 0, 0);
  const shadowFilter = Skia.ColorFilter.MakeMatrix(CLOUD_SHADOW_MATRIX);
  const shadowPaint = Skia.Paint();
  shadowPaint.setAlphaf(0.22);
  shadowPaint.setShader(shadowShader);
  shadowPaint.setColorFilter(shadowFilter);
  canvas.drawRect(rect, shadowPaint);

  surface.flush();
  const snapshot = surface.makeImageSnapshot();
  // Convert GPU-backed offscreen texture to a portable raster SkImage so Metal <Canvas> can draw it
  const portable = snapshot.makeNonTextureImage();
  if (portable && portable !== snapshot) {
    snapshot.dispose();
  }
  surface.dispose();
  return portable ?? snapshot;
}

interface PrecomputedActivity {
  coords: Float64Array; // interleaved [nx, ny, nx, ny, ...]
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Hardware-accelerated Fog of War overlay rendered with @shopify/react-native-skia.
 * - Bakes procedural cloud mist once per viewport size into an offscreen SkImage
 * - Pre-projects activities, routes, polygons, and blocks into normalized Mercator Float64Arrays
 * - Renders active navigation routes, direction arrows, A/B pins, drawn polygons, Gap Fill rings,
 *   and the rotated live navigation chevron crisply ABOVE the clouds so MapLibre doesn't duplicate them.
 */
export const SkiaFogOverlay = forwardRef<SkiaFogOverlayRef, Props>(
  (
    {
      visible,
      width,
      height,
      initialViewState,
      padding,
      activities,
      liveTrail,
      livePosition,
      activeRoute = [],
      completedRoute = [],
      drawnPolygon = [],
      destinationPoint = null,
      isLiveRecording = false,
      gapFill,
      completedBlocks = [],
    },
    ref,
  ) => {
    const [viewState, setViewState] = useState<MapViewState>(initialViewState);
    const [cloudImage, setCloudImage] = useState<SkImage | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        updateViewState: (next: MapViewState) => {
          setViewState(next);
        },
      }),
      [],
    );

    // Bake static cloud mist once whenever viewport dimensions change
    useEffect(() => {
      if (!visible || width <= 0 || height <= 0) {
        queueMicrotask(() => setCloudImage(null));
        return;
      }
      const img = bakeCloudMistImage(width, height);
      queueMicrotask(() => setCloudImage(img));
      return () => {
        img?.dispose();
      };
    }, [visible, width, height]);

    // Precompute normalized Mercator coordinates & bounding boxes ONCE when activities change
    const precomputed = useMemo<PrecomputedActivity[]>(() => {
      const out: PrecomputedActivity[] = [];
      for (const act of activities) {
        const len = act.coordinates.length;
        if (len < 2) continue;
        const arr = new Float64Array(len * 2);
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (let i = 0; i < len; i++) {
          const [lng, lat] = act.coordinates[i];
          const nx = lngToNormX(lng);
          const ny = latToNormY(lat);
          arr[i * 2] = nx;
          arr[i * 2 + 1] = ny;
          if (nx < minX) minX = nx;
          if (nx > maxX) maxX = nx;
          if (ny < minY) minY = ny;
          if (ny > maxY) maxY = ny;
        }
        out.push({ coords: arr, minX, maxX, minY, maxY });
      }
      return out;
    }, [activities]);

    // Pre-project routes, drawn polygon, and completed blocks once when they change (zero per-frame trig)
    const precomputedActiveRoute = useMemo(() => preprojectLatLngs(activeRoute), [activeRoute]);
    const precomputedCompletedRoute = useMemo(
      () => preprojectLatLngs(completedRoute),
      [completedRoute],
    );
    const precomputedDrawnPolygon = useMemo(() => preprojectLatLngs(drawnPolygon), [drawnPolygon]);
    const precomputedBlocks = useMemo<Float64Array[]>(() => {
      const out: Float64Array[] = [];
      for (const feat of completedBlocks) {
        const ring = feat.geometry?.coordinates?.[0];
        if (!Array.isArray(ring) || ring.length < 3) continue;
        const arr = new Float64Array(ring.length * 2);
        for (let i = 0; i < ring.length; i++) {
          arr[i * 2] = lngToNormX(ring[i][0]);
          arr[i * 2 + 1] = latToNormY(ring[i][1]);
        }
        out.push(arr);
      }
      return out;
    }, [completedBlocks]);

    const {
      strokePath,
      blockPath,
      strokeWidthPx,
      liveDot,
      liveChevronPath,
      gapRingPath,
      gapCenterDot,
      completedRoutePath,
      activeRoutePath,
      arrowHeadPath,
      routeStartPt,
      routeEndPt,
      destPt,
      drawPath,
      drawClosed,
      drawVertexPts,
    } = useMemo(() => {
      if (!visible || width <= 0 || height <= 0) {
        return {
          strokePath: null,
          blockPath: null,
          strokeWidthPx: 20,
          liveDot: null,
          liveChevronPath: null as SkPath | null,
          gapRingPath: null,
          gapCenterDot: null,
          completedRoutePath: null,
          activeRoutePath: null,
          arrowHeadPath: null,
          routeStartPt: null,
          routeEndPt: null,
          destPt: null,
          drawPath: null,
          drawClosed: false,
          drawVertexPts: [] as [number, number][],
        };
      }

      const worldSize = 512 * Math.pow(2, viewState.zoom);
      const centerNx = lngToNormX(viewState.center[0]);
      const centerNy = latToNormY(viewState.center[1]);
      const centerWx = centerNx * worldSize;
      const centerWy = centerNy * worldSize;

      const bearingRad = (-viewState.bearing * Math.PI) / 180;
      const cosB = Math.cos(bearingRad);
      const sinB = Math.sin(bearingRad);

      const pitchRad = (viewState.pitch * Math.PI) / 180;
      const cosP = Math.cos(pitchRad);
      const sinP = Math.sin(pitchRad);
      const isPitched = viewState.pitch > 0.5;

      const padTop = padding?.top ?? 0;
      const padBottom = padding?.bottom ?? 0;
      const padLeft = padding?.left ?? 0;
      const padRight = padding?.right ?? 0;

      const centerScreenX = width / 2 + (padLeft - padRight) / 2;
      const centerScreenY = height / 2 + (padTop - padBottom) / 2;
      const cameraDist = CAMERA_TO_CENTER_FACTOR * height;

      const halfSpanNorm = (Math.max(width, height) * (isPitched ? 2.4 : 1.15)) / worldSize;
      const viewMinX = centerNx - halfSpanNorm;
      const viewMaxX = centerNx + halfSpanNorm;
      const viewMinY = centerNy - halfSpanNorm;
      const viewMaxY = centerNy + halfSpanNorm;

      const projectNorm = (nx: number, ny: number): [number, number] | null => {
        const dx = nx * worldSize - centerWx;
        const dy = ny * worldSize - centerWy;
        const rx = dx * cosB - dy * sinB;
        const ry = dx * sinB + dy * cosB;

        if (!isPitched) {
          return [centerScreenX + rx, centerScreenY + ry];
        }
        const zDepth = cameraDist - ry * sinP;
        if (zDepth <= 1) return null;
        const scale = cameraDist / zDepth;
        return [centerScreenX + rx * scale, centerScreenY + ry * cosP * scale];
      };

      const projectLatLng = (pt: LatLng): [number, number] | null =>
        projectNorm(lngToNormX(pt.lng), latToNormY(pt.lat));

      const centerLat = viewState.center[1];
      const metersPerPx =
        (EARTH_CIRCUMFERENCE_M * Math.cos((centerLat * Math.PI) / 180)) / worldSize;
      const widthPx = Math.max(12, Math.min(92, 58 / Math.max(0.1, metersPerPx)));

      const pathBuilder = Skia.PathBuilder.Make();
      const minStepPx = 2.5;

      for (let a = 0; a < precomputed.length; a++) {
        const item = precomputed[a];
        if (
          item.maxX < viewMinX ||
          item.minX > viewMaxX ||
          item.maxY < viewMinY ||
          item.minY > viewMaxY
        ) {
          continue;
        }

        const coords = item.coords;
        const n = coords.length;
        let started = false;
        let lastX = 0;
        let lastY = 0;

        for (let i = 0; i < n; i += 2) {
          const p = projectNorm(coords[i], coords[i + 1]);
          if (!p) {
            started = false;
            continue;
          }
          const sx = p[0];
          const sy = p[1];
          if (!started) {
            pathBuilder.moveTo(sx, sy);
            lastX = sx;
            lastY = sy;
            started = true;
          } else if (i === n - 2 || Math.abs(sx - lastX) + Math.abs(sy - lastY) >= minStepPx) {
            pathBuilder.lineTo(sx, sy);
            lastX = sx;
            lastY = sy;
          }
        }
      }

      if (liveTrail.length >= 2) {
        let started = false;
        let lastX = 0;
        let lastY = 0;
        for (let i = 0; i < liveTrail.length; i++) {
          const p = projectLatLng(liveTrail[i]);
          if (!p) {
            started = false;
            continue;
          }
          if (!started) {
            pathBuilder.moveTo(p[0], p[1]);
            lastX = p[0];
            lastY = p[1];
            started = true;
          } else if (
            i === liveTrail.length - 1 ||
            Math.abs(p[0] - lastX) + Math.abs(p[1] - lastY) >= minStepPx
          ) {
            pathBuilder.lineTo(p[0], p[1]);
            lastX = p[0];
            lastY = p[1];
          }
        }
      }

      let blockPathBuilt: SkPath | null = null;
      if (precomputedBlocks.length > 0) {
        const blocksBuilder = Skia.PathBuilder.Make();
        for (let b = 0; b < precomputedBlocks.length; b++) {
          const ring = precomputedBlocks[b];
          const p0 = projectNorm(ring[0], ring[1]);
          if (!p0) continue;
          blocksBuilder.moveTo(p0[0], p0[1]);
          for (let i = 2; i < ring.length; i += 2) {
            const pt = projectNorm(ring[i], ring[i + 1]);
            if (pt) blocksBuilder.lineTo(pt[0], pt[1]);
          }
          blocksBuilder.close();
        }
        blockPathBuilt = blocksBuilder.build();
      }

      const dot = livePosition ? projectLatLng(livePosition) : null;

      // Rotated blue navigation chevron when actively navigating a route
      let chevronBuilt: SkPath | null = null;
      if (dot && isLiveRecording && precomputedActiveRoute.length >= 4) {
        const headingDeg = (livePosition?.heading ?? 0) - viewState.bearing;
        const rad = (headingDeg * Math.PI) / 180;
        const sinH = Math.sin(rad);
        const cosH = Math.cos(rad);
        const rot = (lx: number, ly: number): [number, number] => [
          dot[0] + lx * cosH - ly * sinH,
          dot[1] + lx * sinH + ly * cosH,
        ];
        const tip = rot(0, -10.5);
        const right = rot(8.5, 8);
        const notch = rot(0, 4.5);
        const left = rot(-8.5, 8);
        const cb = Skia.PathBuilder.Make();
        cb.moveTo(tip[0], tip[1]);
        cb.lineTo(right[0], right[1]);
        cb.lineTo(notch[0], notch[1]);
        cb.lineTo(left[0], left[1]);
        cb.close();
        chevronBuilt = cb.build();
      }

      let ringPath: SkPath | null = null;
      let centerDot: [number, number] | null = null;
      if (gapFill) {
        const rKm = Math.max(0.35, Math.min(3.5, gapFill.targetKm / 3.2));
        const latDeg = rKm / 111.32;
        const lngDeg =
          rKm / (111.32 * Math.max(0.1, Math.cos((gapFill.center.lat * Math.PI) / 180)));
        const rb = Skia.PathBuilder.Make();
        const steps = 64;
        let started = false;
        for (let i = 0; i <= steps; i++) {
          const angle = (i / steps) * Math.PI * 2;
          const p = projectNorm(
            lngToNormX(gapFill.center.lng + Math.cos(angle) * lngDeg),
            latToNormY(gapFill.center.lat + Math.sin(angle) * latDeg),
          );
          if (!p) continue;
          if (!started) {
            rb.moveTo(p[0], p[1]);
            started = true;
          } else {
            rb.lineTo(p[0], p[1]);
          }
        }
        rb.close();
        ringPath = rb.build();
        centerDot = projectLatLng(gapFill.center);
      }

      // Build completed route polyline from pre-projected Float64Array
      let completedPathBuilt: SkPath | null = null;
      if (precomputedCompletedRoute.length >= 4) {
        const cb = Skia.PathBuilder.Make();
        let started = false;
        for (let i = 0; i < precomputedCompletedRoute.length; i += 2) {
          const p = projectNorm(precomputedCompletedRoute[i], precomputedCompletedRoute[i + 1]);
          if (!p) {
            started = false;
            continue;
          }
          if (!started) {
            cb.moveTo(p[0], p[1]);
            started = true;
          } else {
            cb.lineTo(p[0], p[1]);
          }
        }
        completedPathBuilt = cb.build();
      }

      // Single-pass activeRoute polyline + directional arrowheads + start/end markers
      let activePathBuilt: SkPath | null = null;
      let arrowPathBuilt: SkPath | null = null;
      let startPt: [number, number] | null = null;
      let endPt: [number, number] | null = null;

      if (precomputedActiveRoute.length >= 4) {
        const rb = Skia.PathBuilder.Make();
        const ab = Skia.PathBuilder.Make();
        let started = false;
        let accPx = 30;
        let prevScreen: [number, number] | null = null;
        const n = precomputedActiveRoute.length;

        for (let i = 0; i < n; i += 2) {
          const cur = projectNorm(precomputedActiveRoute[i], precomputedActiveRoute[i + 1]);
          if (!cur) {
            started = false;
            prevScreen = null;
            continue;
          }
          if (i === 0) startPt = cur;
          if (i === n - 2) endPt = cur;

          if (!started) {
            rb.moveTo(cur[0], cur[1]);
            started = true;
          } else {
            rb.lineTo(cur[0], cur[1]);
          }

          if (prevScreen) {
            const dx = cur[0] - prevScreen[0];
            const dy = cur[1] - prevScreen[1];
            const segPx = Math.hypot(dx, dy);
            accPx += segPx;
            if (accPx >= 68 && segPx >= 6) {
              accPx = 0;
              const ux = dx / segPx;
              const uy = dy / segPx;
              const nx = -uy;
              const ny = ux;
              const cx = (prevScreen[0] + cur[0]) * 0.5;
              const cy = (prevScreen[1] + cur[1]) * 0.5;
              ab.moveTo(cx + ux * 5.5, cy + uy * 5.5);
              ab.lineTo(cx - ux * 4 + nx * 4.2, cy - uy * 4 + ny * 4.2);
              ab.lineTo(cx - ux * 4 - nx * 4.2, cy - uy * 4 - ny * 4.2);
              ab.close();
            }
          }
          prevScreen = cur;
        }
        activePathBuilt = rb.build();
        arrowPathBuilt = ab.build();
      }

      const destScreenPt = destinationPoint ? projectLatLng(destinationPoint) : null;

      let drawPathBuilt: SkPath | null = null;
      const drawVerts: [number, number][] = [];
      if (precomputedDrawnPolygon.length >= 2) {
        const db = Skia.PathBuilder.Make();
        let started = false;
        for (let i = 0; i < precomputedDrawnPolygon.length; i += 2) {
          const sp = projectNorm(precomputedDrawnPolygon[i], precomputedDrawnPolygon[i + 1]);
          if (!sp) continue;
          drawVerts.push(sp);
          if (!started) {
            db.moveTo(sp[0], sp[1]);
            started = true;
          } else {
            db.lineTo(sp[0], sp[1]);
          }
        }
        if (precomputedDrawnPolygon.length >= 6) db.close();
        drawPathBuilt = db.build();
      }

      return {
        strokePath: pathBuilder.build(),
        blockPath: blockPathBuilt,
        strokeWidthPx: widthPx,
        liveDot: dot,
        liveChevronPath: chevronBuilt,
        gapRingPath: ringPath,
        gapCenterDot: centerDot,
        completedRoutePath: completedPathBuilt,
        activeRoutePath: activePathBuilt,
        arrowHeadPath: arrowPathBuilt,
        routeStartPt: startPt,
        routeEndPt: endPt,
        destPt: destScreenPt,
        drawPath: drawPathBuilt,
        drawClosed: precomputedDrawnPolygon.length >= 6,
        drawVertexPts: drawVerts,
      };
    }, [
      visible,
      width,
      height,
      viewState,
      padding,
      precomputed,
      precomputedActiveRoute,
      precomputedCompletedRoute,
      precomputedDrawnPolygon,
      precomputedBlocks,
      liveTrail,
      livePosition,
      isLiveRecording,
      destinationPoint,
      gapFill,
    ]);

    if (!visible || !strokePath || width <= 0 || height <= 0) return null;

    const routeColor = isLiveRecording ? '#16a34a' : '#2563eb';

    return (
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        <Group layer={<Paint />}>
          {/* Cached offscreen-baked cloud mist (zero per-frame FractalNoise shaders) */}
          {cloudImage ? (
            <SkiaImage image={cloudImage} x={0} y={0} width={width} height={height} fit="fill" />
          ) : (
            <Rect x={0} y={0} width={width} height={height} color="rgba(26, 38, 58, 0.87)" />
          )}

          {/* Crisp feathered cloud-parting cutouts for cleared GPS corridors */}
          <Path
            path={strokePath}
            style="stroke"
            strokeWidth={strokeWidthPx}
            strokeCap="round"
            strokeJoin="round"
            blendMode="dstOut"
            color="black"
          >
            <BlurMask blur={6} style="normal" />
          </Path>
          {liveDot && (
            <Circle
              cx={liveDot[0]}
              cy={liveDot[1]}
              r={strokeWidthPx * 0.54}
              blendMode="dstOut"
              color="black"
            >
              <BlurMask blur={6} style="normal" />
            </Circle>
          )}
          {blockPath && (
            <Path path={blockPath} style="fill" blendMode="dstOut" color="black">
              <BlurMask blur={5} style="normal" />
            </Path>
          )}
        </Group>

        {/* Drawn Area polygon rendered crisply above clouds */}
        {drawPath && (
          <Group>
            {drawClosed && <Path path={drawPath} style="fill" color="rgba(74, 107, 70, 0.22)" />}
            <Path path={drawPath} style="stroke" strokeWidth={5} color="rgba(255,255,255,0.9)" />
            <Path path={drawPath} style="stroke" strokeWidth={3} color="#4a6b46" />
          </Group>
        )}
        {drawVertexPts.map((vp, idx) => (
          <Group key={`dv-${idx}`}>
            <Circle cx={vp[0]} cy={vp[1]} r={8} color="#ffffff" />
            <Circle cx={vp[0]} cy={vp[1]} r={5.5} color="#4a6b46" />
          </Group>
        ))}

        {/* Gap Fill search ring rendered crisply above clouds */}
        {gapRingPath && (
          <Group>
            <Path path={gapRingPath} style="fill" color="rgba(16, 185, 129, 0.14)" />
            <Path
              path={gapRingPath}
              style="stroke"
              strokeWidth={5}
              color="rgba(255, 255, 255, 0.92)"
            />
            <Path path={gapRingPath} style="stroke" strokeWidth={2.8} color="#10b981" />
          </Group>
        )}
        {gapCenterDot && (
          <Group>
            <Circle cx={gapCenterDot[0]} cy={gapCenterDot[1]} r={10} color="#ffffff" />
            <Circle cx={gapCenterDot[0]} cy={gapCenterDot[1]} r={7} color="#10b981" />
          </Group>
        )}

        {/* Completed route slice (translucent emerald) above clouds */}
        {completedRoutePath && (
          <Path
            path={completedRoutePath}
            style="stroke"
            strokeWidth={5}
            strokeCap="round"
            strokeJoin="round"
            color="rgba(134, 239, 172, 0.72)"
          />
        )}

        {/* Active planned / navigation route (white casing + vivid blue/green + directional arrows) above clouds */}
        {activeRoutePath && (
          <Group>
            <Path
              path={activeRoutePath}
              style="stroke"
              strokeWidth={8.5}
              strokeCap="round"
              strokeJoin="round"
              color="rgba(255, 255, 255, 0.94)"
            />
            <Path
              path={activeRoutePath}
              style="stroke"
              strokeWidth={5}
              strokeCap="round"
              strokeJoin="round"
              color={routeColor}
            />
          </Group>
        )}
        {arrowHeadPath && <Path path={arrowHeadPath} style="fill" color="#ffffff" />}

        {/* Start (A) & Finish (B) markers rendered crisply above clouds */}
        {routeStartPt && (
          <Group>
            <Circle cx={routeStartPt[0]} cy={routeStartPt[1]} r={11} color="#ffffff" />
            <Circle cx={routeStartPt[0]} cy={routeStartPt[1]} r={8.5} color="#16a34a" />
            <Circle cx={routeStartPt[0]} cy={routeStartPt[1]} r={3} color="#ffffff" />
          </Group>
        )}
        {routeEndPt && (
          <Group>
            <Circle cx={routeEndPt[0]} cy={routeEndPt[1]} r={11} color="#ffffff" />
            <Circle cx={routeEndPt[0]} cy={routeEndPt[1]} r={8.5} color="#ef4444" />
            <Circle cx={routeEndPt[0]} cy={routeEndPt[1]} r={3} color="#ffffff" />
          </Group>
        )}

        {/* Navigate destination pin (B) above clouds */}
        {destPt && (
          <Group>
            <Circle cx={destPt[0]} cy={destPt[1]} r={12} color="#ffffff" />
            <Circle cx={destPt[0]} cy={destPt[1]} r={9} color="#ef4444" />
            <Circle cx={destPt[0]} cy={destPt[1]} r={3.5} color="#ffffff" />
          </Group>
        )}

        {/* Live GPS marker (rotated blue navigation chevron when navigating, or blue dot) above clouds */}
        {liveDot &&
          (liveChevronPath ? (
            <Group>
              <Circle cx={liveDot[0]} cy={liveDot[1]} r={15} color="rgba(255,255,255,0.92)" />
              <Path
                path={liveChevronPath}
                style="stroke"
                strokeWidth={3}
                strokeJoin="round"
                color="#ffffff"
              />
              <Path path={liveChevronPath} style="fill" color="#2563eb" />
            </Group>
          ) : (
            <Group>
              <Circle cx={liveDot[0]} cy={liveDot[1]} r={11} color="#ffffff" />
              <Circle cx={liveDot[0]} cy={liveDot[1]} r={7.5} color="#2563eb" />
            </Group>
          ))}
      </Canvas>
    );
  },
);
