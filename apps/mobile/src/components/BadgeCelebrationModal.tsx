import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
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
  type MasteryLevelUp,
  type MasteryTier,
  type MasteryTierMilestone,
  type MasteryTrackId,
  type MasteryIconName,
} from '../utils/achievements';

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

const { width: SCREEN_W } = Dimensions.get('window');

const RAYS = [0, 22.5, 45, 67.5, 90, 112.5, 135, 157.5];

export const BadgeCelebrationModal: React.FC<BadgeCelebrationModalProps> = ({
  visible,
  slides,
  initialIndex = 0,
  onClose,
}) => {
  const { t } = useTranslation();
  const listRef = useRef<FlatList<CelebrationSlide>>(null);
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [prevOpenKey, setPrevOpenKey] = useState(`${visible}:${initialIndex}:${slides.length}`);
  const [scaleAnim] = useState(() => new Animated.Value(0.84));
  const [glowAnim] = useState(() => new Animated.Value(0.7));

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
    glowAnim.setValue(0.6);

    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 6,
        tension: 65,
        useNativeDriver: true,
      }),
      Animated.timing(glowAnim, {
        toValue: 1,
        duration: 420,
        useNativeDriver: true,
      }),
    ]).start();

    if (clamped > 0) {
      setTimeout(() => {
        listRef.current?.scrollToIndex({ index: clamped, animated: false });
      }, 40);
    }
  }, [visible, initialIndex, slides.length, scaleAnim, glowAnim]);

  if (!visible || slides.length === 0) return null;

  const goTo = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(slides.length - 1, nextIdx));
    if (clamped === activeIndex) return;
    void Haptics.selectionAsync();
    setActiveIndex(clamped);
    listRef.current?.scrollToIndex({ index: clamped, animated: true });
  };

  const handleMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const idx = Math.round(e.nativeEvent.contentOffset.x / SCREEN_W);
    if (idx >= 0 && idx < slides.length && idx !== activeIndex) {
      setActiveIndex(idx);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <SafeAreaView style={styles.safeTop} edges={['top']}>
          <View style={styles.topRow}>
            <View style={{ width: 40 }} />
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                onClose();
              }}
              hitSlop={12}
              style={styles.closeBtn}
              accessibilityLabel={t('syncSummary.done')}
            >
              <Ionicons name="close" size={26} color="#f5f5f4" />
            </Pressable>
          </View>
        </SafeAreaView>

        <FlatList
          ref={listRef}
          data={slides}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          keyExtractor={(item, i) => `${item.id}-${item.level}-${i}`}
          getItemLayout={(_, index) => ({ length: SCREEN_W, offset: SCREEN_W * index, index })}
          onMomentumScrollEnd={handleMomentumEnd}
          renderItem={({ item }) => {
            const visuals = getTierVisuals(item.tier);
            const tierLabel = t(`progress.tiers.${item.tier}`);
            const trackName = t(`progress.mastery.${item.id}`);
            const isMax = item.maxLevel != null && item.level >= item.maxLevel;

            return (
              <ScrollView
                style={{ width: SCREEN_W }}
                contentContainerStyle={[styles.slide, !item.isNewUnlock && styles.slideInspect]}
                showsVerticalScrollIndicator={false}
              >
                {/* Sunburst glow + metallic emblem */}
                <Animated.View
                  style={[
                    styles.emblemStage,
                    !item.isNewUnlock && styles.emblemStageCompact,
                    {
                      opacity: glowAnim,
                      transform: [{ scale: scaleAnim }],
                    },
                  ]}
                >
                  <View style={[styles.glowOuter, { backgroundColor: visuals.glow }]} />
                  <View style={[styles.glowInner, { backgroundColor: visuals.glow }]} />
                  {RAYS.map((deg) => (
                    <View
                      key={deg}
                      style={[
                        styles.sunRay,
                        {
                          backgroundColor: visuals.glow,
                          transform: [{ rotate: `${deg}deg` }],
                        },
                      ]}
                    />
                  ))}

                  {/* Outer metallic shield */}
                  <View
                    style={[
                      styles.emblemOuter,
                      {
                        backgroundColor: visuals.bg,
                        borderColor: visuals.border,
                        shadowColor: visuals.accent,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.emblemInner,
                        {
                          backgroundColor: visuals.bgInner,
                          borderColor: visuals.border,
                        },
                      ]}
                    >
                      <Ionicons
                        name={item.icon}
                        size={66}
                        color={item.tier === 'locked' ? '#a8a29e' : visuals.text}
                      />
                    </View>

                    {/* Engraved level crest */}
                    <View
                      style={[
                        styles.levelCrest,
                        {
                          backgroundColor: '#111113',
                          borderColor: visuals.border,
                        },
                      ]}
                    >
                      <Text style={[styles.levelCrestText, { color: visuals.accent }]}>
                        {item.level}
                      </Text>
                    </View>
                  </View>
                </Animated.View>

                {/* Title + Lv.X pill */}
                <View style={styles.titleRow}>
                  <Text style={styles.titleText}>{trackName}</Text>
                  <View style={[styles.lvPill, { borderColor: visuals.border }]}>
                    <Text style={[styles.lvPillText, { color: visuals.accent }]}>
                      Lv.{item.level}
                    </Text>
                  </View>
                </View>

                <Text style={[styles.tierCaption, { color: visuals.accent }]}>{tierLabel}</Text>

                {/* Celebratory subtitle or detailed inspection card + tier roadmap */}
                {item.isNewUnlock ? (
                  <>
                    <Text style={styles.congratsText}>
                      {t('progress.celebrationSubtitle', {
                        milestone: item.milestoneText,
                        tier: tierLabel,
                        level: item.level,
                      })}
                    </Text>
                    {item.dateLabel ? <Text style={styles.dateText}>{item.dateLabel}</Text> : null}
                  </>
                ) : (
                  <View style={styles.inspectBox}>
                    <Text style={styles.loreText}>{t(`progress.masteryLore.${item.id}`)}</Text>

                    <View style={styles.detailCard}>
                      <Text style={styles.detailText}>
                        {t(`progress.masteryDetail.${item.id}`)}
                      </Text>
                    </View>

                    {isMax ? (
                      <Text style={styles.congratsText}>{t('progress.maxLevel')}</Text>
                    ) : (
                      <View style={styles.progressSection}>
                        <View style={styles.progressLabelRow}>
                          <Text style={styles.inspectText}>
                            {t('progress.inspectNext', {
                              current: item.currentText ?? '',
                              target: item.targetText ?? '',
                              nextLevel: item.level + 1,
                            })}
                          </Text>
                          {item.nextLevelXpBonus ? (
                            <View style={styles.nextXpPill}>
                              <Text style={styles.nextXpPillText}>
                                +{item.nextLevelXpBonus.toLocaleString()} XP
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <View style={styles.inspectTrack}>
                          <View
                            style={[
                              styles.inspectFill,
                              {
                                width: `${Math.round((item.progress ?? 0) * 100)}%`,
                                backgroundColor: visuals.accent,
                              },
                            ]}
                          />
                        </View>
                      </View>
                    )}

                    {item.tierMilestones && item.tierMilestones.length > 0 ? (
                      <View style={styles.roadmapCard}>
                        <Text style={styles.roadmapTitle}>{t('progress.tierRoadmapTitle')}</Text>
                        {item.tierMilestones.map((m) => {
                          const mv = getTierVisuals(m.tier);
                          return (
                            <View key={m.tier} style={styles.roadmapRow}>
                              <View
                                style={[
                                  styles.roadmapDot,
                                  {
                                    backgroundColor: m.reached ? mv.bg : 'rgba(255,255,255,0.1)',
                                    borderColor: mv.border,
                                  },
                                ]}
                              >
                                {m.reached ? (
                                  <Ionicons name="checkmark" size={11} color="#ffffff" />
                                ) : null}
                              </View>
                              <Text
                                style={[styles.roadmapTierName, m.reached && { color: '#ffffff' }]}
                              >
                                {t(`progress.tiers.${m.tier}`)}
                              </Text>
                              <Text style={styles.roadmapThreshold}>{m.thresholdText}+</Text>
                              <Text style={styles.roadmapXp}>+{m.xpBonus.toLocaleString()} XP</Text>
                            </View>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                )}
              </ScrollView>
            );
          }}
        />

        {/* Left / Right arrows when multiple slides */}
        {slides.length > 1 && activeIndex > 0 && (
          <Pressable
            onPress={() => goTo(activeIndex - 1)}
            style={[styles.arrowBtn, styles.arrowLeft]}
            hitSlop={12}
          >
            <Ionicons name="chevron-back" size={26} color="rgba(255,255,255,0.65)" />
          </Pressable>
        )}
        {slides.length > 1 && activeIndex < slides.length - 1 && (
          <Pressable
            onPress={() => goTo(activeIndex + 1)}
            style={[styles.arrowBtn, styles.arrowRight]}
            hitSlop={12}
          >
            <Ionicons name="chevron-forward" size={26} color="rgba(255,255,255,0.65)" />
          </Pressable>
        )}

        {/* Bottom pagination dots */}
        <SafeAreaView style={styles.safeBottom} edges={['bottom']}>
          {slides.length > 1 && (
            <View style={styles.dotsRow}>
              {slides.map((s, idx) => (
                <Pressable
                  key={`${s.id}-${idx}`}
                  onPress={() => goTo(idx)}
                  style={[styles.dot, idx === activeIndex && styles.dotActive]}
                />
              ))}
            </View>
          )}
        </SafeAreaView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: '#050507',
  },
  safeTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  slide: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    paddingTop: 72,
    paddingBottom: 80,
  },
  slideInspect: {
    justifyContent: 'flex-start',
  },
  emblemStage: {
    width: 260,
    height: 260,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  emblemStageCompact: {
    width: 210,
    height: 210,
    marginBottom: 14,
  },
  glowOuter: {
    position: 'absolute',
    width: 240,
    height: 240,
    borderRadius: 120,
    opacity: 0.28,
  },
  glowInner: {
    position: 'absolute',
    width: 196,
    height: 196,
    borderRadius: 98,
    opacity: 0.42,
  },
  sunRay: {
    position: 'absolute',
    width: 252,
    height: 8,
    borderRadius: 4,
    opacity: 0.16,
  },
  emblemOuter: {
    width: 168,
    height: 168,
    borderRadius: 42,
    borderWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.55,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
  },
  emblemInner: {
    width: 142,
    height: 142,
    borderRadius: 32,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelCrest: {
    position: 'absolute',
    bottom: -14,
    minWidth: 44,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelCrestText: {
    fontSize: 16,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
  },
  titleText: {
    fontSize: 26,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: -0.4,
  },
  lvPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  lvPillText: {
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  tierCaption: {
    marginTop: 6,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  congratsText: {
    marginTop: 18,
    fontSize: 16,
    lineHeight: 23,
    fontWeight: '600',
    color: '#4ade80',
    textAlign: 'center',
    maxWidth: 300,
  },
  dateText: {
    marginTop: 14,
    fontSize: 13,
    fontWeight: '600',
    color: '#a8a29e',
  },
  inspectBox: {
    marginTop: 14,
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
    gap: 12,
  },
  loreText: {
    fontSize: 13,
    fontStyle: 'italic',
    lineHeight: 19,
    color: '#e7e5e4',
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  detailCard: {
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  detailText: {
    fontSize: 13,
    lineHeight: 19,
    color: '#d6d3d1',
    textAlign: 'center',
  },
  progressSection: {
    width: '100%',
    gap: 8,
  },
  progressLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  nextXpPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(217, 155, 38, 0.2)',
  },
  nextXpPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#fbbf24',
    fontVariant: ['tabular-nums'],
  },
  inspectText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#d6d3d1',
    flex: 1,
  },
  roadmapCard: {
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 14,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  roadmapTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#a8a29e',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  roadmapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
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
    color: '#a8a29e',
  },
  roadmapThreshold: {
    fontSize: 12,
    fontWeight: '600',
    color: '#d6d3d1',
    fontVariant: ['tabular-nums'],
  },
  roadmapXp: {
    fontSize: 11,
    fontWeight: '700',
    color: '#fbbf24',
    width: 68,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  inspectTrack: {
    width: '100%',
    height: 7,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  inspectFill: {
    height: '100%',
    borderRadius: 4,
  },
  arrowBtn: {
    position: 'absolute',
    top: '44%',
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 15,
  },
  arrowLeft: {
    left: 8,
  },
  arrowRight: {
    right: 8,
  },
  safeBottom: {
    position: 'absolute',
    bottom: 20,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  dotActive: {
    width: 22,
    backgroundColor: '#ffffff',
  },
});
