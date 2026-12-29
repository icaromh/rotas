import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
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
const DOT_OUTER_SIZE = 24;
const DOT_RADIUS = DOT_OUTER_SIZE / 2;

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
 * Lightweight 60fps preview dot rendered above both MapLibre and SkiaFogOverlay.
 * Uses Animated.ValueXY driven imperatively — zero Metal Canvas allocation and
 * zero React re-renders during playback or map panning.
 */
export const SkiaPreviewDot = forwardRef<SkiaPreviewDotRef, Props>(
  ({ width, height, initialViewState, padding }, ref) => {
    const [visible, setVisible] = useState(false);
    const viewStateRef = useRef<MapViewState>(initialViewState);
    const posRef = useRef<{ lat: number; lng: number } | null>(null);
    const layoutRef = useRef({ width, height, padding });
    useEffect(() => {
      layoutRef.current = { width, height, padding };
    }, [width, height, padding]);

    const [translateX] = useState(() => new Animated.Value(-100));
    const [translateY] = useState(() => new Animated.Value(-100));
    const visibleRef = useRef(false);

    const syncTransform = () => {
      const pos = posRef.current;
      const { width: w, height: h, padding: pad } = layoutRef.current;
      if (!pos || w <= 0 || h <= 0) {
        if (visibleRef.current) {
          visibleRef.current = false;
          setVisible(false);
        }
        return;
      }
      const screen = projectToScreen(pos, viewStateRef.current, w, h, pad);
      if (!screen) {
        if (visibleRef.current) {
          visibleRef.current = false;
          setVisible(false);
        }
        return;
      }
      translateX.setValue(screen[0] - DOT_RADIUS);
      translateY.setValue(screen[1] - DOT_RADIUS);
      if (!visibleRef.current) {
        visibleRef.current = true;
        setVisible(true);
      }
    };

    useImperativeHandle(
      ref,
      () => ({
        updateViewState: (next) => {
          viewStateRef.current = next;
          if (posRef.current) syncTransform();
        },
        updatePosition: (nextPos) => {
          posRef.current = nextPos;
          syncTransform();
        },
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [],
    );

    if (!visible) return null;

    return (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Animated.View
          style={[
            styles.outerDot,
            {
              transform: [{ translateX }, { translateY }],
            },
          ]}
        >
          <View style={styles.innerDot} />
        </Animated.View>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  outerDot: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: DOT_OUTER_SIZE,
    height: DOT_OUTER_SIZE,
    borderRadius: DOT_RADIUS,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  innerDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#16a34a',
  },
});
