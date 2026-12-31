import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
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
  Circle,
  ImageFormat,
  makeImageFromView,
  Path,
  Skia,
} from '@shopify/react-native-skia';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import type { CatId } from '../utils/catEncounters';
import {
  buildShareFilename,
  countryCodeToFlag,
  formatActivityDistanceKm,
  formatCityDeltaBadge,
  formatNewStreetsDelta,
  projectActivityShareArtwork,
  type ShareCardTheme,
} from '../utils/activityShareGeometry';
import {
  isInstagramStoriesAvailable,
  openInInstagramStories,
  savePngToPhotos,
} from '../utils/instagramShare';
import { COLORS, RADIUS } from '../theme/tokens';

const CAPPUCCINO_IMG = require('../../assets/mascot/splash-mascot.png');
const LIMONCELLO_IMG = require('../../assets/mascot/limoncello.png');

export interface ActivityShareData {
  title: string;
  sport?: string;
  dateLabel: string;
  totalKm: number;
  newKm?: number;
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

export const ActivityShareModal: React.FC<ActivityShareModalProps> = ({
  visible,
  activity,
  onClose,
}) => {
  const { t } = useTranslation();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const cardW = Math.max(180, Math.min(screenW - 44, Math.floor((screenH - 270) * (9 / 16))));
  const cardH = Math.round(cardW * (16 / 9));
  const canvasW = cardW - 32;
  const canvasH = Math.round(cardH * 0.52);
  const [theme, setTheme] = useState<ShareCardTheme>('paper');
  const [sharingMode, setSharingMode] = useState<'ig' | 'sheet' | 'save' | null>(null);
  const [igAvailable, setIgAvailable] = useState(false);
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

  const artwork = useMemo(() => {
    if (!visible || !activity) return null;
    const projected = projectActivityShareArtwork({
      routes: activity.routes,
      width: canvasW,
      height: canvasH,
      padding: 20,
    });
    return {
      routePath: buildSkiaPathFromPolylines(projected.polylines),
      startPoint: projected.startPoint,
      endPoint: projected.endPoint,
      hasRoute: projected.hasRoute,
    };
  }, [visible, activity, canvasW, canvasH]);

  if (!visible || !activity) return null;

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
  const mapBg = isSticker ? 'transparent' : isDark ? '#141311' : '#FFFFFF';
  const routeStroke = isSticker ? '#F06A57' : isDark ? '#F06A57' : '#E05A47';
  const routeCasing = isSticker
    ? 'rgba(20, 19, 17, 0.72)'
    : isDark
      ? 'rgba(240, 106, 87, 0.24)'
      : 'rgba(224, 90, 71, 0.18)';
  const startDotColor = isDark || isSticker ? '#4ade80' : COLORS.brandPrimary;
  const accentText = isSticker ? '#4ade80' : isDark ? '#4ade80' : COLORS.brandPrimary;
  const pillBg = isSticker
    ? 'rgba(28, 27, 24, 0.76)'
    : isDark
      ? 'rgba(255, 255, 255, 0.08)'
      : COLORS.bgSurfaceMuted;
  const stickerShadow = isSticker ? styles.stickerTextShadow : undefined;

  const newStreetsLabel = formatNewStreetsDelta(activity.newKm);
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

  const renderCardToCachePng = async (): Promise<string> => {
    if (!cardRef.current) {
      throw new Error(t('shareCard.error'));
    }
    const snapshot = await makeImageFromView(cardRef);
    if (!snapshot) {
      throw new Error(t('shareCard.error'));
    }
    const readable = snapshot.makeNonTextureImage?.() ?? snapshot;
    const pngBytes = readable.encodeToBytes(ImageFormat.PNG, 100);
    readable.dispose?.();
    if (readable !== snapshot) snapshot.dispose?.();
    if (!pngBytes || pngBytes.length === 0) {
      throw new Error(t('shareCard.error'));
    }
    const file = new File(Paths.cache, buildShareFilename(activity.title, theme, 'activity'));
    file.write(pngBytes);
    return file.uri;
  };

  const handleSaveImage = async () => {
    if (sharingMode) return;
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
        Alert.alert(t('shareCard.activityTitle'), t('shareCard.photosDenied'));
        return;
      }
      // Graceful fallback to native iOS Share Sheet ("Save Image") on older binaries
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          UTI: 'public.png',
          dialogTitle: t('shareCard.activityDialogTitle', { title: activity.title }),
        });
      } else {
        Alert.alert(t('shareCard.activityTitle'), t('shareCard.error'));
      }
    } catch (err) {
      Alert.alert(
        t('shareCard.activityTitle'),
        err instanceof Error ? err.message : t('shareCard.error'),
      );
    } finally {
      setSharingMode(null);
    }
  };

  const handleShareSheet = async () => {
    if (sharingMode) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSharingMode('sheet');
    try {
      const uri = await renderCardToCachePng();
      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) {
        Alert.alert(t('shareCard.activityTitle'), t('shareCard.unavailable'));
        return;
      }
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        UTI: 'public.png',
        dialogTitle: t('shareCard.activityDialogTitle', { title: activity.title }),
      });
    } catch (err) {
      Alert.alert(
        t('shareCard.activityTitle'),
        err instanceof Error ? err.message : t('shareCard.error'),
      );
    } finally {
      setSharingMode(null);
    }
  };

  const handleShareInstagram = async () => {
    if (sharingMode) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSharingMode('ig');
    try {
      const uri = await renderCardToCachePng();
      const opened = await openInInstagramStories(uri, { asSticker: isSticker });
      if (!opened) {
        // Fallback seamlessly to native iOS Share Sheet if handoff isn't available
        const canShare = await Sharing.isAvailableAsync();
        if (canShare) {
          await Sharing.shareAsync(uri, {
            mimeType: 'image/png',
            UTI: 'public.png',
            dialogTitle: t('shareCard.activityDialogTitle', { title: activity.title }),
          });
        } else {
          Alert.alert(t('shareCard.activityTitle'), t('shareCard.unavailable'));
        }
      }
    } catch (err) {
      Alert.alert(
        t('shareCard.activityTitle'),
        err instanceof Error ? err.message : t('shareCard.error'),
      );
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
            {t('shareCard.activityTitle')}
          </Text>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <Ionicons name="close" size={18} color={COLORS.textPrimary} />
          </Pressable>
        </View>

        {/* 3-mode Theme Switcher: Paper atlas / Dark field / Sticker */}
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

        {/* 9:16 Story Card Preview */}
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
                <View style={styles.eyebrowRow}>
                  <Ionicons name={sport.icon} size={11} color={subColor} />
                  <Text
                    style={[styles.cardEyebrow, { color: subColor }, stickerShadow]}
                    numberOfLines={1}
                  >
                    {eyebrowLabel.toUpperCase()}
                  </Text>
                </View>
                <Text
                  style={[styles.cardTitle, { color: titleColor }, stickerShadow]}
                  numberOfLines={2}
                >
                  {activity.title}
                </Text>
                {cityDeltaLabel && (
                  <View style={[styles.cityDeltaPill, { backgroundColor: pillBg }]}>
                    <Ionicons name="sparkles" size={11} color={accentText} />
                    <Text style={[styles.cityDeltaText, { color: accentText }]} numberOfLines={1}>
                      {flag ? `${flag} ${cityDeltaLabel}` : cityDeltaLabel}
                    </Text>
                  </View>
                )}
              </View>

              {/* Hero Route Artwork */}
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
                {artwork && artwork.hasRoute ? (
                  <Canvas style={{ width: canvasW, height: canvasH }}>
                    <Path
                      path={artwork.routePath}
                      color={routeCasing}
                      style="stroke"
                      strokeWidth={isSticker ? 7.5 : 6.5}
                      strokeCap="round"
                      strokeJoin="round"
                    />
                    <Path
                      path={artwork.routePath}
                      color={routeStroke}
                      style="stroke"
                      strokeWidth={3.4}
                      strokeCap="round"
                      strokeJoin="round"
                    />
                    {artwork.startPoint && (
                      <>
                        <Circle
                          cx={artwork.startPoint[0]}
                          cy={artwork.startPoint[1]}
                          r={6}
                          color="#FFFFFF"
                        />
                        <Circle
                          cx={artwork.startPoint[0]}
                          cy={artwork.startPoint[1]}
                          r={4}
                          color={startDotColor}
                        />
                      </>
                    )}
                    {artwork.endPoint && (
                      <>
                        <Circle
                          cx={artwork.endPoint[0]}
                          cy={artwork.endPoint[1]}
                          r={6}
                          color="#FFFFFF"
                        />
                        <Circle
                          cx={artwork.endPoint[0]}
                          cy={artwork.endPoint[1]}
                          r={4}
                          color={routeStroke}
                        />
                      </>
                    )}
                  </Canvas>
                ) : (
                  <View style={styles.emptyRoutePlaceholder}>
                    <Ionicons name="map-outline" size={30} color={subColor} />
                  </View>
                )}

                {/* Mascot discovery stamp badge */}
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

              {/* Bottom Tabular Discovery Stats & Watermark */}
              <View style={styles.cardFooter}>
                <View style={styles.statsGrid}>
                  <View style={styles.statCol}>
                    <Text
                      style={[styles.cardStatLabel, { color: subColor }, stickerShadow]}
                      numberOfLines={1}
                    >
                      {t('shareCard.distanceLabel')}
                    </Text>
                    <Text
                      style={[styles.cardStatValue, { color: titleColor }, stickerShadow]}
                      numberOfLines={1}
                    >
                      {formatActivityDistanceKm(activity.totalKm)}
                    </Text>
                  </View>

                  {newStreetsLabel ? (
                    <View style={styles.statCol}>
                      <Text
                        style={[styles.cardStatLabel, { color: subColor }, stickerShadow]}
                        numberOfLines={1}
                      >
                        {t('shareCard.newStreetsLabel')}
                      </Text>
                      <Text
                        style={[styles.cardStatValue, { color: accentText }, stickerShadow]}
                        numberOfLines={1}
                      >
                        {newStreetsLabel}
                      </Text>
                    </View>
                  ) : null}

                  {typeof activity.explorerLevel === 'number' && activity.explorerLevel > 0 ? (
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
                          {
                            color: isDark || isSticker ? COLORS.rewardGold : COLORS.rewardGoldText,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {t('progress.explorerLevel', { level: activity.explorerLevel })}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <View
                  style={[
                    styles.cardWatermarkRow,
                    {
                      borderTopColor: isSticker ? 'rgba(255,255,255,0.28)' : cardBorder,
                    },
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

        {/* Share CTAs */}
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
                  onPress={() => void handleShareSheet()}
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
                onPress={() => void handleShareSheet()}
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
    paddingHorizontal: 6,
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
  storyCard: {
    borderRadius: 20,
    padding: 16,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  cardHeader: {
    gap: 5,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  cardEyebrow: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
    flex: 1,
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
    lineHeight: 24,
  },
  cityDeltaPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    marginTop: 2,
  },
  cityDeltaText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  mapFrame: {
    borderRadius: 14,
    overflow: 'hidden',
    position: 'relative',
  },
  emptyRoutePlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catStamp: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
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
    width: 20,
    height: 20,
  },
  catStampText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#2f4b2c',
  },
  cardFooter: {
    gap: 10,
  },
  statsGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  statCol: {
    flexShrink: 1,
  },
  cardStatLabel: {
    fontSize: 9,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  cardStatValue: {
    fontSize: 15,
    fontWeight: '800',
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
  stickerTextShadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.68)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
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
