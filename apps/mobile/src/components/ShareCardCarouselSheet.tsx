import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ImageFormat, makeImageFromView } from '@shopify/react-native-skia';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { buildShareFilename, type ShareCardTheme } from '../utils/activityShareGeometry';
import {
  copyPngToClipboard,
  isInstagramStoriesAvailable,
  openInInstagramStories,
  savePngToPhotos,
} from '../utils/instagramShare';
import { COLORS, RADIUS } from '../theme/tokens';

export interface ShareCarouselSlide {
  id: ShareCardTheme;
  label: string;
  isSticker: boolean;
  renderCard: (dims: { width: number; height: number }) => React.ReactNode;
}

interface ShareCardCarouselSheetProps {
  visible: boolean;
  title: string;
  fileLabel: string;
  fileSuffix: string;
  dialogTitle: string;
  slides: ShareCarouselSlide[];
  onClose: () => void;
}

const SLIDE_GAP = 14;

const CheckerboardBackdrop = React.memo(function CheckerboardBackdrop({
  width,
  height,
}: {
  width: number;
  height: number;
}) {
  const tile = 32;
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
            backgroundColor: '#3C3A36',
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
          backgroundColor: '#2F2E2B',
        },
      ]}
    >
      {cells}
    </View>
  );
});

const CarouselSlideContent = React.memo(function CarouselSlideContent({
  slide,
  idx,
  cardW,
  cardH,
  cardRefs,
}: {
  slide: ShareCarouselSlide;
  idx: number;
  cardW: number;
  cardH: number;
  cardRefs: React.MutableRefObject<Array<any>>;
}) {
  return (
    <>
      {slide.isSticker && <CheckerboardBackdrop width={cardW} height={cardH} />}
      <View
        ref={(el) => {
          cardRefs.current[idx] = el;
        }}
        collapsable={false}
        style={{ width: cardW, height: cardH }}
      >
        {slide.renderCard({ width: cardW, height: cardH })}
      </View>
    </>
  );
});

export const ShareCardCarouselSheet: React.FC<ShareCardCarouselSheetProps> = ({
  visible,
  title,
  fileLabel,
  fileSuffix,
  dialogTitle,
  slides,
  onClose,
}) => {
  const { t } = useTranslation();
  const { width: screenW } = useWindowDimensions();
  const [stageHeight, setStageHeight] = useState(0);
  const [activeIdx, setActiveIdx] = useState(0);
  const [busyAction, setBusyAction] = useState<'ig' | 'save' | 'copy' | 'share' | null>(null);
  const [igAvailable, setIgAvailable] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const cardRefs = useRef<Array<any>>([]);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const showInlineFeedback = (msg: string) => {
    setFeedbackMsg(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setFeedbackMsg(null);
    }, 2400);
  };

  if (!visible || slides.length === 0) return null;

  const safeIdx = Math.min(activeIdx, slides.length - 1);
  const activeSlide = slides[safeIdx];

  // Dynamically size the 9:16 card from the measured stage height so slides mount
  // once at their final dimensions with zero layout jump and zero overlap.
  const isStageMeasured = stageHeight > 120;
  const availH = isStageMeasured ? stageHeight - 54 : 300;
  const maxWByWidth = Math.max(160, screenW - 104);
  const cardH = Math.max(220, Math.min(Math.floor(availH), Math.floor(maxWByWidth * (16 / 9))));
  const cardW = Math.round(cardH * (9 / 16));
  const stepWidth = cardW + SLIDE_GAP;
  const sidePadding = Math.max(20, Math.floor((screenW - cardW) / 2));

  const goToSlide = (idx: number) => {
    const clamped = Math.max(0, Math.min(slides.length - 1, idx));
    if (clamped !== safeIdx) {
      void Haptics.selectionAsync();
      setActiveIdx(clamped);
    }
    scrollRef.current?.scrollTo({ x: clamped * stepWidth, animated: true });
  };

  const handleMomentumScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offsetX = e.nativeEvent.contentOffset.x;
    const nextIdx = Math.max(0, Math.min(slides.length - 1, Math.round(offsetX / stepWidth)));
    if (nextIdx !== safeIdx) {
      void Haptics.selectionAsync();
      setActiveIdx(nextIdx);
    }
  };

  const handleScrollEndDrag = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const vx = e.nativeEvent.velocity?.x ?? 0;
    if (Math.abs(vx) < 0.05) {
      handleMomentumScrollEnd(e);
    }
  };

  const renderActiveCardToCachePng = async (): Promise<string> => {
    const targetRef = cardRefs.current[safeIdx];
    if (!targetRef) {
      throw new Error(t('shareCard.error'));
    }
    const snapshot = await makeImageFromView({ current: targetRef });
    if (!snapshot) {
      throw new Error(t('shareCard.error'));
    }
    const readable = snapshot.makeNonTextureImage?.() ?? snapshot;
    let pngBytes: Uint8Array | null = null;
    try {
      pngBytes = readable.encodeToBytes(ImageFormat.PNG, 100);
    } finally {
      readable.dispose?.();
      if (readable !== snapshot) snapshot.dispose?.();
    }
    if (!pngBytes || pngBytes.length === 0) {
      throw new Error(t('shareCard.error'));
    }
    const file = new File(Paths.cache, buildShareFilename(fileLabel, activeSlide.id, fileSuffix));
    file.write(pngBytes);
    return file.uri;
  };

  const runAction = async (
    action: 'ig' | 'save' | 'copy' | 'share',
    fn: (uri: string) => Promise<void>,
  ) => {
    if (busyAction) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setBusyAction(action);
    try {
      const uri = await renderActiveCardToCachePng();
      await fn(uri);
    } catch (err) {
      Alert.alert(title, err instanceof Error ? err.message : t('shareCard.error'));
    } finally {
      setBusyAction(null);
    }
  };

  const openSystemShare = async (uri: string) => {
    const canShare = await Sharing.isAvailableAsync();
    if (!canShare) {
      Alert.alert(title, t('shareCard.unavailable'));
      return;
    }
    await Sharing.shareAsync(uri, {
      mimeType: 'image/png',
      UTI: 'public.png',
      dialogTitle,
    });
  };

  const handleInstagram = () =>
    void runAction('ig', async (uri) => {
      const opened = await openInInstagramStories(uri, { asSticker: activeSlide.isSticker });
      if (!opened) {
        await openSystemShare(uri);
      }
    });

  const handleSave = () =>
    void runAction('save', async (uri) => {
      const result = await savePngToPhotos(uri);
      if (result === 'saved') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showInlineFeedback(t('shareCard.savedMessage'));
        return;
      }
      if (result === 'denied') {
        Alert.alert(title, t('shareCard.photosDenied'));
        return;
      }
      await openSystemShare(uri);
    });

  const handleCopy = () =>
    void runAction('copy', async (uri) => {
      const result = await copyPngToClipboard(uri);
      if (result === 'copied') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showInlineFeedback(t('shareCard.copiedMessage'));
        return;
      }
      await openSystemShare(uri);
    });

  const handleShare = () =>
    void runAction('share', async (uri) => {
      await openSystemShare(uri);
    });

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {/* Clean Centered Header (no bulky top segmented bar) */}
        <View style={styles.header}>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <Ionicons name="close" size={18} color={COLORS.textPrimary} />
          </Pressable>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {title}
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        {/* Swipeable 9:16 Carousel Stage */}
        <View
          style={styles.stage}
          onLayout={(e) => {
            const h = Math.round(e.nativeEvent.layout.height);
            if (h > 100 && Math.abs(h - stageHeight) > 4) {
              setStageHeight(h);
            }
          }}
        >
          {isStageMeasured && (
            <>
              <ScrollView
                ref={scrollRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                decelerationRate="fast"
                snapToInterval={stepWidth}
                snapToAlignment="start"
                onMomentumScrollEnd={handleMomentumScrollEnd}
                onScrollEndDrag={handleScrollEndDrag}
                contentContainerStyle={[
                  styles.carouselContent,
                  { paddingHorizontal: sidePadding, gap: SLIDE_GAP },
                ]}
              >
                {slides.map((slide, idx) => {
                  const isActive = idx === safeIdx;
                  return (
                    <Pressable
                      key={slide.id}
                      onPress={() => {
                        if (!isActive) goToSlide(idx);
                      }}
                      style={[
                        styles.slideWrap,
                        {
                          width: cardW,
                          height: cardH,
                          opacity: isActive ? 1 : 0.62,
                          transform: [{ scale: isActive ? 1 : 0.95 }],
                        },
                      ]}
                    >
                      <CarouselSlideContent
                        slide={slide}
                        idx={idx}
                        cardW={cardW}
                        cardH={cardH}
                        cardRefs={cardRefs}
                      />
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Pagination Dots + Active Template Label */}
              <View style={styles.dotsWrap}>
                <View style={styles.dotsRow}>
                  {slides.map((slide, idx) => {
                    const active = idx === safeIdx;
                    return (
                      <Pressable
                        key={slide.id}
                        onPress={() => goToSlide(idx)}
                        hitSlop={8}
                        style={[styles.dot, active ? styles.dotActive : styles.dotInactive]}
                      />
                    );
                  })}
                </View>
                <Text style={styles.slideLabel} numberOfLines={1}>
                  {activeSlide.label}
                </Text>
              </View>
            </>
          )}
        </View>

        {/* Compact Circular Bottom Actions (Strava-style) */}
        <View style={styles.actionsBar}>
          <View style={styles.actionsRow}>
            {igAvailable && (
              <Pressable
                onPress={handleInstagram}
                disabled={busyAction !== null}
                style={({ pressed }) => [
                  styles.actionItem,
                  (pressed || busyAction !== null) && styles.actionPressed,
                ]}
              >
                <View style={[styles.actionCircle, styles.igCircle]}>
                  {busyAction === 'ig' ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons name="logo-instagram" size={22} color="#FFFFFF" />
                  )}
                </View>
                <Text style={styles.actionLabel} numberOfLines={1}>
                  {t('shareCard.actionStories')}
                </Text>
              </Pressable>
            )}

            <Pressable
              onPress={handleSave}
              disabled={busyAction !== null}
              style={({ pressed }) => [
                styles.actionItem,
                (pressed || busyAction !== null) && styles.actionPressed,
              ]}
            >
              <View style={[styles.actionCircle, styles.mutedCircle]}>
                {busyAction === 'save' ? (
                  <ActivityIndicator size="small" color={COLORS.textPrimary} />
                ) : (
                  <Ionicons name="download-outline" size={21} color={COLORS.textPrimary} />
                )}
              </View>
              <Text style={styles.actionLabel} numberOfLines={1}>
                {t('shareCard.actionSave')}
              </Text>
            </Pressable>

            <Pressable
              onPress={handleCopy}
              disabled={busyAction !== null}
              style={({ pressed }) => [
                styles.actionItem,
                (pressed || busyAction !== null) && styles.actionPressed,
              ]}
            >
              <View style={[styles.actionCircle, styles.mutedCircle]}>
                {busyAction === 'copy' ? (
                  <ActivityIndicator size="small" color={COLORS.textPrimary} />
                ) : (
                  <Ionicons name="copy-outline" size={20} color={COLORS.textPrimary} />
                )}
              </View>
              <Text style={styles.actionLabel} numberOfLines={1}>
                {t('shareCard.actionCopy')}
              </Text>
            </Pressable>

            <Pressable
              onPress={handleShare}
              disabled={busyAction !== null}
              style={({ pressed }) => [
                styles.actionItem,
                (pressed || busyAction !== null) && styles.actionPressed,
              ]}
            >
              <View style={[styles.actionCircle, styles.shareCircle]}>
                {busyAction === 'share' ? (
                  <ActivityIndicator size="small" color={COLORS.textInverse} />
                ) : (
                  <Ionicons name="share-outline" size={21} color={COLORS.textInverse} />
                )}
              </View>
              <Text style={styles.actionLabel} numberOfLines={1}>
                {t('shareCard.actionShare')}
              </Text>
            </Pressable>
          </View>

          <View style={styles.feedbackRow}>
            {feedbackMsg ? (
              <Text style={styles.feedbackText} numberOfLines={1}>
                {feedbackMsg}
              </Text>
            ) : null}
          </View>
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
    paddingTop: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSurfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.textPrimary,
    letterSpacing: -0.2,
    marginHorizontal: 8,
  },
  headerSpacer: {
    width: 34,
  },
  stage: {
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 10,
  },
  carouselContent: {
    alignItems: 'center',
  },
  slideWrap: {
    borderRadius: 18,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  checkerWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 18,
    overflow: 'hidden',
  },
  dotsWrap: {
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  dot: {
    borderRadius: RADIUS.pill,
  },
  dotActive: {
    width: 7,
    height: 7,
    backgroundColor: COLORS.textPrimary,
  },
  dotInactive: {
    width: 6,
    height: 6,
    backgroundColor: '#C8C2B6',
  },
  slideLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  actionsBar: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 6,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-around',
  },
  actionItem: {
    alignItems: 'center',
    gap: 6,
    minWidth: 64,
  },
  actionPressed: {
    opacity: 0.75,
  },
  actionCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  igCircle: {
    backgroundColor: '#E1306C',
  },
  mutedCircle: {
    backgroundColor: COLORS.bgSurfaceMuted,
  },
  shareCircle: {
    backgroundColor: COLORS.brandPrimary,
  },
  actionLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  feedbackRow: {
    height: 18,
    marginTop: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  feedbackText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.brandPrimary,
  },
});
