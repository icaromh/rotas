import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ImageSourcePropType,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import {
  computeUnifiedXp,
  cumulativeXpForLevel,
  EXPLORER_RANKS,
  MAX_STREAK_FREEZES,
  resolveLevelFromXp,
  XP_RATES,
  type LocalActivity,
} from '@rotas/core';
import type { StoredCatEncounterRow } from '../storage/db';
import { getTierVisuals, type MasteryBadge, type ProgressStats } from '../utils/achievements';
import { MasteryMedal } from './MasteryMedal';
import type { RecentActivityImpact } from '../utils/cityProgressUpdater';
import {
  computeQuests,
  formatQuestProgress,
  formatResetCountdown,
  getQuestPeriodKey,
  sortAndFilterBadges,
  type BadgeFilter,
  type QuestItem,
  type QuestScope,
} from '../utils/quests';
import { COLORS, RADIUS } from '../theme/tokens';

type ModalTab = 'daily' | 'weekly' | 'badges';
type CompanionSheetId = 'cappuccino' | 'limoncello' | 'mystery';

interface QuestsAndBadgesModalProps {
  visible: boolean;
  onClose: () => void;
  progressStats: ProgressStats;
  activities: LocalActivity[];
  recentImpacts: RecentActivityImpact[];
  catEncounters: StoredCatEncounterRow[];
  catCounts: { cappuccino: number; limoncello: number };
  questXp: number;
  claimedQuests: Record<string, string[]>;
  onClaimQuests: (periodKey: string, items: Array<{ id: string; rewardXp: number }>) => void;
  onSelectBadge: (badgeIndex: number) => void;
}

const QuestRow: React.FC<{
  quest: QuestItem;
  title: string;
  description: string;
  claimLabel: string;
  onClaim: () => void;
}> = ({ quest, title, description, claimLabel, onClaim }) => {
  const isClaimable = quest.status === 'claimable';
  const isClaimed = quest.status === 'claimed';
  const pct = quest.target > 0 ? Math.max(0, Math.min(1, quest.current / quest.target)) : 0;

  return (
    <View
      style={[
        styles.questCard,
        isClaimable && styles.questCardClaimable,
        isClaimed && styles.questCardClaimed,
      ]}
    >
      <View
        style={[styles.questIconCircle, isClaimable && { backgroundColor: COLORS.rewardGoldSoft }]}
      >
        <Ionicons
          name={quest.icon}
          size={19}
          color={isClaimable ? COLORS.rewardGold : COLORS.textPrimary}
        />
      </View>

      <View style={styles.questCenter}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.rowDesc} numberOfLines={2}>
          {description}
        </Text>
        <View style={styles.thinBarTrack}>
          <View
            style={[
              styles.thinBarFill,
              {
                width: `${Math.round(pct * 100)}%`,
                backgroundColor: isClaimed ? COLORS.brandPrimary : COLORS.rewardGold,
              },
            ]}
          />
        </View>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {formatQuestProgress(quest)}
        </Text>
      </View>

      <View style={styles.questRight}>
        {isClaimable ? (
          <Pressable
            onPress={onClaim}
            style={({ pressed }) => [styles.claimBtn, pressed && styles.pressed]}
          >
            <Text style={styles.claimBtnText} numberOfLines={1}>
              {claimLabel}
            </Text>
          </Pressable>
        ) : isClaimed ? (
          <Ionicons name="checkmark-circle" size={24} color={COLORS.brandPrimary} />
        ) : (
          <View style={styles.xpPill}>
            <Text style={styles.xpPillText} numberOfLines={1}>
              +{quest.rewardXp} XP
            </Text>
          </View>
        )}
      </View>
    </View>
  );
};

const BadgeGridCard: React.FC<{
  badge: MasteryBadge;
  title: string;
  tierLabel: string;
  maxLabel: string;
  onPress: () => void;
}> = ({ badge, title, tierLabel, maxLabel, onPress }) => {
  const visuals = getTierVisuals(badge.tier);
  const isMaxed = badge.nextThreshold === null;
  const pct = Math.round(badge.progress * 100);

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.badgeGridCard,
        badge.unlocked && { borderColor: visuals.softBorder },
        isMaxed && styles.badgeGridCardMaxed,
        pressed && styles.badgeRowPressed,
      ]}
    >
      {/* Top row: Tier badge pill (or prestigious gold Max seal) */}
      <View style={styles.badgeGridHeader}>
        <View
          style={[
            styles.badgeGridTierPill,
            {
              backgroundColor: badge.unlocked ? visuals.softBg : COLORS.bgSurfaceMuted,
              borderColor: badge.unlocked ? visuals.softBorder : COLORS.borderSubtle,
            },
          ]}
        >
          <Text
            style={[
              styles.badgeGridTierText,
              { color: badge.unlocked ? visuals.inkText : COLORS.textTertiary },
            ]}
            numberOfLines={1}
          >
            {tierLabel}
          </Text>
        </View>

        {isMaxed ? (
          <View style={styles.badgeMaxSeal}>
            <Ionicons name="sparkles" size={10} color={COLORS.rewardGoldText} />
            <Text style={styles.badgeMaxSealText} numberOfLines={1}>
              {maxLabel}
            </Text>
          </View>
        ) : (
          <Text style={styles.badgeGridPct} numberOfLines={1}>
            {pct}%
          </Text>
        )}
      </View>

      {/* Center Field Atlas Medallion */}
      <View style={styles.badgeGridMedalWrap}>
        <MasteryMedal
          tier={badge.tier}
          icon={badge.icon}
          level={badge.level}
          size={66}
          showLevelBadge={badge.unlocked}
        />
      </View>

      {/* Title + progress bar + metric */}
      <View style={styles.badgeGridFooter}>
        <Text
          style={[styles.badgeGridTitle, !badge.unlocked && styles.rowTitleLocked]}
          numberOfLines={1}
        >
          {title}
        </Text>

        <View style={styles.thinBarTrack}>
          <View
            style={[
              styles.thinBarFill,
              {
                width: `${pct}%`,
                backgroundColor: badge.unlocked ? visuals.metalMid : COLORS.textTertiary,
              },
            ]}
          />
        </View>

        <Text style={styles.badgeGridMeta} numberOfLines={1}>
          {isMaxed ? badge.currentText : `${badge.currentText} / ${badge.targetText}`}
        </Text>
      </View>
    </Pressable>
  );
};

function chunkPairs<T>(items: T[]): Array<[T, T | null]> {
  const pairs: Array<[T, T | null]> = [];
  for (let i = 0; i < items.length; i += 2) {
    pairs.push([items[i], items[i + 1] ?? null]);
  }
  return pairs;
}

const EncounterCoin: React.FC<{
  name: string;
  count: number;
  rarity: 'normal' | 'rare';
  source: ImageSourcePropType;
  onPress: () => void;
}> = ({ name, count, rarity, source, onPress }) => {
  const ringColor = rarity === 'rare' ? COLORS.metalGold : COLORS.metalBronze;
  const innerBg = rarity === 'rare' ? '#FDF5E2' : '#FAF5EB';
  const discovered = count > 0;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.coinWrap, pressed && styles.pressed]}
    >
      <View style={styles.coinFrame}>
        <View
          style={[
            styles.coinOuterRing,
            discovered
              ? { borderColor: ringColor, backgroundColor: innerBg }
              : styles.coinOuterRingLocked,
          ]}
        >
          <View
            style={[
              styles.coinInnerRing,
              { borderColor: discovered ? ringColor : COLORS.borderSubtle },
            ]}
          >
            <Image
              source={source}
              style={[styles.coinImg, !discovered && styles.coinImgLocked]}
              resizeMode="contain"
            />
          </View>
        </View>

        {rarity === 'rare' && discovered && (
          <View style={styles.coinRareStar}>
            <Ionicons name="sparkles" size={10} color={COLORS.textInverse} />
          </View>
        )}

        <View
          style={[
            styles.coinCountPill,
            discovered
              ? { backgroundColor: COLORS.bgInk }
              : { backgroundColor: COLORS.bgSurfaceMuted },
          ]}
        >
          <Text
            style={[styles.coinCountText, !discovered && { color: COLORS.textSecondary }]}
            numberOfLines={1}
          >
            ×{count}
          </Text>
        </View>
      </View>
      <Text style={styles.coinName} numberOfLines={1}>
        {name}
      </Text>
    </Pressable>
  );
};

export const QuestsAndBadgesModal: React.FC<QuestsAndBadgesModalProps> = ({
  visible,
  onClose,
  progressStats,
  activities,
  recentImpacts,
  catEncounters,
  catCounts,
  questXp,
  claimedQuests,
  onClaimQuests,
  onSelectBadge,
}) => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<ModalTab>('daily');
  const [badgeFilter, setBadgeFilter] = useState<BadgeFilter>('all');
  const [nowTick, setNowTick] = useState(() => new Date());
  const [xpGuideOpen, setXpGuideOpen] = useState(false);
  const [selectedCompanion, setSelectedCompanion] = useState<CompanionSheetId | null>(null);

  useEffect(() => {
    if (!visible) return;
    const immediate = setTimeout(() => setNowTick(new Date()), 0);
    const id = setInterval(() => setNowTick(new Date()), 60_000);
    return () => {
      clearTimeout(immediate);
      clearInterval(id);
    };
  }, [visible]);

  const { daily, weekly } = useMemo(
    () =>
      computeQuests({
        activities,
        recentImpacts,
        catEncounters,
        currentStreakDays: progressStats.currentStreakDays,
        claimedQuests,
        now: nowTick,
      }),
    [
      activities,
      recentImpacts,
      catEncounters,
      progressStats.currentStreakDays,
      claimedQuests,
      nowTick,
    ],
  );

  const dailyClaimable = useMemo(() => daily.filter((q) => q.status === 'claimable'), [daily]);
  const weeklyClaimable = useMemo(() => weekly.filter((q) => q.status === 'claimable'), [weekly]);

  const activeScope: QuestScope = activeTab === 'weekly' ? 'weekly' : 'daily';
  const activeQuests = activeTab === 'weekly' ? weekly : daily;
  const activeClaimable = activeTab === 'weekly' ? weeklyClaimable : dailyClaimable;

  const filteredBadges = useMemo(
    () => sortAndFilterBadges(progressStats.badges, badgeFilter),
    [progressStats.badges, badgeFilter],
  );

  const inProgressBadges = useMemo(
    () => filteredBadges.filter((b) => b.nextThreshold !== null),
    [filteredBadges],
  );
  const maxedBadges = useMemo(
    () => filteredBadges.filter((b) => b.nextThreshold === null),
    [filteredBadges],
  );
  const showSplitSections =
    badgeFilter === 'all' && inProgressBadges.length > 0 && maxedBadges.length > 0;

  const badgeIndexById = useMemo(
    () => new Map(progressStats.badges.map((b, idx) => [b.id, idx])),
    [progressStats.badges],
  );

  const recentNewKmTotal = useMemo(
    () => recentImpacts.reduce((sum, imp) => sum + Math.max(0, imp.newKm || 0), 0),
    [recentImpacts],
  );

  const xpBreakdown = useMemo(
    () =>
      computeUnifiedXp({
        activities,
        coveredCityMeters: progressStats.coveredCityMeters,
        recentNewKm: recentNewKmTotal,
        badges: progressStats.badges,
        catCounts,
        questXp,
      }),
    [
      activities,
      progressStats.coveredCityMeters,
      recentNewKmTotal,
      progressStats.badges,
      catCounts,
      questXp,
    ],
  );

  const levelState = useMemo(() => resolveLevelFromXp(xpBreakdown.totalXp), [xpBreakdown.totalXp]);
  const headerBarPct = Math.round(levelState.progress * 100);
  const rankTitle = t(`progression.ranks.${levelState.rank.id}`);
  const nextRankTitle = levelState.nextRank
    ? t(`progression.ranks.${levelState.nextRank.id}`)
    : null;

  const handleClaimOne = (quest: QuestItem) => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const periodKey = getQuestPeriodKey(quest.scope, nowTick);
    onClaimQuests(periodKey, [{ id: quest.id, rewardXp: quest.rewardXp }]);
  };

  const handleClaimAll = () => {
    if (activeClaimable.length < 2) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const periodKey = getQuestPeriodKey(activeScope, nowTick);
    onClaimQuests(
      periodKey,
      activeClaimable.map((q) => ({ id: q.id, rewardXp: q.rewardXp })),
    );
  };

  const resetLabel = formatResetCountdown(activeScope, nowTick);

  const renderBadgeGrid = (badges: MasteryBadge[]) => (
    <View style={styles.badgeGrid}>
      {chunkPairs(badges).map(([left, right]) => (
        <View key={left.id} style={styles.badgeGridRow}>
          <BadgeGridCard
            badge={left}
            title={t(`progress.mastery.${left.id}`)}
            tierLabel={t(`progress.tiers.${left.tier}`)}
            maxLabel={t('quests.maxTag')}
            onPress={() => {
              void Haptics.selectionAsync();
              const originalIdx = badgeIndexById.get(left.id) ?? 0;
              onSelectBadge(originalIdx);
            }}
          />
          {right ? (
            <BadgeGridCard
              badge={right}
              title={t(`progress.mastery.${right.id}`)}
              tierLabel={t(`progress.tiers.${right.tier}`)}
              maxLabel={t('quests.maxTag')}
              onPress={() => {
                void Haptics.selectionAsync();
                const originalIdx = badgeIndexById.get(right.id) ?? 0;
                onSelectBadge(originalIdx);
              }}
            />
          ) : (
            <View style={{ flex: 1 }} />
          )}
        </View>
      ))}
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {/* 1. Header */}
        <View style={styles.header}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {t('quests.title')}
          </Text>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <Ionicons name="close" size={18} color={COLORS.textPrimary} />
          </Pressable>
        </View>

        {/* 2. Fixed Global Explorer Level Card (tappable for XP Breakdown & Rank Guide) */}
        <View style={styles.topFixedSection}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setXpGuideOpen(true);
            }}
            style={({ pressed }) => [styles.explorerBanner, pressed && styles.pressed]}
          >
            <View style={styles.explorerBannerTop}>
              <View style={styles.explorerCrest}>
                <Ionicons name="shield-checkmark" size={18} color={levelState.rank.accentColor} />
                <Text style={styles.explorerLevelText} numberOfLines={1}>
                  {rankTitle}
                </Text>
                <View style={styles.explorerLvPill}>
                  <Text style={styles.explorerLvPillText} numberOfLines={1}>
                    Lv.{levelState.level}
                  </Text>
                </View>
              </View>
              <View style={styles.explorerInfoHint}>
                <Text style={styles.explorerSubCount} numberOfLines={1}>
                  {t('progression.howXpWorksShort')}
                </Text>
                <Ionicons name="information-circle-outline" size={15} color={COLORS.textTertiary} />
              </View>
            </View>
            <View style={styles.explorerBarTrack}>
              <View style={[styles.explorerBarFill, { width: `${headerBarPct}%` }]} />
            </View>
            <View style={styles.explorerXpRow}>
              <Text style={styles.explorerXpText} numberOfLines={1}>
                {levelState.xpInCurrentLevel.toLocaleString()} /{' '}
                {levelState.xpForNextLevel.toLocaleString()} XP
              </Text>
              <View style={styles.explorerFooterRight}>
                {progressStats.weeklyStreak.currentWeeks > 0 && (
                  <Text style={styles.explorerStreakChip} numberOfLines={1}>
                    {t('progression.weeklyStreakPill', {
                      weeks: progressStats.weeklyStreak.currentWeeks,
                    })}
                    {progressStats.weeklyStreak.freezesAvailable > 0
                      ? ` · ❄${progressStats.weeklyStreak.freezesAvailable}`
                      : ''}
                  </Text>
                )}
                <Text style={styles.explorerNextLvText} numberOfLines={1}>
                  {t('quests.nextLevel', { level: levelState.level + 1 })}
                </Text>
              </View>
            </View>
          </Pressable>

          {/* 3. Segmented Tabs (Daily | Weekly | Badges) */}
          <View style={styles.segWrap}>
            {(
              [
                { id: 'daily', label: t('quests.tabs.daily'), badge: dailyClaimable.length },
                { id: 'weekly', label: t('quests.tabs.weekly'), badge: weeklyClaimable.length },
                { id: 'badges', label: t('quests.tabs.badges'), badge: 0 },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setActiveTab(tab.id);
                  }}
                  style={[styles.segBtn, active && styles.segBtnActive]}
                >
                  <Text style={[styles.segText, active && styles.segTextActive]} numberOfLines={1}>
                    {tab.label}
                  </Text>
                  {tab.badge > 0 && (
                    <View style={styles.segBadge}>
                      <Text style={styles.segBadgeText} numberOfLines={1}>
                        {tab.badge}
                      </Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>

          {/* 4. Tab Context Bar */}
          {activeTab === 'badges' ? (
            <View style={styles.filterRow}>
              {(
                [
                  { id: 'all', label: t('quests.filters.all') },
                  { id: 'near_unlock', label: t('quests.filters.nearUnlock') },
                  { id: 'maxed', label: t('quests.filters.maxed') },
                ] as const
              ).map((chip) => {
                const active = badgeFilter === chip.id;
                return (
                  <Pressable
                    key={chip.id}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setBadgeFilter(chip.id);
                    }}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                  >
                    <Text
                      style={[styles.filterChipText, active && styles.filterChipTextActive]}
                      numberOfLines={1}
                    >
                      {chip.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <View style={styles.contextBar}>
              <Text style={styles.countdownText} numberOfLines={1}>
                {t('quests.resetsIn', { time: resetLabel })}
              </Text>
              {activeClaimable.length >= 2 && (
                <Pressable
                  onPress={handleClaimAll}
                  style={({ pressed }) => [styles.claimAllBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.claimAllBtnText} numberOfLines={1}>
                    {t('quests.claimAll')}
                  </Text>
                </Pressable>
              )}
            </View>
          )}
        </View>

        {/* 5. Scrollable 1-Column List */}
        <ScrollView contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
          {activeTab === 'badges' ? (
            <>
              {/* Compact EncounterCoin Strip (tappable for Companion Codex) */}
              <View style={styles.encounterSection}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.eyebrow}>{t('quests.catEncounters')}</Text>
                  <Text style={styles.eyebrowHint}>{t('encounters.tapToInspect')}</Text>
                </View>
                <View style={styles.encounterRow}>
                  <EncounterCoin
                    name="Cappuccino"
                    count={catCounts.cappuccino}
                    rarity="normal"
                    source={require('../../assets/mascot/splash-mascot.png')}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedCompanion('cappuccino');
                    }}
                  />
                  <EncounterCoin
                    name="Limoncello"
                    count={catCounts.limoncello}
                    rarity="rare"
                    source={require('../../assets/mascot/limoncello.png')}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedCompanion('limoncello');
                    }}
                  />
                  <Pressable
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedCompanion('mystery');
                    }}
                    style={({ pressed }) => [styles.coinWrap, pressed && styles.pressed]}
                  >
                    <View style={styles.coinFrame}>
                      <View style={styles.coinEmptySlot}>
                        <Ionicons name="paw-outline" size={20} color={COLORS.textTertiary} />
                      </View>
                    </View>
                    <Text style={styles.coinNameMuted} numberOfLines={1}>
                      {t('quests.discoverMore')}
                    </Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.sectionDivider} />

              {filteredBadges.length > 0 ? (
                showSplitSections ? (
                  <>
                    <Text style={styles.eyebrow}>{t('quests.inProgressSection')}</Text>
                    {renderBadgeGrid(inProgressBadges)}
                    <Text style={[styles.eyebrow, { marginTop: 12 }]}>
                      {t('quests.maxedSection')}
                    </Text>
                    {renderBadgeGrid(maxedBadges)}
                  </>
                ) : (
                  renderBadgeGrid(filteredBadges)
                )
              ) : (
                <View style={styles.emptyCard}>
                  <Ionicons name="ribbon-outline" size={22} color={COLORS.textTertiary} />
                  <Text style={styles.emptyText}>
                    {badgeFilter === 'maxed' ? t('quests.emptyMaxed') : t('quests.emptyNearUnlock')}
                  </Text>
                </View>
              )}
            </>
          ) : (
            <View style={styles.listStack}>
              {activeQuests.map((quest) => (
                <QuestRow
                  key={quest.id}
                  quest={quest}
                  title={t(quest.titleKey)}
                  description={t(quest.descKey)}
                  claimLabel={t('quests.claim')}
                  onClaim={() => handleClaimOne(quest)}
                />
              ))}
            </View>
          )}
        </ScrollView>

        {/* Explorer Rank & XP Breakdown Sheet */}
        <Modal
          visible={xpGuideOpen}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setXpGuideOpen(false)}
        >
          <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
            <View style={styles.header}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {t('progression.xpGuideTitle')}
              </Text>
              <Pressable onPress={() => setXpGuideOpen(false)} style={styles.closeBtn} hitSlop={8}>
                <Ionicons name="close" size={18} color={COLORS.textPrimary} />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.guideContent}
              showsVerticalScrollIndicator={false}
            >
              {/* Current Rank Hero */}
              <View style={styles.explorerBanner}>
                <View style={styles.explorerBannerTop}>
                  <View style={styles.explorerCrest}>
                    <Ionicons
                      name="shield-checkmark"
                      size={20}
                      color={levelState.rank.accentColor}
                    />
                    <Text style={styles.explorerLevelText}>{rankTitle}</Text>
                  </View>
                  <View style={styles.explorerLvPill}>
                    <Text style={styles.explorerLvPillText}>Lv.{levelState.level}</Text>
                  </View>
                </View>
                <Text style={styles.guideTotalXp}>
                  {t('progression.totalXpLabel', {
                    xp: xpBreakdown.totalXp.toLocaleString(),
                  })}
                </Text>
                <View style={styles.explorerBarTrack}>
                  <View style={[styles.explorerBarFill, { width: `${headerBarPct}%` }]} />
                </View>
                <View style={styles.explorerXpRow}>
                  <Text style={styles.explorerXpText}>
                    {levelState.xpInCurrentLevel.toLocaleString()} /{' '}
                    {levelState.xpForNextLevel.toLocaleString()} XP
                  </Text>
                  {nextRankTitle && levelState.nextRank ? (
                    <Text style={styles.explorerNextLvText}>
                      {t('progression.nextRankAt', {
                        rank: nextRankTitle,
                        level: levelState.nextRank.minLevel,
                      })}
                    </Text>
                  ) : (
                    <Text style={styles.explorerNextLvText}>{t('progression.maxRankReached')}</Text>
                  )}
                </View>
              </View>

              {/* Your XP Breakdown */}
              <View style={styles.guideCard}>
                <Text style={styles.eyebrow}>{t('progression.yourBreakdown')}</Text>
                {[
                  {
                    icon: 'compass-outline' as const,
                    label: t('progression.sources.newStreets'),
                    rate: t('progression.rates.newStreets', { xp: XP_RATES.newStreetPerKm }),
                    value: xpBreakdown.newStreetsXp,
                  },
                  {
                    icon: 'ribbon-outline' as const,
                    label: t('progression.sources.mastery'),
                    rate: t('progression.rates.mastery'),
                    value: xpBreakdown.masteryXp,
                  },
                  {
                    icon: 'checkmark-done-outline' as const,
                    label: t('progression.sources.quests'),
                    rate: t('progression.rates.quests'),
                    value: xpBreakdown.questsXp,
                  },
                  {
                    icon: 'paw-outline' as const,
                    label: t('progression.sources.encounters'),
                    rate: t('progression.rates.encounters', {
                      daily: XP_RATES.catCappuccino,
                      rare: XP_RATES.catLimoncello,
                    }),
                    value: xpBreakdown.encountersXp,
                  },
                  {
                    icon: 'footsteps-outline' as const,
                    label: t('progression.sources.distance'),
                    rate: t('progression.rates.distance', { xp: XP_RATES.distancePerKm }),
                    value: xpBreakdown.distanceXp,
                  },
                ].map((row) => (
                  <View key={row.label} style={styles.breakdownRow}>
                    <View style={styles.breakdownIcon}>
                      <Ionicons name={row.icon} size={17} color={COLORS.brandPrimary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.breakdownTitle}>{row.label}</Text>
                      <Text style={styles.rowDesc}>{row.rate}</Text>
                    </View>
                    <Text style={styles.breakdownValue}>+{row.value.toLocaleString()} XP</Text>
                  </View>
                ))}
              </View>

              {/* Explorer Ranks Progression */}
              <View style={styles.guideCard}>
                <Text style={styles.eyebrow}>{t('progression.allRanksTitle')}</Text>
                <View style={styles.rankList}>
                  {EXPLORER_RANKS.map((rank) => {
                    const isCurrent = rank.id === levelState.rank.id;
                    const isUnlocked = levelState.level > (rank.maxLevel ?? Infinity);
                    const isUpcoming = levelState.level < rank.minLevel;
                    const levelRangeText =
                      rank.maxLevel !== null
                        ? t('progression.rankLevelRange', {
                            min: rank.minLevel,
                            max: rank.maxLevel,
                          })
                        : t('progression.rankLevelPlus', { min: rank.minLevel });
                    const milestoneXp = cumulativeXpForLevel(rank.minLevel);
                    const milestoneLabel =
                      milestoneXp >= 1000
                        ? `${(milestoneXp / 1000).toFixed(1).replace(/\.0$/, '')}k XP`
                        : `${milestoneXp.toLocaleString()} XP`;

                    return (
                      <View
                        key={rank.id}
                        style={[
                          styles.rankRow,
                          isCurrent && [styles.rankRowCurrent, { borderColor: rank.accentColor }],
                        ]}
                      >
                        {isUnlocked ? (
                          <View style={[styles.rankCrest, { backgroundColor: rank.accentColor }]}>
                            <Ionicons name="checkmark" size={16} color={COLORS.textInverse} />
                          </View>
                        ) : isCurrent ? (
                          <View style={[styles.rankCrest, styles.rankCrestCurrent]}>
                            <Ionicons name="shield-checkmark" size={18} color={rank.accentColor} />
                          </View>
                        ) : (
                          <View style={[styles.rankCrest, styles.rankCrestLocked]}>
                            <Ionicons
                              name="lock-closed-outline"
                              size={15}
                              color={COLORS.textTertiary}
                            />
                          </View>
                        )}

                        <View style={styles.rankInfo}>
                          <View style={styles.rankTitleRow}>
                            <Text
                              style={[
                                styles.rankTitle,
                                isCurrent && styles.rankTitleCurrent,
                                isUpcoming && styles.rankTitleLocked,
                              ]}
                              numberOfLines={1}
                            >
                              {t(`progression.ranks.${rank.id}`)}
                            </Text>
                            {isCurrent && (
                              <View style={styles.rankCurrentPill}>
                                <Text style={styles.rankCurrentPillText}>
                                  {t('progression.currentRankTag')}
                                </Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.rankLevelText}>{levelRangeText}</Text>
                        </View>

                        {isUpcoming && <Text style={styles.rankMilestoneXp}>{milestoneLabel}</Text>}
                      </View>
                    );
                  })}
                </View>
              </View>

              {/* Weekly Streak & Streak Freezes */}
              <View style={styles.guideCard}>
                <Text style={styles.eyebrow}>{t('progression.weeklyStreakTitle')}</Text>
                <View style={styles.streakSummaryRow}>
                  <View style={styles.streakStatBox}>
                    <Text style={styles.streakStatNum}>
                      {progressStats.weeklyStreak.currentWeeks}
                    </Text>
                    <Text style={styles.rowDesc}>{t('progression.currentWeeks')}</Text>
                  </View>
                  <View style={styles.streakStatBox}>
                    <Text style={styles.streakStatNum}>
                      {progressStats.weeklyStreak.longestWeeks}
                    </Text>
                    <Text style={styles.rowDesc}>{t('progression.bestWeeks')}</Text>
                  </View>
                  <View style={styles.streakStatBox}>
                    <Text style={styles.streakStatNum}>
                      {progressStats.weeklyStreak.freezesAvailable}/{MAX_STREAK_FREEZES}
                    </Text>
                    <Text style={styles.rowDesc}>{t('progression.streakFreezes')}</Text>
                  </View>
                </View>
                <Text style={styles.rowDesc}>{t('progression.weeklyStreakExplain')}</Text>
              </View>
            </ScrollView>
          </SafeAreaView>
        </Modal>

        {/* Companion Codex Sheet */}
        <Modal
          visible={selectedCompanion !== null}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setSelectedCompanion(null)}
        >
          <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
            <View style={styles.header}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {selectedCompanion === 'cappuccino'
                  ? 'Cappuccino'
                  : selectedCompanion === 'limoncello'
                    ? 'Limoncello'
                    : t('quests.discoverMore')}
              </Text>
              <Pressable
                onPress={() => setSelectedCompanion(null)}
                style={styles.closeBtn}
                hitSlop={8}
              >
                <Ionicons name="close" size={18} color={COLORS.textPrimary} />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.guideContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.companionHero}>
                {selectedCompanion === 'mystery' ? (
                  <View style={styles.companionMysteryCircle}>
                    <Ionicons name="paw-outline" size={48} color={COLORS.textTertiary} />
                  </View>
                ) : (
                  <Image
                    source={
                      selectedCompanion === 'limoncello'
                        ? require('../../assets/mascot/limoncello.png')
                        : require('../../assets/mascot/splash-mascot.png')
                    }
                    style={styles.companionArt}
                    resizeMode="contain"
                  />
                )}
                <View style={styles.companionBadgeRow}>
                  <View style={styles.xpPill}>
                    <Text style={styles.xpPillText}>
                      {selectedCompanion === 'limoncello'
                        ? t('encounters.rareBadge')
                        : selectedCompanion === 'cappuccino'
                          ? t('encounters.dailyBadge')
                          : t('encounters.comingSoonBadge')}
                    </Text>
                  </View>
                  {selectedCompanion !== 'mystery' && (
                    <View style={styles.companionCountBadge}>
                      <Text style={styles.companionCountText}>
                        {t('encounters.collectedCount', {
                          count:
                            selectedCompanion === 'limoncello'
                              ? catCounts.limoncello
                              : catCounts.cappuccino,
                        })}
                      </Text>
                    </View>
                  )}
                </View>
              </View>

              <View style={styles.guideCard}>
                <Text style={styles.eyebrow}>{t('encounters.storyHeading')}</Text>
                <Text style={styles.companionBody}>
                  {selectedCompanion === 'limoncello'
                    ? t('encounters.codex.limoncelloBio')
                    : selectedCompanion === 'cappuccino'
                      ? t('encounters.codex.cappuccinoBio')
                      : t('encounters.codex.mysteryBio')}
                </Text>
              </View>

              <View style={styles.guideCard}>
                <Text style={styles.eyebrow}>{t('encounters.howToFindHeading')}</Text>
                <Text style={styles.companionBody}>
                  {selectedCompanion === 'limoncello'
                    ? t('encounters.codex.limoncelloHow', { xp: XP_RATES.catLimoncello })
                    : selectedCompanion === 'cappuccino'
                      ? t('encounters.codex.cappuccinoHow', { xp: XP_RATES.catCappuccino })
                      : t('encounters.codex.mysteryHow')}
                </Text>
              </View>
            </ScrollView>
          </SafeAreaView>
        </Modal>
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
    fontSize: 24,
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
  topFixedSection: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
  },
  explorerBanner: {
    backgroundColor: COLORS.bgInk,
    borderRadius: RADIUS.card,
    padding: 14,
    gap: 8,
  },
  explorerBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  explorerCrest: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  explorerLevelText: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textInverse,
  },
  explorerLvPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  explorerLvPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.rewardGold,
    fontVariant: ['tabular-nums'],
  },
  explorerInfoHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  explorerFooterRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  explorerStreakChip: {
    fontSize: 11,
    fontWeight: '600',
    color: '#FDE68A',
    fontVariant: ['tabular-nums'],
  },
  explorerSubCount: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textTertiary,
    fontVariant: ['tabular-nums'],
  },
  explorerBarTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  explorerBarFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: COLORS.rewardGold,
  },
  explorerXpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  explorerXpText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.rewardGold,
    fontVariant: ['tabular-nums'],
  },
  explorerNextLvText: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.textTertiary,
    fontVariant: ['tabular-nums'],
  },
  segWrap: {
    flexDirection: 'row',
    backgroundColor: COLORS.bgSurfaceMuted,
    borderRadius: RADIUS.pill,
    padding: 3,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    height: 34,
    borderRadius: RADIUS.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8,
  },
  segBtnActive: {
    backgroundColor: COLORS.bgInk,
  },
  segText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  segTextActive: {
    color: COLORS.textInverse,
  },
  segBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: COLORS.rewardGold,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  segBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.bgInk,
    fontVariant: ['tabular-nums'],
  },
  contextBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 28,
  },
  countdownText: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  claimAllBtn: {
    backgroundColor: COLORS.rewardGold,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  claimAllBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.bgInk,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSurfaceMuted,
  },
  filterChipActive: {
    backgroundColor: COLORS.brandPrimary,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  filterChipTextActive: {
    color: COLORS.textInverse,
  },
  listContent: {
    padding: 16,
    gap: 12,
    paddingBottom: 36,
  },
  listStack: {
    gap: 8,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  sectionDivider: {
    height: 1,
    backgroundColor: COLORS.borderSubtle,
  },
  questCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.bgSurface,
    borderRadius: RADIUS.row,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  questCardClaimable: {
    borderWidth: 1.5,
    borderColor: COLORS.rewardGold,
  },
  questCardClaimed: {
    opacity: 0.55,
  },
  questIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.bgIconNeutral,
    alignItems: 'center',
    justifyContent: 'center',
  },
  questCenter: {
    flex: 1,
    gap: 5,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  rowDesc: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '400',
    color: COLORS.textSecondary,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  eyebrowHint: {
    fontSize: 11,
    fontWeight: '500',
    color: COLORS.textTertiary,
  },
  guideContent: {
    padding: 16,
    gap: 14,
    paddingBottom: 40,
  },
  guideTotalXp: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.textTertiary,
    fontVariant: ['tabular-nums'],
  },
  guideCard: {
    backgroundColor: COLORS.bgSurface,
    borderRadius: RADIUS.card,
    padding: 14,
    gap: 12,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  breakdownIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.bgIconNeutral,
    alignItems: 'center',
    justifyContent: 'center',
  },
  breakdownTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  breakdownValue: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.brandPrimary,
    fontVariant: ['tabular-nums'],
  },
  rankList: {
    gap: 8,
  },
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: RADIUS.row,
  },
  rankRowCurrent: {
    backgroundColor: COLORS.bgCanvas,
    borderWidth: 1,
  },
  rankCrest: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankCrestCurrent: {
    backgroundColor: COLORS.bgSurface,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  rankCrestLocked: {
    backgroundColor: COLORS.bgSurfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  rankInfo: {
    flex: 1,
    gap: 1,
  },
  rankTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rankTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textPrimary,
    flexShrink: 1,
  },
  rankTitleCurrent: {
    fontWeight: '700',
  },
  rankTitleLocked: {
    color: COLORS.textSecondary,
  },
  rankCurrentPill: {
    backgroundColor: COLORS.brandPrimarySoft,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  rankCurrentPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.brandPrimary,
  },
  rankLevelText: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  rankMilestoneXp: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  streakSummaryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  streakStatBox: {
    flex: 1,
    backgroundColor: COLORS.bgCanvas,
    borderRadius: RADIUS.row,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 2,
  },
  streakStatNum: {
    fontSize: 20,
    fontWeight: '800',
    color: COLORS.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  companionHero: {
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
  },
  companionArt: {
    width: 148,
    height: 148,
  },
  companionMysteryCircle: {
    width: 124,
    height: 124,
    borderRadius: 62,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.bgSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  companionBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  companionCountBadge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSurfaceMuted,
  },
  companionCountText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  companionBody: {
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.textPrimary,
  },
  rowTitleLocked: {
    color: COLORS.textSecondary,
  },
  thinBarTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.bgSurfaceMuted,
    overflow: 'hidden',
  },
  thinBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  rowMeta: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  questRight: {
    width: 84,
    alignItems: 'center',
    justifyContent: 'center',
  },
  xpPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.rewardGoldSoft,
  },
  xpPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.rewardGoldText,
    fontVariant: ['tabular-nums'],
  },
  claimBtn: {
    width: 80,
    height: 32,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.rewardGold,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  claimBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.bgInk,
  },
  pressed: {
    opacity: 0.85,
  },
  encounterSection: {
    gap: 10,
  },
  encounterRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-around',
    paddingVertical: 4,
  },
  coinWrap: {
    alignItems: 'center',
    gap: 6,
    width: 92,
  },
  coinFrame: {
    width: 60,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coinOuterRing: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 2,
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coinOuterRingLocked: {
    borderColor: COLORS.borderSubtle,
    borderStyle: 'dashed',
    backgroundColor: COLORS.bgSurfaceMuted,
  },
  coinInnerRing: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  coinImg: {
    width: 40,
    height: 40,
  },
  coinImgLocked: {
    opacity: 0.35,
  },
  coinRareStar: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: COLORS.metalGold,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: COLORS.bgCanvas,
  },
  coinCountPill: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    minWidth: 24,
    height: 18,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: COLORS.bgCanvas,
  },
  coinCountText: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.textInverse,
    fontVariant: ['tabular-nums'],
  },
  coinEmptySlot: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.bgCanvas,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coinName: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  coinNameMuted: {
    fontSize: 11,
    fontWeight: '500',
    color: COLORS.textTertiary,
  },
  badgeGrid: {
    gap: 10,
  },
  badgeGridRow: {
    flexDirection: 'row',
    gap: 10,
  },
  badgeGridCard: {
    flex: 1,
    backgroundColor: COLORS.bgSurface,
    borderRadius: RADIUS.card,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 12,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    gap: 8,
  },
  badgeGridCardMaxed: {
    borderColor: '#E5C77B',
    backgroundColor: '#FFFDF8',
  },
  badgeRowPressed: {
    backgroundColor: COLORS.bgCanvas,
  },
  badgeGridHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  badgeGridTierPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  badgeGridTierText: {
    fontSize: 10,
    fontWeight: '700',
  },
  badgeMaxSeal: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.rewardGoldSoft,
  },
  badgeMaxSealText: {
    fontSize: 10,
    fontWeight: '800',
    color: COLORS.rewardGoldText,
  },
  badgeGridPct: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  badgeGridMedalWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
  },
  badgeGridFooter: {
    gap: 6,
    alignItems: 'center',
  },
  badgeGridTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.textPrimary,
    textAlign: 'center',
  },
  badgeGridMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textSecondary,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  emptyCard: {
    backgroundColor: COLORS.bgSurface,
    borderRadius: RADIUS.row,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    paddingVertical: 28,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.textSecondary,
    textAlign: 'center',
  },
});
