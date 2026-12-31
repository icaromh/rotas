import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Canvas, Circle, Path, Skia, type SkPath } from '@shopify/react-native-skia';
import { useTranslation } from 'react-i18next';
import type { LocalActivity } from '@rotas/core';
import type { CatId } from '../utils/catEncounters';
import {
  computeActivityNewAreaPct,
  computeActivityViewportBounds,
  countryCodeToFlag,
  fetchActivitySurroundingRoadsForShare,
  formatActivityDistanceKm,
  formatCityDeltaBadge,
  formatNewAreaPct,
  formatNewStreetsDelta,
  projectActivityShareArtwork,
} from '../utils/activityShareGeometry';
import { useMobileStore } from '../store/useMobileStore';
import { COLORS, RADIUS } from '../theme/tokens';
import { ShareCardCarouselSheet, type ShareCarouselSlide } from './ShareCardCarouselSheet';

const CAPPUCCINO_IMG = require('../../assets/mascot/splash-mascot.png');
const LIMONCELLO_IMG = require('../../assets/mascot/limoncello.png');

export interface ActivityShareData {
  activityId?: string;
  title: string;
  sport?: string;
  dateLabel: string;
  totalKm: number;
  newKm?: number;
  /** Percentage of this activity that explored brand-new streets (0..100) */
  newAreaPct?: number;
  cityName?: string;
  cityCountry?: string;
  cityDeltaPct?: number;
  explorerLevel?: number;
  discoveredCats?: CatId[];
  routes: Array<[number, number][]>;
  activityCount?: number;
}

interface ActivityShareModalProps {
  visible: boolean;
  activity: ActivityShareData | null;
  onClose: () => void;
}

function buildSkiaPathFromPolylines(lines: Array<Array<[number, number]>>) {
  const builder = Skia.PathBuilder.Make();
  for (const pts of lines) {
    if (pts.length < 2) continue;
    builder.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      builder.lineTo(pts[i][0], pts[i][1]);
    }
  }
  return builder.build();
}

function sportMeta(sport?: string): {
  icon: 'bicycle' | 'walk' | 'footsteps' | 'compass';
  key: 'bike' | 'run' | 'walk' | 'activity';
} {
  const s = (sport || '').toLowerCase();
  if (s.includes('bike') || s.includes('ride') || s.includes('cycl')) {
    return { icon: 'bicycle', key: 'bike' };
  }
  if (s.includes('run')) {
    return { icon: 'footsteps', key: 'run' };
  }
  if (s.includes('walk') || s.includes('hike')) {
    return { icon: 'walk', key: 'walk' };
  }
  return { icon: 'compass', key: 'activity' };
}

interface BuiltActivityPaths {
  routePath: SkPath;
  surroundingPath: SkPath;
  exploredContextPath: SkPath;
  startPoint: [number, number] | null;
  endPoint: [number, number] | null;
  hasRoute: boolean;
  hasSurrounds: boolean;
  hasExploredContext: boolean;
}

interface ActivityRouteCanvasProps {
  routes: Array<[number, number][]>;
  surroundingSegments?: [[number, number], [number, number]][];
  contextActivities?: LocalActivity[];
  excludeActivityIds?: string[];
  width: number;
  height: number;
  padding: number;
  routeStroke: string;
  routeCasing: string;
  startDotColor: string;
  surroundingColor?: string;
  exploredContextColor?: string;
  showMarkers?: boolean;
  strokeWidth?: number;
  sharedPathCache?: Map<string, BuiltActivityPaths>;
}

const ActivityRouteCanvas = React.memo(function ActivityRouteCanvas({
  routes,
  surroundingSegments,
  contextActivities,
  excludeActivityIds,
  width,
  height,
  padding,
  routeStroke,
  routeCasing,
  startDotColor,
  surroundingColor,
  exploredContextColor,
  showMarkers = true,
  strokeWidth = 3.2,
  sharedPathCache,
}: ActivityRouteCanvasProps) {
  const artwork = useMemo(() => {
    const cacheKey = `${width}x${height}:${padding}:${routes.length}:${surroundingSegments?.length ?? 0}:${contextActivities?.length ?? 0}`;
    const cached = sharedPathCache?.get(cacheKey);
    if (cached) return cached;

    const projected = projectActivityShareArtwork({
      routes,
      surroundingSegments,
      contextActivities,
      excludeActivityIds,
      width,
      height,
      padding,
    });
    const built: BuiltActivityPaths = {
      routePath: buildSkiaPathFromPolylines(projected.polylines),
      surroundingPath: buildSkiaPathFromPolylines(projected.surroundingLines),
      exploredContextPath: buildSkiaPathFromPolylines(projected.exploredContextLines),
      startPoint: projected.startPoint,
      endPoint: projected.endPoint,
      hasRoute: projected.hasRoute,
      hasSurrounds: projected.surroundingLines.length > 0,
      hasExploredContext: projected.exploredContextLines.length > 0,
    };
    if (sharedPathCache) {
      if (sharedPathCache.size >= 4) {
        const oldest = sharedPathCache.keys().next().value;
        if (oldest) sharedPathCache.delete(oldest);
      }
      sharedPathCache.set(cacheKey, built);
    }
    return built;
  }, [
    routes,
    surroundingSegments,
    contextActivities,
    excludeActivityIds,
    width,
    height,
    padding,
    sharedPathCache,
  ]);

  if (!artwork.hasRoute) {
    return (
      <View style={[styles.emptyRoutePlaceholder, { width, height }]}>
        <Ionicons name="map-outline" size={24} color="rgba(168,162,158,0.7)" />
      </View>
    );
  }

  return (
    <Canvas style={{ width, height }}>
      {artwork.hasSurrounds && surroundingColor && (
        <Path
          path={artwork.surroundingPath}
          color={surroundingColor}
          style="stroke"
          strokeWidth={0.85}
          strokeCap="round"
        />
      )}
      {artwork.hasExploredContext && exploredContextColor && (
        <Path
          path={artwork.exploredContextPath}
          color={exploredContextColor}
          style="stroke"
          strokeWidth={1.6}
          strokeCap="round"
          strokeJoin="round"
        />
      )}
      <Path
        path={artwork.routePath}
        color={routeCasing}
        style="stroke"
        strokeWidth={strokeWidth * 2.1}
        strokeCap="round"
        strokeJoin="round"
      />
      <Path
        path={artwork.routePath}
        color={routeStroke}
        style="stroke"
        strokeWidth={strokeWidth}
        strokeCap="round"
        strokeJoin="round"
      />
      {showMarkers && artwork.startPoint && (
        <>
          <Circle cx={artwork.startPoint[0]} cy={artwork.startPoint[1]} r={5} color="#FFFFFF" />
          <Circle
            cx={artwork.startPoint[0]}
            cy={artwork.startPoint[1]}
            r={3.2}
            color={startDotColor}
          />
        </>
      )}
      {showMarkers && artwork.endPoint && (
        <>
          <Circle cx={artwork.endPoint[0]} cy={artwork.endPoint[1]} r={5} color="#FFFFFF" />
          <Circle cx={artwork.endPoint[0]} cy={artwork.endPoint[1]} r={3.2} color={routeStroke} />
        </>
      )}
    </Canvas>
  );
});

export const ActivityShareModal: React.FC<ActivityShareModalProps> = ({
  visible,
  activity,
  onClose,
}) => {
  const { t } = useTranslation();
  const allActivities = useMobileStore((s) => s.activities);
  const pathCacheRef = useRef<Map<string, BuiltActivityPaths>>(new Map());
  const [fetchedSurrounds, setFetchedSurrounds] = useState<{
    key: string;
    segments: [[number, number], [number, number]][];
  } | null>(null);
  const [loadingSurrounds, setLoadingSurrounds] = useState(false);

  const activityKey = activity
    ? `${activity.activityId || activity.title}:${activity.routes.length}:${activity.routes[0]?.length ?? 0}`
    : '';

  useEffect(() => {
    pathCacheRef.current.clear();
  }, [activityKey, visible]);

  useEffect(() => {
    if (!visible || !activity || activity.routes.length === 0) return;
    // Compute representative viewport bounds matching the full card map frame (with generous surrounding padding)
    const viewportBounds = computeActivityViewportBounds(activity.routes, 240, 260, 24);
    if (!viewportBounds) return;
    let active = true;
    const kickOff = setTimeout(() => {
      if (active) setLoadingSurrounds(true);
      void fetchActivitySurroundingRoadsForShare(viewportBounds)
        .then((segs) => {
          if (active) setFetchedSurrounds({ key: activityKey, segments: segs });
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoadingSurrounds(false);
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(kickOff);
    };
  }, [visible, activity, activityKey]);

  const effectiveSurrounds =
    fetchedSurrounds?.key === activityKey ? fetchedSurrounds.segments : undefined;

  const activityId = activity?.activityId;
  const excludeActivityIds = useMemo(() => (activityId ? [activityId] : undefined), [activityId]);

  const slides: ShareCarouselSlide[] = useMemo(() => {
    if (!activity) return [];
    const newStreetsLabel = formatNewStreetsDelta(activity.newKm);
    const effectiveNewAreaPct =
      typeof activity.newAreaPct === 'number'
        ? activity.newAreaPct
        : computeActivityNewAreaPct(activity.newKm, activity.totalKm);
    const newAreaPctLabel = formatNewAreaPct(effectiveNewAreaPct);
    const cityDeltaLabel = formatCityDeltaBadge(activity.cityName, activity.cityDeltaPct);
    const flag = countryCodeToFlag(activity.cityCountry);
    const sport = sportMeta(activity.sport);
    const featuredCat: CatId | null =
      activity.discoveredCats && activity.discoveredCats.length > 0
        ? activity.discoveredCats.includes('limoncello')
          ? 'limoncello'
          : activity.discoveredCats[0]
        : null;

    const eyebrowLabel =
      activity.activityCount && activity.activityCount > 1
        ? `${t('syncSummary.batchTitle', { count: activity.activityCount })} · ${activity.dateLabel}`
        : `${t(`shareCard.sport.${sport.key}`)} · ${activity.dateLabel}`;

    const renderFullCard = (isDark: boolean, width: number, height: number) => {
      const cardBg = isDark ? '#1C1B18' : COLORS.bgCanvas;
      const cardBorder = isDark ? 'rgba(255,255,255,0.12)' : COLORS.borderSubtle;
      const titleColor = isDark ? '#F7F4EE' : COLORS.textPrimary;
      const subColor = isDark ? '#A8A29E' : COLORS.textSecondary;
      const mapBg = isDark ? '#141311' : '#FFFFFF';
      const surroundingColor = isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(120, 113, 108, 0.30)';
      const exploredContextColor = isDark ? 'rgba(34, 197, 94, 0.30)' : 'rgba(22, 163, 74, 0.32)';
      const routeStroke = isDark ? '#F06A57' : '#E05A47';
      const routeCasing = isDark ? 'rgba(240, 106, 87, 0.24)' : 'rgba(224, 90, 71, 0.18)';
      const startDotColor = isDark ? '#4ade80' : COLORS.brandPrimary;
      const accentText = isDark ? '#4ade80' : COLORS.brandPrimary;
      const pillBg = isDark ? 'rgba(255, 255, 255, 0.08)' : COLORS.bgSurfaceMuted;
      const canvasW = Math.max(100, width - 28);
      const canvasH = Math.max(100, Math.round(height * 0.5));

      return (
        <View
          style={[
            styles.storyCard,
            { width, height, backgroundColor: cardBg, borderColor: cardBorder },
          ]}
        >
          <View style={styles.cardHeader}>
            <View style={styles.eyebrowRow}>
              <Ionicons name={sport.icon} size={10} color={subColor} />
              <Text style={[styles.cardEyebrow, { color: subColor }]} numberOfLines={1}>
                {eyebrowLabel.toUpperCase()}
              </Text>
            </View>
            <Text style={[styles.cardTitle, { color: titleColor }]} numberOfLines={2}>
              {activity.title}
            </Text>
            {cityDeltaLabel && (
              <View style={[styles.cityDeltaPill, { backgroundColor: pillBg }]}>
                <Ionicons name="sparkles" size={10} color={accentText} />
                <Text style={[styles.cityDeltaText, { color: accentText }]} numberOfLines={1}>
                  {flag ? `${flag} ${cityDeltaLabel}` : cityDeltaLabel}
                </Text>
              </View>
            )}
          </View>

          <View
            style={[
              styles.mapFrame,
              { width: canvasW, height: canvasH, backgroundColor: mapBg, borderColor: cardBorder },
            ]}
          >
            <ActivityRouteCanvas
              routes={activity.routes}
              surroundingSegments={effectiveSurrounds}
              contextActivities={allActivities}
              excludeActivityIds={excludeActivityIds}
              width={canvasW}
              height={canvasH}
              padding={24}
              routeStroke={routeStroke}
              routeCasing={routeCasing}
              startDotColor={startDotColor}
              surroundingColor={surroundingColor}
              exploredContextColor={exploredContextColor}
              sharedPathCache={pathCacheRef.current}
            />
            {loadingSurrounds && (
              <View style={styles.gridLoadingBadge}>
                <ActivityIndicator size="small" color={COLORS.brandPrimary} />
              </View>
            )}
            {featuredCat && (
              <View
                style={[
                  styles.catStamp,
                  featuredCat === 'limoncello' ? styles.catStampRare : styles.catStampDaily,
                ]}
              >
                <Image
                  source={featuredCat === 'limoncello' ? LIMONCELLO_IMG : CAPPUCCINO_IMG}
                  style={styles.catStampImg}
                  resizeMode="contain"
                />
                <Text
                  style={[
                    styles.catStampText,
                    featuredCat === 'limoncello' && { color: '#92400e' },
                  ]}
                  numberOfLines={1}
                >
                  {featuredCat === 'limoncello' ? 'Limoncello' : 'Cappuccino'}
                </Text>
              </View>
            )}
          </View>

          <View style={styles.cardFooter}>
            <View style={styles.statsGrid}>
              <View style={styles.statCol}>
                <Text style={[styles.cardStatLabel, { color: subColor }]} numberOfLines={1}>
                  {t('shareCard.distanceLabel')}
                </Text>
                <Text style={[styles.cardStatValue, { color: titleColor }]} numberOfLines={1}>
                  {formatActivityDistanceKm(activity.totalKm)}
                </Text>
              </View>
              {newAreaPctLabel ? (
                <View style={styles.statCol}>
                  <Text style={[styles.cardStatLabel, { color: subColor }]} numberOfLines={1}>
                    {t('shareCard.newAreaLabel')}
                  </Text>
                  <View style={styles.newAreaValueRow}>
                    <Text style={[styles.cardStatValue, { color: accentText }]} numberOfLines={1}>
                      {newAreaPctLabel}
                    </Text>
                    {newStreetsLabel ? (
                      <Text
                        style={[styles.cardStatSubValue, { color: subColor }]}
                        numberOfLines={1}
                      >
                        {newStreetsLabel}
                      </Text>
                    ) : null}
                  </View>
                </View>
              ) : newStreetsLabel ? (
                <View style={styles.statCol}>
                  <Text style={[styles.cardStatLabel, { color: subColor }]} numberOfLines={1}>
                    {t('shareCard.newStreetsLabel')}
                  </Text>
                  <Text style={[styles.cardStatValue, { color: accentText }]} numberOfLines={1}>
                    {newStreetsLabel}
                  </Text>
                </View>
              ) : null}
              {typeof activity.explorerLevel === 'number' && activity.explorerLevel > 0 ? (
                <View
                  style={[
                    styles.cardLevelPill,
                    {
                      backgroundColor: isDark ? 'rgba(217, 155, 38, 0.18)' : COLORS.rewardGoldSoft,
                    },
                  ]}
                >
                  <Ionicons name="shield-checkmark" size={10} color={COLORS.rewardGold} />
                  <Text
                    style={[
                      styles.cardLevelText,
                      { color: isDark ? COLORS.rewardGold : COLORS.rewardGoldText },
                    ]}
                    numberOfLines={1}
                  >
                    Lv.{activity.explorerLevel}
                  </Text>
                </View>
              ) : null}
            </View>
            <View style={[styles.cardWatermarkRow, { borderTopColor: cardBorder }]}>
              <Text style={[styles.cardBrand, { color: titleColor }]}>rotas.cc</Text>
              <Text style={[styles.cardTagline, { color: subColor }]} numberOfLines={1}>
                {t('shareCard.tagline')}
              </Text>
            </View>
          </View>
        </View>
      );
    };

    return [
      {
        id: 'paper',
        label: t('shareCard.themePaper'),
        isSticker: false,
        renderCard: ({ width, height }) => renderFullCard(false, width, height),
      },
      {
        id: 'dark',
        label: t('shareCard.themeDark'),
        isSticker: false,
        renderCard: ({ width, height }) => renderFullCard(true, width, height),
      },
      {
        id: 'sticker-stack',
        label: t('shareCard.themeStickerStack'),
        isSticker: true,
        renderCard: ({ width, height }) => {
          const mapSize = Math.round(Math.min(width - 42, height * 0.34));
          return (
            <View style={[styles.stickerStackCard, { width, height }]}>
              <View style={styles.stickerStatsCol}>
                <View style={styles.stickerStatBlock}>
                  <Text style={styles.stickerLabel} numberOfLines={1}>
                    {t('shareCard.distanceLabel')}
                  </Text>
                  <Text style={styles.stickerHeroValue} numberOfLines={1}>
                    {formatActivityDistanceKm(activity.totalKm)}
                  </Text>
                </View>
                {newAreaPctLabel ? (
                  <View style={styles.stickerStatBlock}>
                    <Text style={styles.stickerLabel} numberOfLines={1}>
                      {t('shareCard.newAreaLabel')}
                    </Text>
                    <Text style={[styles.stickerSubValue, { color: '#4ade80' }]} numberOfLines={1}>
                      {newStreetsLabel
                        ? `${newAreaPctLabel} · ${newStreetsLabel}`
                        : newAreaPctLabel}
                    </Text>
                  </View>
                ) : newStreetsLabel ? (
                  <View style={styles.stickerStatBlock}>
                    <Text style={styles.stickerLabel} numberOfLines={1}>
                      {t('shareCard.newStreetsLabel')}
                    </Text>
                    <Text style={[styles.stickerSubValue, { color: '#4ade80' }]} numberOfLines={1}>
                      {newStreetsLabel}
                    </Text>
                  </View>
                ) : null}
                {cityDeltaLabel ? (
                  <View style={styles.stickerStatBlock}>
                    <Text style={styles.stickerCityDelta} numberOfLines={1}>
                      {flag ? `${flag} ${cityDeltaLabel}` : cityDeltaLabel}
                    </Text>
                  </View>
                ) : null}
              </View>

              <ActivityRouteCanvas
                routes={activity.routes}
                width={mapSize}
                height={mapSize}
                padding={10}
                routeStroke="#F06A57"
                routeCasing="rgba(0,0,0,0.68)"
                startDotColor="#4ade80"
                showMarkers={false}
                strokeWidth={3.4}
              />

              <Text style={styles.stickerBrand}>rotas.cc</Text>
            </View>
          );
        },
      },
      {
        id: 'sticker-compact',
        label: t('shareCard.themeStickerCompact'),
        isSticker: true,
        renderCard: ({ width, height }) => {
          const miniSize = 30;
          return (
            <View style={[styles.stickerCompactCard, { width, height }]}>
              <View style={styles.compactInner}>
                <View style={styles.compactBrandRow}>
                  <View style={styles.compactMiniFrame}>
                    <ActivityRouteCanvas
                      routes={activity.routes}
                      width={miniSize}
                      height={miniSize}
                      padding={4}
                      routeStroke="#F06A57"
                      routeCasing="rgba(0,0,0,0.5)"
                      startDotColor="#4ade80"
                      showMarkers={false}
                      strokeWidth={2}
                    />
                  </View>
                  <Text style={styles.compactBrandText}>rotas.cc</Text>
                </View>
                <View style={styles.compactMetricsRow}>
                  <View style={styles.compactMetric}>
                    <Text style={styles.compactLabel} numberOfLines={1}>
                      {t('shareCard.distanceLabel')}
                    </Text>
                    <Text style={styles.compactValue} numberOfLines={1}>
                      {formatActivityDistanceKm(activity.totalKm)}
                    </Text>
                  </View>
                  {newAreaPctLabel ? (
                    <View style={styles.compactMetric}>
                      <Text style={styles.compactLabel} numberOfLines={1}>
                        {t('shareCard.newAreaLabel')}
                      </Text>
                      <Text style={[styles.compactValue, { color: '#4ade80' }]} numberOfLines={1}>
                        {newAreaPctLabel}
                      </Text>
                    </View>
                  ) : newStreetsLabel ? (
                    <View style={styles.compactMetric}>
                      <Text style={styles.compactLabel} numberOfLines={1}>
                        {t('shareCard.newStreetsLabel')}
                      </Text>
                      <Text style={[styles.compactValue, { color: '#4ade80' }]} numberOfLines={1}>
                        {newStreetsLabel}
                      </Text>
                    </View>
                  ) : null}
                  {activity.cityName &&
                  typeof activity.cityDeltaPct === 'number' &&
                  activity.cityDeltaPct > 0 ? (
                    <View style={styles.compactMetric}>
                      <Text style={styles.compactLabel} numberOfLines={1}>
                        {activity.cityName}
                      </Text>
                      <Text style={styles.compactValue} numberOfLines={1}>
                        +
                        {activity.cityDeltaPct < 0.1
                          ? activity.cityDeltaPct.toFixed(3)
                          : activity.cityDeltaPct.toFixed(2)}
                        %
                      </Text>
                    </View>
                  ) : newAreaPctLabel && newStreetsLabel ? (
                    <View style={styles.compactMetric}>
                      <Text style={styles.compactLabel} numberOfLines={1}>
                        {t('shareCard.newStreetsLabel')}
                      </Text>
                      <Text style={styles.compactValue} numberOfLines={1}>
                        {newStreetsLabel}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </View>
          );
        },
      },
    ];
  }, [activity, allActivities, effectiveSurrounds, excludeActivityIds, loadingSurrounds, t]);

  if (!visible || !activity) return null;

  return (
    <ShareCardCarouselSheet
      visible={visible}
      title={t('shareCard.activityTitle')}
      fileLabel={activity.title}
      fileSuffix="activity"
      dialogTitle={t('shareCard.activityDialogTitle', { title: activity.title })}
      slides={slides}
      onClose={onClose}
    />
  );
};

const styles = StyleSheet.create({
  storyCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  cardHeader: {
    gap: 4,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  cardEyebrow: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.6,
    flex: 1,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.3,
    lineHeight: 19,
  },
  cityDeltaPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    marginTop: 1,
  },
  cityDeltaText: {
    fontSize: 9,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  mapFrame: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  emptyRoutePlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridLoadingBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(247, 244, 238, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  catStamp: {
    position: 'absolute',
    top: 6,
    right: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  catStampDaily: {
    backgroundColor: 'rgba(247, 244, 238, 0.94)',
    borderColor: '#c7dec2',
  },
  catStampRare: {
    backgroundColor: 'rgba(255, 251, 235, 0.96)',
    borderColor: '#fbbf24',
  },
  catStampImg: {
    width: 16,
    height: 16,
  },
  catStampText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#2f4b2c',
  },
  cardFooter: {
    gap: 8,
  },
  statsGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  statCol: {
    flexShrink: 1,
  },
  cardStatLabel: {
    fontSize: 8,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  cardStatValue: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginTop: 1,
  },
  newAreaValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    marginTop: 1,
  },
  cardStatSubValue: {
    fontSize: 9,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  cardLevelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  cardLevelText: {
    fontSize: 9,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  cardWatermarkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
  },
  cardBrand: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  cardTagline: {
    fontSize: 9,
    fontWeight: '500',
  },
  stickerStackCard: {
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 22,
    paddingHorizontal: 14,
  },
  stickerStatsCol: {
    alignItems: 'center',
    gap: 8,
  },
  stickerStatBlock: {
    alignItems: 'center',
  },
  stickerLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.88)',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  stickerHeroValue: {
    fontSize: 26,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  stickerSubValue: {
    fontSize: 19,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  stickerCityDelta: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  stickerBrand: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.2,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  stickerCompactCard: {
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  compactInner: {
    width: '100%',
    gap: 10,
  },
  compactBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  compactMiniFrame: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: 'rgba(20, 19, 17, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactBrandText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.2,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  compactMetricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  compactMetric: {
    flex: 1,
  },
  compactLabel: {
    fontSize: 9,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.8)',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  compactValue: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    marginTop: 1,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
});
