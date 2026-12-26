import React, { forwardRef, useImperativeHandle, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import {
  BlurMask,
  Canvas,
  Circle,
  ColorMatrix,
  FractalNoise,
  Group,
  Paint,
  Path,
  Rect,
  Skia,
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
  previewPosition?: LatLng | null;
  isLiveRecording?: boolean;
  gapFill?: { center: LatLng; targetKm: number } | null;
  completedBlocks?: GeoJSON.Feature<GeoJSON.Polygon>[];
}

// Moody cool-slate cloud billows over dark unexplored fog (high contrast vs. warm cream streets)
const CLOUD_BILLOW_MATRIX = [
  0, 0, 0, 0, 0.62,
  0, 0, 0, 0, 0.72,
  0, 0, 0, 0, 0.86,
  1.45, 0, 0, 0, -0.52,
];

const CLOUD_SHADOW_MATRIX = [
  0, 0, 0, 0, 0.08,
  0, 0, 0, 0, 0.13,
  0, 0, 0, 0, 0.22,
  1.3, 0, 0, 0, -0.42,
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

interface PrecomputedActivity {
  coords: Float64Array; // interleaved [nx, ny, nx, ny, ...]
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Hardware-accelerated Fog of War overlay rendered with @shopify/react-native-skia.
 * - Pre-projects all activities once into normalized Mercator Float64Arrays (zero per-frame trig)
 * - Renders active navigation routes, direction arrows, A/B pins, drawn polygons, and Gap Fill rings
 *   crisply ABOVE the clouds so they are never obscured by fog.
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
      previewPosition = null,
      isLiveRecording = false,
      gapFill,
      completedBlocks = [],
    },
    ref
  ) => {
    const [viewState, setViewState] = useState<MapViewState>(initialViewState);

    useImperativeHandle(
      ref,
      () => ({
        updateViewState: (next: MapViewState) => {
          setViewState(next);
        },
      }),
      []
    );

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

    const {
      strokePath,
      blockPath,
      strokeWidthPx,
      liveDot,
      gapRingPath,
      gapCenterDot,
      completedRoutePath,
      activeRoutePath,
      arrowHeadPath,
      routeStartPt,
      routeEndPt,
      destPt,
      previewPt,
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
          gapRingPath: null,
          gapCenterDot: null,
          completedRoutePath: null,
          activeRoutePath: null,
          arrowHeadPath: null,
          routeStartPt: null,
          routeEndPt: null,
          destPt: null,
          previewPt: null,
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
          } else if (
            i === n - 2 ||
            Math.abs(sx - lastX) + Math.abs(sy - lastY) >= minStepPx
          ) {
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

      const blocksBuilder = Skia.PathBuilder.Make();
      for (const feat of completedBlocks) {
        const ring = feat.geometry?.coordinates?.[0];
        if (!Array.isArray(ring) || ring.length < 3) continue;
        const p0 = projectNorm(lngToNormX(ring[0][0]), latToNormY(ring[0][1]));
        if (!p0) continue;
        blocksBuilder.moveTo(p0[0], p0[1]);
        for (let i = 1; i < ring.length; i++) {
          const pt = projectNorm(lngToNormX(ring[i][0]), latToNormY(ring[i][1]));
          if (pt) blocksBuilder.lineTo(pt[0], pt[1]);
        }
        blocksBuilder.close();
      }

      const dot = livePosition ? projectLatLng(livePosition) : null;

      let ringPath = null;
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
            latToNormY(gapFill.center.lat + Math.sin(angle) * latDeg)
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

      // Build polyline helper for routes rendered ABOVE clouds
      const buildScreenPolyline = (pts: LatLng[]) => {
        if (pts.length < 2) return null;
        const b = Skia.PathBuilder.Make();
        let started = false;
        for (let i = 0; i < pts.length; i++) {
          const p = projectLatLng(pts[i]);
          if (!p) {
            started = false;
            continue;
          }
          if (!started) {
            b.moveTo(p[0], p[1]);
            started = true;
          } else {
            b.lineTo(p[0], p[1]);
          }
        }
        return b.build();
      };

      const completedPathBuilt = buildScreenPolyline(completedRoute);
      const activePathBuilt = buildScreenPolyline(activeRoute);

      // Directional arrowheads along activeRoute (spaced by ~68 screen px)
      let arrowPathBuilt = null;
      if (activeRoute.length >= 2) {
        const ab = Skia.PathBuilder.Make();
        let accPx = 30;
        let prevScreen: [number, number] | null = null;
        for (let i = 0; i < activeRoute.length; i++) {
          const cur = projectLatLng(activeRoute[i]);
          if (!cur) {
            prevScreen = null;
            continue;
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
              const tipX = cx + ux * 5.5;
              const tipY = cy + uy * 5.5;
              const leftX = cx - ux * 4 + nx * 4.2;
              const leftY = cy - uy * 4 + ny * 4.2;
              const rightX = cx - ux * 4 - nx * 4.2;
              const rightY = cy - uy * 4 - ny * 4.2;
              ab.moveTo(tipX, tipY);
              ab.lineTo(leftX, leftY);
              ab.lineTo(rightX, rightY);
              ab.close();
            }
          }
          prevScreen = cur;
        }
        arrowPathBuilt = ab.build();
      }

      const startPt = activeRoute.length >= 2 ? projectLatLng(activeRoute[0]) : null;
      const endPt =
        activeRoute.length >= 2 ? projectLatLng(activeRoute[activeRoute.length - 1]) : null;
      const destScreenPt = destinationPoint ? projectLatLng(destinationPoint) : null;
      const previewScreenPt = previewPosition ? projectLatLng(previewPosition) : null;

      let drawPathBuilt = null;
      const drawVerts: [number, number][] = [];
      if (drawnPolygon.length > 0) {
        const db = Skia.PathBuilder.Make();
        let started = false;
        for (const pt of drawnPolygon) {
          const sp = projectLatLng(pt);
          if (!sp) continue;
          drawVerts.push(sp);
          if (!started) {
            db.moveTo(sp[0], sp[1]);
            started = true;
          } else {
            db.lineTo(sp[0], sp[1]);
          }
        }
        if (drawnPolygon.length >= 3) db.close();
        drawPathBuilt = db.build();
      }

      return {
        strokePath: pathBuilder.build(),
        blockPath: blocksBuilder.build(),
        strokeWidthPx: widthPx,
        liveDot: dot,
        gapRingPath: ringPath,
        gapCenterDot: centerDot,
        completedRoutePath: completedPathBuilt,
        activeRoutePath: activePathBuilt,
        arrowHeadPath: arrowPathBuilt,
        routeStartPt: startPt,
        routeEndPt: endPt,
        destPt: destScreenPt,
        previewPt: previewScreenPt,
        drawPath: drawPathBuilt,
        drawClosed: drawnPolygon.length >= 3,
        drawVertexPts: drawVerts,
      };
    }, [
      visible,
      width,
      height,
      viewState,
      padding,
      precomputed,
      liveTrail,
      livePosition,
      activeRoute,
      completedRoute,
      drawnPolygon,
      destinationPoint,
      previewPosition,
      gapFill,
      completedBlocks,
    ]);

    if (!visible || !strokePath || width <= 0 || height <= 0) return null;

    const routeColor = isLiveRecording ? '#16a34a' : '#2563eb';

    return (
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        <Group layer={<Paint />}>
          {/* Deep high-contrast stormy slate mist so unexplored areas clearly separate from cleared streets */}
          <Rect x={0} y={0} width={width} height={height} color="rgba(26, 38, 58, 0.87)" />

          {/* Subtle cool-slate cloud billows */}
          <Rect x={0} y={0} width={width} height={height} opacity={0.26}>
            <FractalNoise freqX={0.0055} freqY={0.0055} octaves={3} seed={11} />
            <ColorMatrix matrix={CLOUD_BILLOW_MATRIX} />
          </Rect>

          {/* Deeper cloud shadow troughs for volumetric depth */}
          <Rect x={0} y={0} width={width} height={height} opacity={0.22}>
            <FractalNoise freqX={0.009} freqY={0.009} octaves={2} seed={27} />
            <ColorMatrix matrix={CLOUD_SHADOW_MATRIX} />
          </Rect>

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
            {drawClosed && (
              <Path path={drawPath} style="fill" color="rgba(74, 107, 70, 0.22)" />
            )}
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
            <Path path={gapRingPath} style="stroke" strokeWidth={5} color="rgba(255, 255, 255, 0.92)" />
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

        {/* Animated preview cursor above clouds */}
        {previewPt && (
          <Group>
            <Circle cx={previewPt[0]} cy={previewPt[1]} r={12} color="#ffffff" />
            <Circle cx={previewPt[0]} cy={previewPt[1]} r={8} color="#16a34a" />
          </Group>
        )}

        {/* Live GPS blue dot rendered crisply above clouds */}
        {liveDot && (
          <Group>
            <Circle cx={liveDot[0]} cy={liveDot[1]} r={11} color="#ffffff" />
            <Circle cx={liveDot[0]} cy={liveDot[1]} r={7.5} color="#2563eb" />
          </Group>
        )}
      </Canvas>
    );
  }
);
