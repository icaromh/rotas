import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Canvas,
  Circle,
  DashPathEffect,
  Group,
  LinearGradient,
  Path,
  RadialGradient,
  Skia,
  vec,
} from '@shopify/react-native-skia';
import { getTierVisuals, type MasteryIconName, type MasteryTier } from '../utils/achievements';
import {
  diamondPoints,
  regularPolygonPoints,
  shieldPoints,
  starburstPoints,
  type Point2D,
} from '../utils/medalGeometry';
import { COLORS } from '../theme/tokens';

export interface MasteryMedalProps {
  tier: MasteryTier;
  icon: MasteryIconName;
  level?: number;
  /** Visual diameter of the medallion in logical pixels (default 148). */
  size?: number;
  /** Render the engraved level crest pill at the base of the medallion. */
  showLevelBadge?: boolean;
  /** Render a soft radial atmospheric aura behind the medallion (best for hero modals). */
  showHalo?: boolean;
}

function buildClosedPath(points: Point2D[], smooth = false) {
  const builder = Skia.PathBuilder.Make();
  if (points.length < 3) return builder.build();

  if (!smooth) {
    builder.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) {
      builder.lineTo(points[i][0], points[i][1]);
    }
    builder.close();
    return builder.build();
  }

  // Smooth closed quadratic spline passing through midpoints for organic wax-seal scallops
  const n = points.length;
  const startMidX = (points[n - 1][0] + points[0][0]) / 2;
  const startMidY = (points[n - 1][1] + points[0][1]) / 2;
  builder.moveTo(startMidX, startMidY);
  for (let i = 0; i < n; i++) {
    const curr = points[i];
    const next = points[(i + 1) % n];
    const midX = (curr[0] + next[0]) / 2;
    const midY = (curr[1] + next[1]) / 2;
    builder.quadTo(curr[0], curr[1], midX, midY);
  }
  builder.close();
  return builder.build();
}

function buildTierPaths(tier: MasteryTier, cx: number, cy: number, r: number) {
  switch (tier) {
    case 'silver': {
      // Faceted compass octagon
      const rot = Math.PI / 8;
      return {
        outer: buildClosedPath(regularPolygonPoints(cx, cy, r, 8, rot)),
        bevel: buildClosedPath(regularPolygonPoints(cx, cy, r * 0.87, 8, rot)),
        inner: buildClosedPath(regularPolygonPoints(cx, cy, r * 0.78, 8, rot)),
      };
    }
    case 'gold': {
      // 16-scallop cartographer's wax seal / sunburst medallion
      return {
        outer: buildClosedPath(starburstPoints(cx, cy, r, r * 0.87, 16), true),
        bevel: buildClosedPath(starburstPoints(cx, cy, r * 0.85, r * 0.79, 16), true),
        inner: null, // Circular embossed face
      };
    }
    case 'platinum': {
      // Heraldic diamond-cut shield crest
      return {
        outer: buildClosedPath(shieldPoints(cx, cy, r)),
        bevel: buildClosedPath(shieldPoints(cx, cy, r * 0.86)),
        inner: buildClosedPath(shieldPoints(cx, cy, r * 0.76)),
      };
    }
    case 'legend': {
      // 12-point obsidian & 24k gold compass rosette
      return {
        outer: buildClosedPath(starburstPoints(cx, cy, r, r * 0.86, 12)),
        bevel: buildClosedPath(regularPolygonPoints(cx, cy, r * 0.82, 12)),
        inner: null, // Circular filigree core + cardinal stars
      };
    }
    default: {
      // Locked & Bronze use circular coin geometry
      return { outer: null, bevel: null, inner: null };
    }
  }
}

const MasteryMedalBase: React.FC<MasteryMedalProps> = ({
  tier,
  icon,
  level,
  size = 148,
  showLevelBadge = false,
  showHalo = false,
}) => {
  const visuals = getTierVisuals(tier);
  const isLocked = tier === 'locked';
  const isLegend = tier === 'legend';

  // Give hero halos extra breathing room around the medallion without clipping
  const canvasPad = showHalo ? Math.round(size * 0.24) : Math.max(4, Math.round(size * 0.06));
  const canvasSize = size + canvasPad * 2;
  const cx = canvasSize / 2;
  const cy = canvasSize / 2;
  const r = size * 0.46;

  const paths = useMemo(() => buildTierPaths(tier, cx, cy, r), [tier, cx, cy, r]);

  // Subtle specular diagonal highlight band clipped inside the medallion face
  const sheenPath = useMemo(() => {
    const builder = Skia.PathBuilder.Make();
    const w = r * 0.42;
    builder.moveTo(cx - r * 1.1, cy - r * 0.25);
    builder.lineTo(cx - r * 0.25, cy - r * 1.1);
    builder.lineTo(cx - r * 0.25 + w, cy - r * 1.1);
    builder.lineTo(cx - r * 1.1 + w, cy - r * 0.25);
    builder.close();
    return builder.build();
  }, [cx, cy, r]);

  const bronzeClipPath = useMemo(() => {
    if (tier !== 'bronze') return null;
    return buildClosedPath(regularPolygonPoints(cx, cy, r * 0.85, 32));
  }, [tier, cx, cy, r]);

  const cardinalDiamonds = useMemo(() => {
    if (!isLegend && tier !== 'silver') return null;
    const dist = isLegend ? r * 0.89 : r * 0.84;
    const dSize = Math.max(2.2, size * 0.036);
    const offsets: Point2D[] = [
      [cx, cy - dist],
      [cx + dist, cy],
      [cx, cy + dist],
      [cx - dist, cy],
    ];
    return offsets.map(([px, py]) => buildClosedPath(diamondPoints(px, py, dSize * 0.72, dSize)));
  }, [isLegend, tier, cx, cy, r, size]);

  const iconSize = Math.max(14, Math.round(size * (tier === 'platinum' ? 0.34 : 0.38)));
  const iconOffsetY = tier === 'platinum' ? -Math.round(size * 0.03) : 0;
  const strokeThin = Math.max(1, size * 0.015);
  const strokeRim = Math.max(1.5, size * 0.028);

  const showCrest = showLevelBadge && typeof level === 'number' && level > 0;
  const crestHeight = Math.max(20, Math.round(size * 0.2));
  const crestFontSize = Math.max(10, Math.round(size * 0.115));

  return (
    <View
      style={[
        styles.wrap,
        {
          width: canvasSize,
          height: canvasSize,
        },
      ]}
    >
      <Canvas style={{ width: canvasSize, height: canvasSize }}>
        {/* Soft atmospheric radial halo for hero celebration/inspect */}
        {showHalo && !isLocked && (
          <Circle cx={cx} cy={cy} r={canvasSize * 0.49}>
            <RadialGradient
              c={vec(cx, cy)}
              r={canvasSize * 0.49}
              colors={[visuals.glow, 'rgba(0,0,0,0)']}
            />
          </Circle>
        )}

        {/* Base silhouette & metallic body */}
        {isLocked ? (
          <Group>
            <Circle cx={cx} cy={cy} r={r} color={visuals.metalMid} />
            <Circle
              cx={cx}
              cy={cy}
              r={r}
              style="stroke"
              strokeWidth={strokeRim}
              color={visuals.rimDark}
            >
              <DashPathEffect intervals={[Math.max(4, size * 0.06), Math.max(3, size * 0.045)]} />
            </Circle>
            <Circle
              cx={cx}
              cy={cy}
              r={r * 0.78}
              style="stroke"
              strokeWidth={strokeThin}
              color={visuals.border}
            />
          </Group>
        ) : tier === 'bronze' ? (
          <Group>
            {/* Outer hammered rim */}
            <Circle cx={cx} cy={cy} r={r}>
              <LinearGradient
                start={vec(cx - r, cy - r)}
                end={vec(cx + r, cy + r)}
                colors={[visuals.rimLight, visuals.metalMid, visuals.rimDark]}
              />
            </Circle>
            {/* Recessed inner coin face */}
            <Circle cx={cx} cy={cy} r={r * 0.85}>
              <LinearGradient
                start={vec(cx - r * 0.8, cy - r * 0.8)}
                end={vec(cx + r * 0.8, cy + r * 0.8)}
                colors={[visuals.metalLight, visuals.metalMid, visuals.metalDark]}
              />
            </Circle>
            {/* Stitched cartographer inner ring */}
            <Circle
              cx={cx}
              cy={cy}
              r={r * 0.74}
              style="stroke"
              strokeWidth={strokeThin}
              color="rgba(255,255,255,0.42)"
            >
              <DashPathEffect intervals={[Math.max(3, size * 0.04), Math.max(2.5, size * 0.03)]} />
            </Circle>
            {/* Specular sheen */}
            {bronzeClipPath && (
              <Group clip={bronzeClipPath}>
                <Path path={sheenPath} color="rgba(255,255,255,0.18)" />
              </Group>
            )}
          </Group>
        ) : (
          <Group>
            {/* Outer metallic rim silhouette */}
            {paths.outer && (
              <Path path={paths.outer}>
                <LinearGradient
                  start={vec(cx - r, cy - r)}
                  end={vec(cx + r, cy + r)}
                  colors={[
                    visuals.rimLight,
                    isLegend ? visuals.accent : visuals.metalMid,
                    visuals.rimDark,
                  ]}
                />
              </Path>
            )}

            {/* Inner beveled body */}
            {paths.bevel && (
              <Path path={paths.bevel}>
                <LinearGradient
                  start={vec(cx - r * 0.85, cy - r * 0.85)}
                  end={vec(cx + r * 0.85, cy + r * 0.85)}
                  colors={[visuals.metalLight, visuals.metalMid, visuals.metalDark]}
                />
              </Path>
            )}

            {/* Inner decorative line (shape-matched or embossed circular core) */}
            {paths.inner ? (
              <Path
                path={paths.inner}
                style="stroke"
                strokeWidth={strokeThin}
                color="rgba(255,255,255,0.38)"
              />
            ) : (
              <>
                <Circle cx={cx} cy={cy} r={r * 0.72}>
                  <LinearGradient
                    start={vec(cx - r * 0.7, cy - r * 0.7)}
                    end={vec(cx + r * 0.7, cy + r * 0.7)}
                    colors={[visuals.metalLight, visuals.metalMid, visuals.metalDark]}
                  />
                </Circle>
                <Circle
                  cx={cx}
                  cy={cy}
                  r={r * 0.72}
                  style="stroke"
                  strokeWidth={strokeThin}
                  color={isLegend ? visuals.rimLight : 'rgba(255,255,255,0.45)'}
                />
                {isLegend && (
                  <Circle
                    cx={cx}
                    cy={cy}
                    r={r * 0.63}
                    style="stroke"
                    strokeWidth={Math.max(0.8, strokeThin * 0.7)}
                    color="rgba(246, 211, 119, 0.45)"
                  >
                    <DashPathEffect
                      intervals={[Math.max(2.5, size * 0.03), Math.max(2, size * 0.025)]}
                    />
                  </Circle>
                )}
              </>
            )}

            {/* Specular diagonal sheen clipped to beveled body */}
            {paths.bevel && (
              <Group clip={paths.bevel}>
                <Path
                  path={sheenPath}
                  color={isLegend ? 'rgba(246, 211, 119, 0.14)' : 'rgba(255,255,255,0.2)'}
                />
              </Group>
            )}

            {/* Cardinal compass diamonds for Silver & Legend */}
            {cardinalDiamonds &&
              cardinalDiamonds.map((dPath, i) => (
                <Path
                  key={i}
                  path={dPath}
                  color={isLegend ? visuals.rimLight : 'rgba(255,255,255,0.72)'}
                />
              ))}
          </Group>
        )}
      </Canvas>

      {/* Crisp centered vector icon */}
      <View
        pointerEvents="none"
        style={[
          styles.iconOverlay,
          {
            transform: [{ translateY: iconOffsetY }],
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={iconSize}
          color={visuals.text}
          style={!isLocked ? styles.iconShadow : undefined}
        />
      </View>

      {/* Engraved level crest pill */}
      {showCrest && (
        <View
          pointerEvents="none"
          style={[
            styles.levelCrest,
            {
              bottom: Math.max(0, canvasPad - Math.round(crestHeight * 0.28)),
              minWidth: Math.round(crestHeight * 1.45),
              height: crestHeight,
              borderRadius: crestHeight / 2,
              paddingHorizontal: Math.max(6, Math.round(size * 0.065)),
              backgroundColor: isLegend ? visuals.accent : COLORS.bgInk,
              borderColor: isLegend ? COLORS.bgInk : visuals.rimLight,
            },
          ]}
        >
          <Text
            style={[
              styles.levelCrestText,
              {
                fontSize: crestFontSize,
                color: isLegend ? COLORS.bgInk : visuals.rimLight,
              },
            ]}
            numberOfLines={1}
          >
            Lv.{level}
          </Text>
        </View>
      )}
    </View>
  );
};

export const MasteryMedal = React.memo(MasteryMedalBase);

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconShadow: {
    textShadowColor: 'rgba(28, 27, 24, 0.28)',
    textShadowOffset: { width: 0, height: 1.5 },
    textShadowRadius: 3,
  },
  levelCrest: {
    position: 'absolute',
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  levelCrestText: {
    fontWeight: '800',
    letterSpacing: 0.2,
    fontVariant: ['tabular-nums'],
  },
});
