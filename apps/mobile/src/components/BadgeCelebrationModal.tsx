import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import {
  getTierVisuals,
  type MasteryBadge,
  type MasteryIconName,
  type MasteryLevelUp,
  type MasteryTier,
  type MasteryTierMilestone,
  type MasteryTrackId,
} from '../utils/achievements';
import { MasteryMedal } from './MasteryMedal';
import { COLORS, RADIUS, SPACING } from '../theme/tokens';

export interface CelebrationSlide {
  id: MasteryTrackId;
  icon: MasteryIconName;
  level: number;
  maxLevel?: number;
  tier: MasteryTier;
  milestoneText: string;
  dateLabel?: string;
  isNewUnlock?: boolean;
  progress?: number;
  currentText?: string;
  targetText?: string;
  nextLevelXpBonus?: number;
  tierMilestones?: MasteryTierMilestone[];
}

export function masteryBadgesToSlides(badges: MasteryBadge[]): CelebrationSlide[] {
  return badges.map((b) => ({
    id: b.id,
    icon: b.icon,
    level: b.level,
    maxLevel: b.maxLevel,
    tier: b.tier,
    milestoneText: b.milestoneText,
    isNewUnlock: false,
    progress: b.progress,
    currentText: b.currentText,
    targetText: b.targetText,
    nextLevelXpBonus: b.nextLevelXpBonus,
    tierMilestones: b.tierMilestones,
  }));
}

export function levelUpsToSlides(levelUps: MasteryLevelUp[]): CelebrationSlide[] {
  return levelUps.map((u) => ({
    id: u.id,
    icon: u.icon,
    level: u.level,
    tier: u.tier,
    milestoneText: u.milestoneText,
    dateLabel: u.unlockedAtLabel,
    isNewUnlock: true,
  }));
}

interface BadgeCelebrationModalProps {
  visible: boolean;
  slides: CelebrationSlide[];
  initialIndex?: number;
  onClose: () => void;
}

/**
 * Subtle cartographic contour rings behind the medallion in full-screen unlock celebration mode.
 * Rendered with lightweight native Views (zero full-screen Metal texture allocation).
 */
const TopoCelebrationBackdrop: React.FC<{ width: number; height: number; accent: string }> =
  React.memo(({ width, height, accent }) => {
    const cx = width / 2;
    const cy = height * 0.42;
    const radii = useMemo(
      () => [width * 0.28, width * 0.42, width * 0.56, width * 0.72, width * 0.9],
      [width],
    );

    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.topoClip]}>
        {radii.map((rad, idx) => {
          const diameter = rad * 2;
          return (
            <View
              key={idx}
              style={{
                position: 'absolute',
                left: cx - rad,
                top: cy - rad,
                width: diameter,
                height: diameter,
                borderRadius: rad,
                borderWidth: 1,
                borderColor: accent,
                borderStyle: idx % 2 === 1 ? 'dashed' : 'solid',
                opacity: Math.max(0.04, 0.16 - idx * 0.028),
              }}
            />
          );
        })}
      </View>
    );
  });

export const BadgeCelebrationModal: React.FC<BadgeCelebrationModalProps> = ({
  visible,
  slides,
  initialIndex = 0,
  onClose,
}) => {
  const { t } = useTranslation();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const listRef = useRef<FlatList<CelebrationSlide>>(null);
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [prevOpenKey, setPrevOpenKey] = useState(`${visible}:${initialIndex}:${slides.length}`);
  const [scaleAnim] = useState(() => new Animated.Value(0.84));
  const [fadeAnim] = useState(() => new Animated.Value(0.4));

  const isCelebrationMode = slides.some((s) => s.isNewUnlock);

  const openKey = `${visible}:${initialIndex}:${slides.length}`;
  if (prevOpenKey !== openKey) {
    setPrevOpenKey(openKey);
    if (visible) {
      setActiveIndex(Math.max(0, Math.min(slides.length - 1, initialIndex)));
    }
  }

  useEffect(() => {
    if (!visible) return;
    const clamped = Math.max(0, Math.min(slides.length - 1, initialIndex));
    scaleAnim.setValue(0.84);
    fadeAnim.setValue(0.4);

    if (isCelebrationMode) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }

    const anim = Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 6.5,
        tension: 70,
        useNativeDriver: true,
      }),
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 320,
        useNativeDriver: true,
      }),
    ]);
    anim.start();

    let scrollTimer: ReturnType<typeof setTimeout> | null = null;
    if (clamped > 0) {
      scrollTimer = setTimeout(() => {
        listRef.current?.scrollToIndex({ index: clamped, animated: false });
      }, 40);
    }

    return () => {
      anim.stop();
      if (scrollTimer) clearTimeout(scrollTimer);
    };
  }, [visible, initialIndex, slides.length, isCelebrationMode, scaleAnim, fadeAnim]);

  if (!visible || slides.length === 0) return null;

  const activeSlide = slides[Math.max(0, Math.min(slides.length - 1, activeIndex))];
  const activeVisuals = getTierVisuals(activeSlide.tier);
  const isLastSlide = activeIndex >= slides.length - 1;
  const isCompactHeight = screenH < 700;

  const goTo = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(slides.length - 1, nextIdx));
    if (clamped === activeIndex) return;
    void Haptics.selectionAsync();
    setActiveIndex(clamped);
    listRef.current?.scrollToIndex({ index: clamped, animated: true });
  };

  const handleMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const idx = Math.round(e.nativeEvent.contentOffset.x / screenW);
    if (idx >= 0 && idx < slides.length && idx !== activeIndex) {
      void Haptics.selectionAsync();
      setActiveIndex(idx);
    }
  };

  const handleClose = () => {
    void Haptics.selectionAsync();
    onClose();
  };

  // =========================================================================
  // MODE 1: NEW UNLOCK CELEBRATION (Full-screen warm ink + topographic stage)
  // =========================================================================
  if (isCelebrationMode) {
    const medalSize = isCompactHeight ? 148 : 172;
    const isGoldCta = activeSlide.tier === 'gold' || activeSlide.tier === 'legend';

    return (
      <Modal
        visible={visible}
        animationType="fade"
        presentationStyle="fullScreen"
        statusBarTranslucent
        onRequestClose={handleClose}
      >
        <View style={styles.celebrationRoot}>
          <TopoCelebrationBackdrop
            width={screenW}
            height={screenH}
            accent={activeVisuals.rimLight}
          />

          <SafeAreaView style={styles.celebrationSafe} edges={['top', 'bottom']}>
            {/* Top header bar */}
            <View style={styles.celebrationHeader}>
              <View style={styles.unlockEyebrowPill}>
                <Ionicons name="sparkles" size={13} color={activeVisuals.rimLight} />
                <Text style={styles.unlockEyebrowText} numberOfLines={1}>
                  {t('progress.newUnlockEyebrow')}
                  {slides.length > 1 ? ` · ${activeIndex + 1}/${slides.length}` : ''}
                </Text>
              </View>

              <Pressable
                onPress={handleClose}
                hitSlop={10}
                style={({ pressed }) => [styles.darkCloseBtn, pressed && styles.pressed]}
                accessibilityLabel={t('syncSummary.done')}
              >
                <Ionicons name="close" size={20} color="#F7F4EE" />
              </Pressable>
            </View>

            {/* Horizontal paging celebration slides */}
            <FlatList
              ref={listRef}
              data={slides}
              horizontal
              pagingEnabled
              initialNumToRender={1}
              maxToRenderPerBatch={2}
              windowSize={3}
              showsHorizontalScrollIndicator={false}
              keyExtractor={(item, i) => `${item.id}-${item.level}-${i}`}
              getItemLayout={(_, index) => ({ length: screenW, offset: screenW * index, index })}
              onMomentumScrollEnd={handleMomentumEnd}
              renderItem={({ item }) => {
                const visuals = getTierVisuals(item.tier);
                const tierLabel = t(`progress.tiers.${item.tier}`);
                const trackName = t(`progress.mastery.${item.id}`);

                return (
                  <View style={[styles.celebrationSlide, { width: screenW }]}>
                    <Animated.View
                      style={{
                        opacity: fadeAnim,
                        transform: [{ scale: scaleAnim }],
                      }}
                    >
                      <MasteryMedal
                        tier={item.tier}
                        icon={item.icon}
                        level={item.level}
                        size={medalSize}
                        showLevelBadge
                        showHalo
                      />
                    </Animated.View>

                    <View
                      style={[
                        styles.celebrationTierPill,
                        {
                          borderColor: visuals.rimLight,
                          backgroundColor: 'rgba(247, 244, 238, 0.08)',
                        },
                      ]}
                    >
                      <Text style={[styles.celebrationTierText, { color: visuals.rimLight }]}>
                        {tierLabel}
                      </Text>
                    </View>

                    <Text style={styles.celebrationTitle} numberOfLines={2}>
                      {trackName}
                    </Text>

                    <Text style={styles.celebrationSubtitle}>
                      {t('progress.celebrationSubtitle', {
                        milestone: item.milestoneText,
                        tier: tierLabel,
                        level: item.level,
                      })}
                    </Text>

                    {item.dateLabel ? (
                      <View style={styles.datePill}>
                        <Ionicons name="calendar-outline" size={13} color={COLORS.textTertiary} />
                        <Text style={styles.dateText}>{item.dateLabel}</Text>
                      </View>
                    ) : null}
                  </View>
                );
              }}
            />

            {/* Bottom pagination + primary CTA dock */}
            <View style={styles.celebrationFooter}>
              {slides.length > 1 && (
                <View style={styles.dotsRow}>
                  {slides.map((s, idx) => (
                    <Pressable
                      key={`${s.id}-${idx}`}
                      onPress={() => goTo(idx)}
                      hitSlop={8}
                      style={[
                        styles.dot,
                        idx === activeIndex && [
                          styles.dotActive,
                          { backgroundColor: activeVisuals.rimLight },
                        ],
                      ]}
                    />
                  ))}
                </View>
              )}

              <Pressable
                onPress={() => {
                  if (!isLastSlide) {
                    goTo(activeIndex + 1);
                  } else {
                    handleClose();
                  }
                }}
                style={({ pressed }) => [
                  styles.celebrationCta,
                  isGoldCta && styles.celebrationCtaGold,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[styles.celebrationCtaText, isGoldCta && styles.celebrationCtaTextDark]}
                >
                  {!isLastSlide ? t('progress.nextBadgeCta') : t('progress.continueCta')}
                </Text>
                {!isLastSlide && (
                  <Ionicons
                    name="arrow-forward"
                    size={18}
                    color={isGoldCta ? COLORS.bgInk : COLORS.textInverse}
                  />
                )}
              </Pressable>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
    );
  }

  // =========================================================================
  // MODE 2: BADGE INSPECTION (Native iOS pageSheet on warm Cartographer paper)
  // =========================================================================
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleClose}
    >
      <SafeAreaView style={styles.inspectRoot} edges={['top', 'bottom']}>
        {/* Native sheet header with docked prev/next track controls */}
        <View style={styles.inspectHeader}>
          {slides.length > 1 ? (
            <View style={styles.inspectNavPill}>
              <Pressable
                onPress={() => goTo(activeIndex - 1)}
                disabled={activeIndex === 0}
                hitSlop={8}
                style={[styles.inspectNavBtn, activeIndex === 0 && styles.inspectNavBtnDisabled]}
              >
                <Ionicons name="chevron-back" size={16} color={COLORS.textPrimary} />
              </Pressable>
              <Text style={styles.inspectCounter}>
                {activeIndex + 1} / {slides.length}
              </Text>
              <Pressable
                onPress={() => goTo(activeIndex + 1)}
                disabled={isLastSlide}
                hitSlop={8}
                style={[styles.inspectNavBtn, isLastSlide && styles.inspectNavBtnDisabled]}
              >
                <Ionicons name="chevron-forward" size={16} color={COLORS.textPrimary} />
              </Pressable>
            </View>
          ) : (
            <View style={{ width: 36 }} />
          )}

          <Pressable
            onPress={handleClose}
            hitSlop={8}
            style={({ pressed }) => [styles.lightCloseBtn, pressed && styles.pressed]}
            accessibilityLabel={t('syncSummary.done')}
          >
            <Ionicons name="close" size={18} color={COLORS.textPrimary} />
          </Pressable>
        </View>

        <FlatList
          ref={listRef}
          data={slides}
          horizontal
          pagingEnabled
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          windowSize={3}
          showsHorizontalScrollIndicator={false}
          keyExtractor={(item, i) => `${item.id}-${item.level}-${i}`}
          getItemLayout={(_, index) => ({ length: screenW, offset: screenW * index, index })}
          onMomentumScrollEnd={handleMomentumEnd}
          renderItem={({ item, index }) => {
            const visuals = getTierVisuals(item.tier);
            const tierLabel = t(`progress.tiers.${item.tier}`);
            const trackName = t(`progress.mastery.${item.id}`);
            const isMax = item.maxLevel != null && item.level >= item.maxLevel;
            const pct = Math.round((item.progress ?? 0) * 100);
            const isNearbySlide = Math.abs(index - activeIndex) <= 1;

            return (
              <ScrollView
                style={{ width: screenW }}
                contentContainerStyle={styles.inspectScrollContent}
                showsVerticalScrollIndicator={false}
              >
                {/* Hero showcase card */}
                <View style={[styles.heroCard, { borderColor: visuals.softBorder }]}>
                  <Animated.View
                    style={{
                      opacity: fadeAnim,
                      transform: [{ scale: scaleAnim }],
                    }}
                  >
                    <MasteryMedal
                      tier={item.tier}
                      icon={item.icon}
                      level={item.level}
                      size={isCompactHeight ? 116 : 132}
                      showLevelBadge
                      showHalo
                    />
                  </Animated.View>

                  <View
                    style={[
                      styles.inspectTierPill,
                      { backgroundColor: visuals.softBg, borderColor: visuals.softBorder },
                    ]}
                  >
                    <Text style={[styles.inspectTierText, { color: visuals.inkText }]}>
                      {tierLabel}
                    </Text>
                  </View>

                  <Text style={styles.inspectTitle}>{trackName}</Text>

                  <Text style={styles.loreText}>{t(`progress.masteryLore.${item.id}`)}</Text>
                </View>

                {/* Progress / Max mastery card */}
                {isMax ? (
                  <View style={styles.maxMasteryCard}>
                    <Ionicons name="sparkles" size={18} color={COLORS.rewardGoldText} />
                    <Text style={styles.maxMasteryText}>{t('progress.maxLevel')}</Text>
                  </View>
                ) : (
                  <View style={styles.surfaceCard}>
                    <View style={styles.progressHeaderRow}>
                      <Text style={styles.progressLabel}>
                        {t('progress.inspectNext', {
                          current: item.currentText ?? '',
                          target: item.targetText ?? '',
                          nextLevel: item.level + 1,
                        })}
                      </Text>
                      {item.nextLevelXpBonus ? (
                        <View style={styles.xpPill}>
                          <Text style={styles.xpPillText}>
                            +{item.nextLevelXpBonus.toLocaleString()} XP
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    <View style={styles.progressTrack}>
                      <View
                        style={[
                          styles.progressFill,
                          {
                            width: `${pct}%`,
                            backgroundColor:
                              item.tier === 'locked' ? COLORS.brandPrimary : visuals.metalMid,
                          },
                        ]}
                      />
                    </View>
                  </View>
                )}

                {/* How it works card */}
                <View style={styles.surfaceCard}>
                  <Text style={styles.cardEyebrow}>{t('progress.howItWorksTitle')}</Text>
                  <Text style={styles.detailText}>{t(`progress.masteryDetail.${item.id}`)}</Text>
                </View>

                {/* Tier roadmap card with 5-tier medallion silhouette preview */}
                {item.tierMilestones && item.tierMilestones.length > 0 ? (
                  <View style={styles.surfaceCard}>
                    <Text style={styles.cardEyebrow}>{t('progress.tierRoadmapTitle')}</Text>

                    {/* Horizontal silhouette progression strip (mounted only for active & adjacent slides) */}
                    {isNearbySlide ? (
                      <View style={styles.stepperRow}>
                        {item.tierMilestones.map((m) => (
                          <View
                            key={m.tier}
                            style={[styles.stepperItem, !m.reached && styles.stepperItemLocked]}
                          >
                            <MasteryMedal
                              tier={m.reached ? m.tier : 'locked'}
                              icon={item.icon}
                              size={38}
                            />
                          </View>
                        ))}
                      </View>
                    ) : (
                      <View style={styles.stepperPlaceholder} />
                    )}

                    <View style={styles.roadmapList}>
                      {item.tierMilestones.map((m) => {
                        const mv = getTierVisuals(m.tier);
                        const isCurrentTier = m.tier === item.tier;
                        return (
                          <View
                            key={m.tier}
                            style={[
                              styles.roadmapRow,
                              isCurrentTier && {
                                backgroundColor: mv.softBg,
                                borderColor: mv.softBorder,
                              },
                            ]}
                          >
                            <View
                              style={[
                                styles.roadmapDot,
                                {
                                  backgroundColor: m.reached ? mv.metalMid : COLORS.bgSurfaceMuted,
                                  borderColor: m.reached ? mv.metalDark : COLORS.borderSubtle,
                                },
                              ]}
                            >
                              {m.reached ? (
                                <Ionicons name="checkmark" size={11} color={mv.text} />
                              ) : null}
                            </View>
                            <Text
                              style={[
                                styles.roadmapTierName,
                                m.reached && styles.roadmapTierNameReached,
                              ]}
                              numberOfLines={1}
                            >
                              {t(`progress.tiers.${m.tier}`)}
                            </Text>
                            <Text style={styles.roadmapThreshold} numberOfLines={1}>
                              {m.thresholdText}+
                            </Text>
                            <Text style={styles.roadmapXp} numberOfLines={1}>
                              +{m.xpBonus.toLocaleString()} XP
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </ScrollView>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  topoClip: {
    overflow: 'hidden',
  },
  pressed: {
    opacity: 0.78,
  },

  // --- Celebration Mode (Warm Ink Fullscreen) ---
  celebrationRoot: {
    flex: 1,
    backgroundColor: COLORS.bgInk,
  },
  celebrationSafe: {
    flex: 1,
    justifyContent: 'space-between',
  },
  celebrationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
  },
  unlockEyebrowPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(247, 244, 238, 0.09)',
    borderWidth: 1,
    borderColor: 'rgba(247, 244, 238, 0.14)',
  },
  unlockEyebrowText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#F7F4EE',
    fontVariant: ['tabular-nums'],
  },
  darkCloseBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(247, 244, 238, 0.12)',
  },
  celebrationSlide: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  celebrationTierPill: {
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  celebrationTierText: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  celebrationTitle: {
    marginTop: 12,
    fontSize: 28,
    fontWeight: '800',
    color: '#FAF8F4',
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  celebrationSubtitle: {
    marginTop: 10,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '500',
    color: '#D8D1C4',
    textAlign: 'center',
    maxWidth: 310,
  },
  datePill: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(247, 244, 238, 0.06)',
  },
  dateText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textTertiary,
  },
  celebrationFooter: {
    paddingHorizontal: SPACING.xl,
    paddingBottom: SPACING.md,
    gap: 16,
    alignItems: 'center',
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: 'rgba(247, 244, 238, 0.25)',
  },
  dotActive: {
    width: 22,
  },
  celebrationCta: {
    width: '100%',
    height: 52,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.brandPrimary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  celebrationCtaGold: {
    backgroundColor: COLORS.rewardGold,
  },
  celebrationCtaText: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.textInverse,
  },
  celebrationCtaTextDark: {
    color: COLORS.bgInk,
  },

  // --- Inspection Mode (Warm Paper Native PageSheet) ---
  inspectRoot: {
    flex: 1,
    backgroundColor: COLORS.bgCanvas,
  },
  inspectHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.sm,
  },
  inspectNavPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.bgSurface,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  inspectNavBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inspectNavBtnDisabled: {
    opacity: 0.3,
  },
  inspectCounter: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
    paddingHorizontal: 6,
    fontVariant: ['tabular-nums'],
  },
  lightCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.bgSurfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inspectScrollContent: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.xs,
    paddingBottom: 32,
    gap: 12,
  },
  heroCard: {
    backgroundColor: COLORS.bgSurface,
    borderRadius: RADIUS.sheet,
    borderWidth: 1,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.xl,
    alignItems: 'center',
  },
  inspectTierPill: {
    marginTop: 4,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  inspectTierText: {
    fontSize: 12,
    fontWeight: '700',
  },
  inspectTitle: {
    marginTop: 8,
    fontSize: 24,
    fontWeight: '800',
    color: COLORS.textPrimary,
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  loreText: {
    marginTop: 6,
    fontSize: 13,
    fontStyle: 'italic',
    lineHeight: 19,
    color: COLORS.textSecondary,
    textAlign: 'center',
    maxWidth: 300,
  },
  maxMasteryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.rewardGoldSoft,
    borderRadius: RADIUS.card,
    borderWidth: 1,
    borderColor: '#ECD49A',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
  },
  maxMasteryText: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.rewardGoldText,
  },
  surfaceCard: {
    backgroundColor: COLORS.bgSurface,
    borderRadius: RADIUS.card,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    padding: SPACING.lg,
    gap: 10,
  },
  cardEyebrow: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  progressHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressLabel: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  xpPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.rewardGoldSoft,
  },
  xpPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.rewardGoldText,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    width: '100%',
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.bgSurfaceMuted,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  detailText: {
    fontSize: 13,
    lineHeight: 19,
    color: COLORS.textSecondary,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  stepperPlaceholder: {
    height: 54,
  },
  stepperItem: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperItemLocked: {
    opacity: 0.55,
  },
  roadmapList: {
    gap: 6,
  },
  roadmapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.input,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  roadmapDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roadmapTierName: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  roadmapTierNameReached: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  roadmapThreshold: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  roadmapXp: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.rewardGoldText,
    width: 72,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
});
