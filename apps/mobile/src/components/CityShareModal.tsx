import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  Canvas,
  Group,
  ImageFormat,
  makeImageFromView,
  Path,
  Skia,
} from '@shopify/react-native-skia';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import type { LocalActivity } from '@rotas/core';
import type { CachedCityAnalyticsRow } from '../storage/db';
import { fetchCityStreetGridForShare, projectCityShareArtwork } from '../utils/cityShareGeometry';
import { buildShareFilename, type ShareCardTheme } from '../utils/activityShareGeometry';
import {
  isInstagramStoriesAvailable,
  openInInstagramStories,
  savePngToPhotos,
} from '../utils/instagramShare';
import { COLORS, RADIUS } from '../theme/tokens';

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

function CheckerboardBackdrop({ width, height }: { width: number; height: number }) {
  const tile = 28;
  const cols = Math.ceil(width / tile);
  const rows = Math.ceil(height / tile);
  const cells: React.ReactNode[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if ((r + c) % 2 === 0) continue;
      cells.push(
        <View
          key={`${r}-${c}`}
          style={{
            position: 'absolute',
            left: c * tile,
            top: r * tile,
            width: tile,
            height: tile,
            backgroundColor: 'rgba(28, 27, 24, 0.14)',
          }}
        />,
      );
    }
  }
  return (
    <View
      pointerEvents="none"
      style={[
        styles.checkerWrap,
        {
          width,
          height,
          backgroundColor: '#3A3834',
        },
      ]}
    >
      {cells}
    </View>
  );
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
  const { width: screenW, height: screenH } = useWindowDimensions();
  const cardW = Math.max(180, Math.min(screenW - 44, Math.floor((screenH - 270) * (9 / 16))));
  const cardH = Math.round(cardW * (16 / 9));
  const canvasW = cardW - 32;
  const canvasH = Math.round(cardH * 0.56);
  const [theme, setTheme] = useState<ShareCardTheme>('paper');
  const [sharingMode, setSharingMode] = useState<'ig' | 'sheet' | 'save' | null>(null);
  const [igAvailable, setIgAvailable] = useState(false);
  const [fetchedGrid, setFetchedGrid] = useState<{
    cityKey: string;
    segments: [[number, number], [number, number]][];
  } | null>(null);
  const [loadingGrid, setLoadingGrid] = useState(false);
  const cardRef = useRef<any>(null);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void isInstagramStoriesAvailable().then((ok) => {
      if (!cancelled) setIgAvailable(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const cityKey = city ? (city.divisionName || city.divisionId).toLowerCase().trim() : '';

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

  const artwork = useMemo(() => {
    if (!visible || !city) return null;
    const projected = projectCityShareArtwork({
      geometry: city.geometry,
      bbox: city.bbox,
      activities,
      coveredSegments,
      uncoveredSegments: effectiveUncovered,
      width: canvasW,
      height: canvasH,
      padding: 14,
    });
    return {
      boundaryPath: buildSkiaPathFromLines(projected.boundaryRings, true),
      uncoveredPath: buildSkiaPathFromLines(projected.uncoveredLines, false),
      exploredPath: buildSkiaPathFromLines(projected.exploredLines, false),
      hasBoundary: projected.hasBoundary,
    };
  }, [visible, city, activities, coveredSegments, effectiveUncovered, canvasW, canvasH]);

  if (!visible || !city) return null;

  const pct = city.totalMeters > 0 ? (city.coveredMeters / city.totalMeters) * 100 : 0;
  const coveredKm = (city.coveredMeters / 1000).toFixed(1);
  const totalKm = (city.totalMeters / 1000).toFixed(1);

  const isDark = theme === 'dark';
  const isSticker = theme === 'sticker';
  const cardBg = isSticker ? 'transparent' : isDark ? '#1C1B18' : COLORS.bgCanvas;
  const cardBorder = isSticker
    ? 'transparent'
    : isDark
      ? 'rgba(255,255,255,0.12)'
      : COLORS.borderSubtle;
  const titleColor = isSticker || isDark ? '#F7F4EE' : COLORS.textPrimary;
  const subColor = isSticker ? 'rgba(255,255,255,0.88)' : isDark ? '#A8A29E' : COLORS.textSecondary;
  const accentPct = isDark || isSticker ? '#4ade80' : COLORS.brandPrimary;
  const barTrack = isSticker
    ? 'rgba(255,255,255,0.28)'
    : isDark
      ? 'rgba(255,255,255,0.14)'
      : COLORS.bgSurfaceMuted;
  const mapBg = isSticker ? 'transparent' : isDark ? '#141311' : '#FFFFFF';
  const polyStroke = COLORS.rewardGold;
  const uncoveredColor = isSticker
    ? 'rgba(255,255,255,0.34)'
    : isDark
      ? 'rgba(255,255,255,0.22)'
      : 'rgba(120,113,108,0.34)';
  const exploredColor = isDark || isSticker ? '#22c55e' : '#16a34a';
  const stickerShadow = isSticker ? styles.stickerTextShadow : undefined;

  const renderCardToCachePng = async (): Promise<string> => {
    if (!cardRef.current) {
      throw new Error('Could not capture city progress card.');
    }
    const snapshot = await makeImageFromView(cardRef);
    if (!snapshot) {
      throw new Error('Could not capture city progress card.');
    }
    const readable = snapshot.makeNonTextureImage?.() ?? snapshot;
    const pngBytes = readable.encodeToBytes(ImageFormat.PNG, 100);
    readable.dispose?.();
    if (readable !== snapshot) snapshot.dispose?.();
    if (!pngBytes || pngBytes.length === 0) {
      throw new Error('Could not encode share image.');
    }
    const file = new File(
      Paths.cache,
      buildShareFilename(city.divisionName || 'city', theme, 'progress'),
    );
    file.write(pngBytes);
    return file.uri;
  };

  const handleSaveImage = async () => {
    if (sharingMode || !cardRef.current) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSharingMode('save');
    try {
      const uri = await renderCardToCachePng();
      const result = await savePngToPhotos(uri);
      if (result === 'saved') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert(t('shareCard.savedTitle'), t('shareCard.savedMessage'));
        return;
      }
      if (result === 'denied') {
        Alert.alert(t('shareCard.title'), t('shareCard.photosDenied'));
        return;
      }
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          UTI: 'public.png',
          dialogTitle: t('shareCard.dialogTitle', { city: city.divisionName }),
        });
      } else {
        Alert.alert(t('shareCard.title'), t('shareCard.error'));
      }
    } catch (err) {
      Alert.alert(t('shareCard.title'), err instanceof Error ? err.message : t('shareCard.error'));
    } finally {
      setSharingMode(null);
    }
  };

  const handleShareImage = async () => {
    if (sharingMode || !cardRef.current) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSharingMode('sheet');
    try {
      const uri = await renderCardToCachePng();
      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) {
        Alert.alert(t('shareCard.title'), t('shareCard.unavailable'));
        return;
      }
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        UTI: 'public.png',
        dialogTitle: t('shareCard.dialogTitle', { city: city.divisionName }),
      });
    } catch (err) {
      Alert.alert(t('shareCard.title'), err instanceof Error ? err.message : t('shareCard.error'));
    } finally {
      setSharingMode(null);
    }
  };

  const handleShareInstagram = async () => {
    if (sharingMode || !cardRef.current) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSharingMode('ig');
    try {
      const uri = await renderCardToCachePng();
      const opened = await openInInstagramStories(uri, { asSticker: isSticker });
      if (!opened) {
        const canShare = await Sharing.isAvailableAsync();
        if (canShare) {
          await Sharing.shareAsync(uri, {
            mimeType: 'image/png',
            UTI: 'public.png',
            dialogTitle: t('shareCard.dialogTitle', { city: city.divisionName }),
          });
        } else {
          Alert.alert(t('shareCard.title'), t('shareCard.unavailable'));
        }
      }
    } catch (err) {
      Alert.alert(t('shareCard.title'), err instanceof Error ? err.message : t('shareCard.error'));
    } finally {
      setSharingMode(null);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {t('shareCard.title')}
          </Text>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <Ionicons name="close" size={18} color={COLORS.textPrimary} />
          </Pressable>
        </View>

        {/* Theme Switcher */}
        <View style={styles.themeSegWrap}>
          {(
            [
              { id: 'paper', label: t('shareCard.themePaper') },
              { id: 'dark', label: t('shareCard.themeDark') },
              { id: 'sticker', label: t('shareCard.themeSticker') },
            ] as const
          ).map((opt) => {
            const active = theme === opt.id;
            return (
              <Pressable
                key={opt.id}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setTheme(opt.id);
                }}
                style={[styles.themeSegBtn, active && styles.themeSegBtnActive]}
              >
                <Text
                  style={[styles.themeSegText, active && styles.themeSegTextActive]}
                  numberOfLines={1}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* 9:16 Story Card Preview (captured cleanly via Skia makeImageFromView) */}
        <View style={styles.previewStage}>
          <View style={[styles.previewFrame, { width: cardW, height: cardH }]}>
            {isSticker && <CheckerboardBackdrop width={cardW} height={cardH} />}
            <View
              ref={cardRef}
              collapsable={false}
              style={[
                styles.storyCard,
                {
                  width: cardW,
                  height: cardH,
                  backgroundColor: cardBg,
                  borderColor: cardBorder,
                  borderWidth: isSticker ? 0 : 1,
                },
              ]}
            >
              {/* Card Header */}
              <View style={styles.cardHeader}>
                <Text
                  style={[styles.cardEyebrow, { color: subColor }, stickerShadow]}
                  numberOfLines={1}
                >
                  {countryFlag} {countryName.toUpperCase()}
                </Text>
                <View style={styles.cardTitleRow}>
                  <Text
                    style={[styles.cardCityName, { color: titleColor }, stickerShadow]}
                    numberOfLines={1}
                  >
                    {city.divisionName}
                  </Text>
                  <Text
                    style={[styles.cardPct, { color: accentPct }, stickerShadow]}
                    numberOfLines={1}
                  >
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

              {/* Hero City Map Artwork (NO blue GPS dot, NO UI chrome) */}
              <View
                style={[
                  styles.mapFrame,
                  {
                    width: canvasW,
                    height: canvasH,
                    backgroundColor: mapBg,
                    borderColor: cardBorder,
                    borderWidth: isSticker ? 0 : 1,
                  },
                ]}
              >
                {artwork && (
                  <Canvas style={{ width: canvasW, height: canvasH }}>
                    <Group clip={artwork.hasBoundary ? artwork.boundaryPath : undefined}>
                      <Path
                        path={artwork.uncoveredPath}
                        color={uncoveredColor}
                        style="stroke"
                        strokeWidth={0.85}
                        strokeCap="round"
                      />
                      <Path
                        path={artwork.exploredPath}
                        color={exploredColor}
                        style="stroke"
                        strokeWidth={2.2}
                        strokeCap="round"
                        strokeJoin="round"
                      />
                    </Group>
                    {artwork.hasBoundary && (
                      <Path
                        path={artwork.boundaryPath}
                        color={polyStroke}
                        style="stroke"
                        strokeWidth={1.6}
                        strokeJoin="round"
                      />
                    )}
                  </Canvas>
                )}
                {loadingGrid && (
                  <View style={styles.gridLoadingBadge}>
                    <ActivityIndicator size="small" color={COLORS.brandPrimary} />
                  </View>
                )}
              </View>

              {/* Bottom Stats & Watermark */}
              <View style={styles.cardFooter}>
                <View style={styles.cardStatsRow}>
                  <View>
                    <Text
                      style={[styles.cardStatLabel, { color: subColor }, stickerShadow]}
                      numberOfLines={1}
                    >
                      {t('shareCard.streetsExplored')}
                    </Text>
                    <Text
                      style={[styles.cardStatValue, { color: titleColor }, stickerShadow]}
                      numberOfLines={1}
                    >
                      {coveredKm} / {totalKm} km
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.cardLevelPill,
                      {
                        backgroundColor: isSticker
                          ? 'rgba(28, 27, 24, 0.78)'
                          : isDark
                            ? 'rgba(217, 155, 38, 0.18)'
                            : COLORS.rewardGoldSoft,
                      },
                    ]}
                  >
                    <Ionicons name="shield-checkmark" size={12} color={COLORS.rewardGold} />
                    <Text
                      style={[
                        styles.cardLevelText,
                        { color: isDark || isSticker ? COLORS.rewardGold : COLORS.rewardGoldText },
                      ]}
                      numberOfLines={1}
                    >
                      {t('progress.explorerLevel', { level: explorerLevel })}
                    </Text>
                  </View>
                </View>
                <View
                  style={[
                    styles.cardWatermarkRow,
                    { borderTopColor: isSticker ? 'rgba(255,255,255,0.28)' : cardBorder },
                  ]}
                >
                  <Text style={[styles.cardBrand, { color: titleColor }, stickerShadow]}>
                    rotas.cc
                  </Text>
                  <Text
                    style={[styles.cardTagline, { color: subColor }, stickerShadow]}
                    numberOfLines={1}
                  >
                    {t('shareCard.tagline')}
                  </Text>
                </View>
              </View>
            </View>
          </View>
          {isSticker && <Text style={styles.stickerHint}>{t('shareCard.stickerHint')}</Text>}
        </View>

        {/* Share CTA */}
        <View style={styles.footerActions}>
          {igAvailable ? (
            <>
              <Pressable
                onPress={() => void handleShareInstagram()}
                disabled={sharingMode !== null}
                style={({ pressed }) => [
                  styles.sharePrimaryBtn,
                  (pressed || sharingMode !== null) && { opacity: 0.85 },
                ]}
              >
                {sharingMode === 'ig' ? (
                  <ActivityIndicator size="small" color={COLORS.textInverse} />
                ) : (
                  <>
                    <Ionicons name="logo-instagram" size={18} color={COLORS.textInverse} />
                    <Text style={styles.sharePrimaryText}>{t('shareCard.shareInstagram')}</Text>
                  </>
                )}
              </Pressable>
              <View style={styles.secondaryRow}>
                <Pressable
                  onPress={() => void handleSaveImage()}
                  disabled={sharingMode !== null}
                  style={({ pressed }) => [
                    styles.shareSecondaryBtn,
                    styles.secondaryRowBtn,
                    (pressed || sharingMode !== null) && { opacity: 0.85 },
                  ]}
                >
                  {sharingMode === 'save' ? (
                    <ActivityIndicator size="small" color={COLORS.textPrimary} />
                  ) : (
                    <>
                      <Ionicons name="download-outline" size={17} color={COLORS.textPrimary} />
                      <Text style={styles.shareSecondaryText} numberOfLines={1}>
                        {t('shareCard.saveImage')}
                      </Text>
                    </>
                  )}
                </Pressable>
                <Pressable
                  onPress={() => void handleShareImage()}
                  disabled={sharingMode !== null}
                  style={({ pressed }) => [
                    styles.shareSecondaryBtn,
                    styles.secondaryRowBtn,
                    (pressed || sharingMode !== null) && { opacity: 0.85 },
                  ]}
                >
                  {sharingMode === 'sheet' ? (
                    <ActivityIndicator size="small" color={COLORS.textPrimary} />
                  ) : (
                    <>
                      <Ionicons name="share-outline" size={17} color={COLORS.textPrimary} />
                      <Text style={styles.shareSecondaryText} numberOfLines={1}>
                        {t('shareCard.moreOptions')}
                      </Text>
                    </>
                  )}
                </Pressable>
              </View>
            </>
          ) : (
            <>
              <Pressable
                onPress={() => void handleShareImage()}
                disabled={sharingMode !== null}
                style={({ pressed }) => [
                  styles.sharePrimaryBtn,
                  (pressed || sharingMode !== null) && { opacity: 0.85 },
                ]}
              >
                {sharingMode === 'sheet' ? (
                  <ActivityIndicator size="small" color={COLORS.textInverse} />
                ) : (
                  <>
                    <Ionicons name="share-outline" size={18} color={COLORS.textInverse} />
                    <Text style={styles.sharePrimaryText}>{t('shareCard.shareButton')}</Text>
                  </>
                )}
              </Pressable>
              <Pressable
                onPress={() => void handleSaveImage()}
                disabled={sharingMode !== null}
                style={({ pressed }) => [
                  styles.shareSecondaryBtn,
                  (pressed || sharingMode !== null) && { opacity: 0.85 },
                ]}
              >
                {sharingMode === 'save' ? (
                  <ActivityIndicator size="small" color={COLORS.textPrimary} />
                ) : (
                  <>
                    <Ionicons name="download-outline" size={17} color={COLORS.textPrimary} />
                    <Text style={styles.shareSecondaryText}>{t('shareCard.saveImage')}</Text>
                  </>
                )}
              </Pressable>
            </>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bgCanvas,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.textPrimary,
    letterSpacing: -0.3,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSurfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeSegWrap: {
    flexDirection: 'row',
    backgroundColor: COLORS.bgSurfaceMuted,
    borderRadius: RADIUS.pill,
    padding: 3,
    gap: 3,
    marginHorizontal: 16,
    marginTop: 12,
  },
  themeSegBtn: {
    flex: 1,
    height: 32,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeSegBtnActive: {
    backgroundColor: COLORS.bgInk,
  },
  themeSegText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  themeSegTextActive: {
    color: COLORS.textInverse,
  },
  previewStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    gap: 6,
  },
  previewFrame: {
    borderRadius: 20,
    overflow: 'hidden',
  },
  checkerWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 20,
    overflow: 'hidden',
  },
  stickerHint: {
    fontSize: 11,
    fontWeight: '500',
    color: COLORS.textSecondary,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  stickerTextShadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.68)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  storyCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  cardHeader: {
    gap: 6,
  },
  cardEyebrow: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardCityName: {
    flex: 1,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  cardPct: {
    fontSize: 24,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  cardBarTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  cardBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  mapFrame: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  gridLoadingBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(247, 244, 238, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardFooter: {
    gap: 10,
  },
  cardStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardStatLabel: {
    fontSize: 10,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  cardStatValue: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  cardLevelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  cardLevelText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  cardWatermarkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
  },
  cardBrand: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  cardTagline: {
    fontSize: 11,
    fontWeight: '500',
  },
  footerActions: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    paddingTop: 6,
    gap: 8,
  },
  sharePrimaryBtn: {
    height: 48,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.brandPrimary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  sharePrimaryText: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textInverse,
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryRowBtn: {
    flex: 1,
    paddingHorizontal: 10,
  },
  shareSecondaryBtn: {
    height: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSurfaceMuted,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  shareSecondaryText: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
});
