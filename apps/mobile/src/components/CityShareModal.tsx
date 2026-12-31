import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Canvas, Group, Path, Skia, type SkPath } from '@shopify/react-native-skia';
import { useTranslation } from 'react-i18next';
import type { LocalActivity } from '@rotas/core';
import type { CachedCityAnalyticsRow } from '../storage/db';
import { fetchCityStreetGridForShare, projectCityShareArtwork } from '../utils/cityShareGeometry';
import { COLORS, RADIUS } from '../theme/tokens';
import { ShareCardCarouselSheet, type ShareCarouselSlide } from './ShareCardCarouselSheet';

interface CityShareModalProps {
  visible: boolean;
  city: CachedCityAnalyticsRow | null;
  countryFlag: string;
  countryName: string;
  explorerLevel: number;
  activities: LocalActivity[];
  coveredSegments?: [[number, number], [number, number]][];
  uncoveredSegments?: [[number, number], [number, number]][];
  onClose: () => void;
}

function buildSkiaPathFromLines(lines: Array<Array<[number, number]>>, close = false) {
  const builder = Skia.PathBuilder.Make();
  for (const pts of lines) {
    if (pts.length < 2) continue;
    builder.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      builder.lineTo(pts[i][0], pts[i][1]);
    }
    if (close) builder.close();
  }
  return builder.build();
}

interface BuiltCityPaths {
  boundaryPath: SkPath;
  uncoveredPath: SkPath;
  exploredPath: SkPath;
  hasBoundary: boolean;
}

interface CityArtworkCanvasProps {
  city: CachedCityAnalyticsRow;
  activities: LocalActivity[];
  coveredSegments?: [[number, number], [number, number]][];
  uncoveredSegments?: [[number, number], [number, number]][];
  width: number;
  height: number;
  padding: number;
  uncoveredColor: string;
  exploredColor: string;
  boundaryColor: string;
  strokeScale?: number;
  sharedPathCache?: Map<string, BuiltCityPaths>;
}

const CityArtworkCanvas = React.memo(function CityArtworkCanvas({
  city,
  activities,
  coveredSegments,
  uncoveredSegments,
  width,
  height,
  padding,
  uncoveredColor,
  exploredColor,
  boundaryColor,
  strokeScale = 1,
  sharedPathCache,
}: CityArtworkCanvasProps) {
  const artwork = useMemo(() => {
    const cacheKey = `${city.divisionId}:${width}x${height}:${padding}:${coveredSegments?.length ?? 0}:${uncoveredSegments?.length ?? 0}:${activities.length}`;
    const cached = sharedPathCache?.get(cacheKey);
    if (cached) return cached;

    const projected = projectCityShareArtwork({
      geometry: city.geometry,
      bbox: city.bbox,
      activities,
      coveredSegments,
      uncoveredSegments,
      width,
      height,
      padding,
    });
    const built: BuiltCityPaths = {
      boundaryPath: buildSkiaPathFromLines(projected.boundaryRings, true),
      uncoveredPath: buildSkiaPathFromLines(projected.uncoveredLines, false),
      exploredPath: buildSkiaPathFromLines(projected.exploredLines, false),
      hasBoundary: projected.hasBoundary,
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
    city,
    activities,
    coveredSegments,
    uncoveredSegments,
    width,
    height,
    padding,
    sharedPathCache,
  ]);

  return (
    <Canvas style={{ width, height }}>
      <Group clip={artwork.hasBoundary ? artwork.boundaryPath : undefined}>
        <Path
          path={artwork.uncoveredPath}
          color={uncoveredColor}
          style="stroke"
          strokeWidth={0.85 * strokeScale}
          strokeCap="round"
        />
        <Path
          path={artwork.exploredPath}
          color={exploredColor}
          style="stroke"
          strokeWidth={2.2 * strokeScale}
          strokeCap="round"
          strokeJoin="round"
        />
      </Group>
      {artwork.hasBoundary && (
        <Path
          path={artwork.boundaryPath}
          color={boundaryColor}
          style="stroke"
          strokeWidth={1.6 * strokeScale}
          strokeJoin="round"
        />
      )}
    </Canvas>
  );
});

export const CityShareModal: React.FC<CityShareModalProps> = ({
  visible,
  city,
  countryFlag,
  countryName,
  explorerLevel,
  activities,
  coveredSegments,
  uncoveredSegments,
  onClose,
}) => {
  const { t } = useTranslation();
  const [fetchedGrid, setFetchedGrid] = useState<{
    cityKey: string;
    segments: [[number, number], [number, number]][];
  } | null>(null);
  const [loadingGrid, setLoadingGrid] = useState(false);
  const pathCacheRef = useRef<Map<string, BuiltCityPaths>>(new Map());

  const cityKey = city ? (city.divisionName || city.divisionId).toLowerCase().trim() : '';

  useEffect(() => {
    pathCacheRef.current.clear();
  }, [cityKey, visible]);

  useEffect(() => {
    if (!visible || !city || !city.bbox) return;
    if (uncoveredSegments && uncoveredSegments.length > 0) return;
    let active = true;
    const kickOff = setTimeout(() => {
      if (active) setLoadingGrid(true);
      void fetchCityStreetGridForShare(cityKey, city.geometry, city.bbox)
        .then((segs) => {
          if (active) setFetchedGrid({ cityKey, segments: segs });
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoadingGrid(false);
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(kickOff);
    };
  }, [visible, city, cityKey, uncoveredSegments]);

  const effectiveUncovered =
    uncoveredSegments && uncoveredSegments.length > 0
      ? uncoveredSegments
      : fetchedGrid?.cityKey === cityKey
        ? fetchedGrid.segments
        : undefined;

  const slides: ShareCarouselSlide[] = useMemo(() => {
    if (!city) return [];
    const pct = city.totalMeters > 0 ? (city.coveredMeters / city.totalMeters) * 100 : 0;
    const coveredKm = (city.coveredMeters / 1000).toFixed(1);
    const totalKm = (city.totalMeters / 1000).toFixed(1);

    const renderFullCard = (isDark: boolean, width: number, height: number) => {
      const cardBg = isDark ? '#1C1B18' : COLORS.bgCanvas;
      const cardBorder = isDark ? 'rgba(255,255,255,0.12)' : COLORS.borderSubtle;
      const titleColor = isDark ? '#F7F4EE' : COLORS.textPrimary;
      const subColor = isDark ? '#A8A29E' : COLORS.textSecondary;
      const accentPct = isDark ? '#4ade80' : COLORS.brandPrimary;
      const barTrack = isDark ? 'rgba(255,255,255,0.14)' : COLORS.bgSurfaceMuted;
      const mapBg = isDark ? '#141311' : '#FFFFFF';
      const uncoveredColor = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(120,113,108,0.34)';
      const exploredColor = isDark ? '#22c55e' : '#16a34a';
      const canvasW = Math.max(100, width - 28);
      const canvasH = Math.max(100, Math.round(height * 0.53));

      return (
        <View
          style={[
            styles.storyCard,
            { width, height, backgroundColor: cardBg, borderColor: cardBorder },
          ]}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardEyebrow, { color: subColor }]} numberOfLines={1}>
              {countryFlag} {countryName.toUpperCase()}
            </Text>
            <View style={styles.cardTitleRow}>
              <Text style={[styles.cardCityName, { color: titleColor }]} numberOfLines={1}>
                {city.divisionName}
              </Text>
              <Text style={[styles.cardPct, { color: accentPct }]} numberOfLines={1}>
                {pct.toFixed(1)}%
              </Text>
            </View>
            <View style={[styles.cardBarTrack, { backgroundColor: barTrack }]}>
              <View
                style={[
                  styles.cardBarFill,
                  {
                    width: `${Math.max(2, Math.min(100, pct))}%`,
                    backgroundColor: exploredColor,
                  },
                ]}
              />
            </View>
          </View>

          <View
            style={[
              styles.mapFrame,
              { width: canvasW, height: canvasH, backgroundColor: mapBg, borderColor: cardBorder },
            ]}
          >
            <CityArtworkCanvas
              city={city}
              activities={activities}
              coveredSegments={coveredSegments}
              uncoveredSegments={effectiveUncovered}
              width={canvasW}
              height={canvasH}
              padding={10}
              uncoveredColor={uncoveredColor}
              exploredColor={exploredColor}
              boundaryColor={COLORS.rewardGold}
              sharedPathCache={pathCacheRef.current}
            />
            {loadingGrid && (
              <View style={styles.gridLoadingBadge}>
                <ActivityIndicator size="small" color={COLORS.brandPrimary} />
              </View>
            )}
          </View>

          <View style={styles.cardFooter}>
            <View style={styles.cardStatsRow}>
              <View style={{ flexShrink: 1 }}>
                <Text style={[styles.cardStatLabel, { color: subColor }]} numberOfLines={1}>
                  {t('shareCard.streetsExplored')}
                </Text>
                <Text style={[styles.cardStatValue, { color: titleColor }]} numberOfLines={1}>
                  {coveredKm} / {totalKm} km
                </Text>
              </View>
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
                  Lv.{explorerLevel}
                </Text>
              </View>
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
          const mapSize = Math.round(Math.min(width - 40, height * 0.36));
          return (
            <View style={[styles.stickerStackCard, { width, height }]}>
              <View style={styles.stickerStatsCol}>
                <View style={styles.stickerStatBlock}>
                  <Text style={styles.stickerLabel} numberOfLines={1}>
                    {countryFlag ? `${countryFlag} ${city.divisionName}` : city.divisionName}
                  </Text>
                  <Text style={[styles.stickerHeroValue, { color: '#4ade80' }]} numberOfLines={1}>
                    {pct.toFixed(1)}%
                  </Text>
                </View>
                <View style={styles.stickerStatBlock}>
                  <Text style={styles.stickerLabel} numberOfLines={1}>
                    {t('shareCard.streetsExplored')}
                  </Text>
                  <Text style={styles.stickerSubValue} numberOfLines={1}>
                    {coveredKm} / {totalKm} km
                  </Text>
                </View>
              </View>

              <CityArtworkCanvas
                city={city}
                activities={activities}
                coveredSegments={coveredSegments}
                uncoveredSegments={effectiveUncovered}
                width={mapSize}
                height={mapSize}
                padding={8}
                uncoveredColor="rgba(255,255,255,0.28)"
                exploredColor="#22c55e"
                boundaryColor={COLORS.rewardGold}
                strokeScale={0.95}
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
                    <CityArtworkCanvas
                      city={city}
                      activities={activities}
                      coveredSegments={coveredSegments}
                      uncoveredSegments={undefined}
                      width={miniSize}
                      height={miniSize}
                      padding={3}
                      uncoveredColor="transparent"
                      exploredColor="#22c55e"
                      boundaryColor={COLORS.rewardGold}
                      strokeScale={0.65}
                    />
                  </View>
                  <Text style={styles.compactBrandText}>rotas.cc</Text>
                </View>
                <View style={styles.compactMetricsRow}>
                  <View style={styles.compactMetric}>
                    <Text style={styles.compactLabel} numberOfLines={1}>
                      {countryName}
                    </Text>
                    <Text style={styles.compactValue} numberOfLines={1}>
                      {city.divisionName}
                    </Text>
                  </View>
                  <View style={styles.compactMetric}>
                    <Text style={styles.compactLabel} numberOfLines={1}>
                      {t('shareCard.streetsExplored')}
                    </Text>
                    <Text style={[styles.compactValue, { color: '#4ade80' }]} numberOfLines={1}>
                      {pct.toFixed(1)}%
                    </Text>
                  </View>
                  <View style={styles.compactMetric}>
                    <Text style={styles.compactLabel} numberOfLines={1}>
                      {t('shareCard.distanceLabel')}
                    </Text>
                    <Text style={styles.compactValue} numberOfLines={1}>
                      {coveredKm} km
                    </Text>
                  </View>
                </View>
              </View>
            </View>
          );
        },
      },
    ];
  }, [
    city,
    countryFlag,
    countryName,
    explorerLevel,
    activities,
    coveredSegments,
    effectiveUncovered,
    loadingGrid,
    t,
  ]);

  if (!visible || !city) return null;

  return (
    <ShareCardCarouselSheet
      visible={visible}
      title={t('shareCard.title')}
      fileLabel={city.divisionName || 'city'}
      fileSuffix="progress"
      dialogTitle={t('shareCard.dialogTitle', { city: city.divisionName })}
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
  cardEyebrow: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 6,
  },
  cardCityName: {
    flex: 1,
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  cardPct: {
    fontSize: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  cardBarTrack: {
    height: 5,
    borderRadius: 3,
    overflow: 'hidden',
  },
  cardBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  mapFrame: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  gridLoadingBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(247, 244, 238, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardFooter: {
    gap: 8,
  },
  cardStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  cardStatLabel: {
    fontSize: 8,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  cardStatValue: {
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginTop: 1,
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
    gap: 10,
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
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  stickerSubValue: {
    fontSize: 16,
    fontWeight: '800',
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
