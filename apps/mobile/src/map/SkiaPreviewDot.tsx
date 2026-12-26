import React, { forwardRef, useImperativeHandle, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Canvas, Circle, Group } from '@shopify/react-native-skia';
import type { MapPadding, MapViewState } from './SkiaFogOverlay';

export interface SkiaPreviewDotRef {
  updateViewState: (next: MapViewState) => void;
  updatePosition: (pos: { lat: number; lng: number } | null) => void;
}

interface Props {
  width: number;
  height: number;
  initialViewState: MapViewState;
  padding?: MapPadding;
}

const CAMERA_TO_CENTER_FACTOR = 1.5;

function projectToScreen(
  pos: { lat: number; lng: number },
  viewState: MapViewState,
  width: number,
  height: number,
  padding?: MapPadding,
): [number, number] | null {
  if (width <= 0 || height <= 0) return null;
  const worldSize = 512 * Math.pow(2, viewState.zoom);

  const normX = (lng: number) => (lng + 180) / 360;
  const normY = (lat: number) => {
    const clamped = Math.max(-85.051129, Math.min(85.051129, lat));
    const sinLat = Math.sin((clamped * Math.PI) / 180);
    return 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
  };

  const dx = (normX(pos.lng) - normX(viewState.center[0])) * worldSize;
  const dy = (normY(pos.lat) - normY(viewState.center[1])) * worldSize;

  const bearingRad = (-viewState.bearing * Math.PI) / 180;
  const cosB = Math.cos(bearingRad);
  const sinB = Math.sin(bearingRad);
  const rx = dx * cosB - dy * sinB;
  const ry = dx * sinB + dy * cosB;

  const centerScreenX = width / 2 + ((padding?.left ?? 0) - (padding?.right ?? 0)) / 2;
  const centerScreenY = height / 2 + ((padding?.top ?? 0) - (padding?.bottom ?? 0)) / 2;

  if (viewState.pitch <= 0.5) {
    return [centerScreenX + rx, centerScreenY + ry];
  }

  const pitchRad = (viewState.pitch * Math.PI) / 180;
  const cameraDist = CAMERA_TO_CENTER_FACTOR * height;
  const zDepth = cameraDist - ry * Math.sin(pitchRad);
  if (zDepth <= 1) return null;
  const scale = cameraDist / zDepth;
  return [centerScreenX + rx * scale, centerScreenY + ry * Math.cos(pitchRad) * scale];
}

/**
 * Isolated 60fps Skia preview dot rendered above both MapLibre and SkiaFogOverlay.
 * Updates via imperative ref so route preview playback never re-renders the map or fog.
 */
export const SkiaPreviewDot = forwardRef<SkiaPreviewDotRef, Props>(
  ({ width, height, initialViewState, padding }, ref) => {
    const [viewState, setViewState] = useState<MapViewState>(initialViewState);
    const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        updateViewState: (next) => setViewState(next),
        updatePosition: (nextPos) => setPos(nextPos),
      }),
      [],
    );

    if (!pos || width <= 0 || height <= 0) return null;
    const screen = projectToScreen(pos, viewState, width, height, padding);
    if (!screen) return null;

    return (
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        <Group>
          <Circle cx={screen[0]} cy={screen[1]} r={12} color="#ffffff" />
          <Circle cx={screen[0]} cy={screen[1]} r={8} color="#16a34a" />
        </Group>
      </Canvas>
    );
  },
);
