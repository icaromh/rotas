import React, { useEffect, useMemo, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import type { LocalActivity } from '@rotas/core';
import type { StoredCatEncounterRow } from '../storage/db';
import { getTierVisuals, type MasteryBadge, type ProgressStats } from '../utils/achievements';
import type { RecentActivityImpact } from '../utils/cityProgressUpdater';
import {
  computeQuests,
  formatQuestProgress,
  formatResetCountdown,
  getQuestPeriodKey,
  QUEST_XP_PER_LEVEL,
  sortAndFilterBadges,
  type BadgeFilter,
  type QuestItem,
  type QuestScope,
} from '../utils/quests';

type ModalTab = 'daily' | 'weekly' | 'badges';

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
  claimLabel: string;
  onClaim: () => void;
}> = ({ quest, title, claimLabel, onClaim }) => {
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
      <View style={[styles.questIconCircle, { backgroundColor: quest.tintBg }]}>
        <Ionicons name={quest.icon} size={20} color={quest.tintColor} />
      </View>

      <View style={styles.questCenter}>
        <Text style={styles.questTitle} numberOfLines={1}>
          {title}
        </Text>
        <View style={styles.thinBarTrack}>
          <View
            style={[
              styles.thinBarFill,
              {
                width: `${Math.round(pct * 100)}%`,
                backgroundColor: isClaimable ? '#eab308' : isClaimed ? '#4a6b46' : quest.tintColor,
              },
            ]}
          />
        </View>
        <Text style={styles.questProgressText} numberOfLines={1}>
          {formatQuestProgress(quest)}
        </Text>
      </View>

      <View style={styles.questRight}>
        {isClaimable ? (
          <Pressable
            onPress={onClaim}
            style={({ pressed }) => [styles.claimBtn, pressed && styles.claimBtnPressed]}
          >
            <Text style={styles.claimBtnText} numberOfLines={1}>
              {claimLabel}
            </Text>
          </Pressable>
        ) : isClaimed ? (
          <View style={styles.claimedCheckWrap}>
            <Ionicons name="checkmark-circle" size={26} color="#4a6b46" />
          </View>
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

const BadgeRow: React.FC<{
  badge: MasteryBadge;
  title: string;
  tierLabel: string;
  maxLabel: string;
  onPress: () => void;
}> = ({ badge, title, tierLabel, maxLabel, onPress }) => {
  const visuals = getTierVisuals(badge.tier);
  const isMaxed = badge.nextThreshold === null;
  const pct = Math.round(badge.progress * 100);
  const leftAccent = badge.unlocked ? visuals.bgInner : '#d6d1c6';

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.badgeRowCard,
        { borderLeftColor: leftAccent },
        isMaxed && styles.badgeRowMaxed,
        pressed && styles.badgeRowPressed,
      ]}
    >
      <View
        style={[
          styles.badgeRowIcon,
          {
            backgroundColor: badge.unlocked ? visuals.bg : '#e7e5e4',
            borderWidth: badge.unlocked ? 1.5 : 0,
            borderColor: visuals.border,
          },
        ]}
      >
        <Ionicons name={badge.icon} size={19} color={badge.unlocked ? visuals.text : '#78716c'} />
      </View>

      <View style={styles.badgeRowCenter}>
        <View style={styles.badgeRowTopLine}>
          <Text
            style={[styles.badgeRowTitle, !badge.unlocked && styles.badgeRowTitleLocked]}
            numberOfLines={1}
          >
            {title}
          </Text>
          <View
            style={[
              styles.badgeTierPill,
              badge.unlocked
                ? { backgroundColor: 'rgba(28, 25, 23, 0.07)' }
                : { backgroundColor: 'rgba(120, 113, 108, 0.12)' },
            ]}
          >
            <Text style={styles.badgeTierPillText} numberOfLines={1}>
              {tierLabel} · Lv.{badge.level}
            </Text>
          </View>
        </View>

        <View style={styles.thinBarTrack}>
          <View
            style={[
              styles.thinBarFill,
              {
                width: `${pct}%`,
                backgroundColor: badge.unlocked ? visuals.bgInner : '#a8a29e',
              },
            ]}
          />
        </View>

        <View style={styles.badgeRowBottomLine}>
          <Text style={styles.badgeRowMeta} numberOfLines={1}>
            {isMaxed ? badge.currentText : `${badge.currentText} / ${badge.targetText}`}
          </Text>
          <Text style={styles.badgeRowPct} numberOfLines={1}>
            {isMaxed ? maxLabel : `${pct}%`}
          </Text>
        </View>
      </View>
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

  const badgeIndexById = useMemo(
    () => new Map(progressStats.badges.map((b, idx) => [b.id, idx])),
    [progressStats.badges],
  );

  const bonusLevels = Math.floor(questXp / QUEST_XP_PER_LEVEL);
  const xpInLevel = questXp % QUEST_XP_PER_LEVEL;
  const effectiveLevel = progressStats.explorerLevel + bonusLevels;
  const effectiveMaxLevel = Math.max(progressStats.maxExplorerLevel, effectiveLevel);
  const headerBarPct = Math.round((xpInLevel / QUEST_XP_PER_LEVEL) * 100);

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

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {/* 1. Modal Header */}
        <View style={styles.header}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {t('quests.title')}
          </Text>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <Ionicons name="close" size={18} color="#1c1917" />
          </Pressable>
        </View>

        {/* 2. Fixed Global Explorer Level Card (never scrolls) */}
        <View style={styles.topFixedSection}>
          <View style={styles.explorerBanner}>
            <View style={styles.explorerBannerTop}>
              <View style={styles.explorerCrest}>
                <Ionicons name="shield-checkmark" size={18} color="#fbbf24" />
                <Text style={styles.explorerLevelText} numberOfLines={1}>
                  {t('progress.explorerLevel', { level: effectiveLevel })}
                </Text>
              </View>
              <Text style={styles.explorerSubCount} numberOfLines={1}>
                {effectiveLevel}/{effectiveMaxLevel}
              </Text>
            </View>
            <View style={styles.explorerBarTrack}>
              <View style={[styles.explorerBarFill, { width: `${headerBarPct}%` }]} />
            </View>
            <View style={styles.explorerXpRow}>
              <Text style={styles.explorerXpText} numberOfLines={1}>
                {xpInLevel} / {QUEST_XP_PER_LEVEL} XP
              </Text>
              <Text style={styles.explorerNextLvText} numberOfLines={1}>
                {t('quests.nextLevel', { level: effectiveLevel + 1 })}
              </Text>
            </View>
          </View>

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
                    <View style={[styles.segBadge, active && styles.segBadgeOnActive]}>
                      <Text
                        style={[styles.segBadgeText, active && styles.segBadgeTextOnActive]}
                        numberOfLines={1}
                      >
                        {tab.badge}
                      </Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>

          {/* 4. Context Bar */}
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
              <View style={styles.countdownRow}>
                <Ionicons name="time-outline" size={14} color="#78716c" />
                <Text style={styles.countdownText} numberOfLines={1}>
                  {t('quests.resetsIn', { time: resetLabel })}
                </Text>
              </View>
              {activeClaimable.length >= 2 && (
                <Pressable
                  onPress={handleClaimAll}
                  style={({ pressed }) => [styles.claimAllBtn, pressed && styles.claimBtnPressed]}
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
              {/* Compact horizontal strip for Cappuccino & Limoncello */}
              <View style={styles.catStrip}>
                <View style={styles.catStripItem}>
                  <Image
                    source={require('../../assets/mascot/splash-mascot.png')}
                    style={styles.catStripImg}
                    resizeMode="contain"
                  />
                  <Text style={styles.catStripName} numberOfLines={1}>
                    Cappuccino
                  </Text>
                  <Text style={styles.catStripCount} numberOfLines={1}>
                    × {catCounts.cappuccino}
                  </Text>
                </View>
                <View style={styles.catStripDivider} />
                <View style={styles.catStripItem}>
                  <Image
                    source={require('../../assets/mascot/limoncello.png')}
                    style={styles.catStripImg}
                    resizeMode="contain"
                  />
                  <Text style={styles.catStripName} numberOfLines={1}>
                    Limoncello
                  </Text>
                  <Text style={[styles.catStripCount, { color: '#b45309' }]} numberOfLines={1}>
                    × {catCounts.limoncello}
                  </Text>
                </View>
              </View>

              {filteredBadges.length > 0 ? (
                filteredBadges.map((badge) => (
                  <BadgeRow
                    key={badge.id}
                    badge={badge}
                    title={t(`progress.mastery.${badge.id}`)}
                    tierLabel={t(`progress.tiers.${badge.tier}`)}
                    maxLabel={t('quests.maxTag')}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      const originalIdx = badgeIndexById.get(badge.id) ?? 0;
                      onSelectBadge(originalIdx);
                    }}
                  />
                ))
              ) : (
                <View style={styles.emptyCard}>
                  <Ionicons name="ribbon-outline" size={24} color="#a8a29e" />
                  <Text style={styles.emptyText}>
                    {badgeFilter === 'maxed' ? t('quests.emptyMaxed') : t('quests.emptyNearUnlock')}
                  </Text>
                </View>
              )}
            </>
          ) : (
            activeQuests.map((quest) => (
              <QuestRow
                key={quest.id}
                quest={quest}
                title={t(quest.titleKey)}
                claimLabel={t('quests.claim')}
                onClaim={() => handleClaimOne(quest)}
              />
            ))
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#f6f4ee',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e5e0d5',
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#1c1917',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topFixedSection: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e8e4da',
  },
  explorerBanner: {
    backgroundColor: '#1c1917',
    borderRadius: 16,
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
    fontWeight: '800',
    color: '#ffffff',
  },
  explorerSubCount: {
    fontSize: 12,
    fontWeight: '700',
    color: '#a8a29e',
    fontVariant: ['tabular-nums'],
  },
  explorerBarTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.16)',
    overflow: 'hidden',
  },
  explorerBarFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: '#fbbf24',
  },
  explorerXpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  explorerXpText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#fcd34d',
    fontVariant: ['tabular-nums'],
  },
  explorerNextLvText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#a8a29e',
    fontVariant: ['tabular-nums'],
  },
  segWrap: {
    flexDirection: 'row',
    backgroundColor: '#eae6dc',
    borderRadius: 999,
    padding: 3,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    height: 34,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8,
  },
  segBtnActive: {
    backgroundColor: '#1c1917',
  },
  segText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#57534e',
  },
  segTextActive: {
    color: '#ffffff',
  },
  segBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#eab308',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  segBadgeOnActive: {
    backgroundColor: '#fbbf24',
  },
  segBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1c1917',
    fontVariant: ['tabular-nums'],
  },
  segBadgeTextOnActive: {
    color: '#1c1917',
  },
  contextBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 30,
  },
  countdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  countdownText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#78716c',
    fontVariant: ['tabular-nums'],
  },
  claimAllBtn: {
    backgroundColor: '#eab308',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  claimAllBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#1c1917',
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#eae6dc',
  },
  filterChipActive: {
    backgroundColor: '#4a6b46',
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#57534e',
  },
  filterChipTextActive: {
    color: '#ffffff',
  },
  listContent: {
    padding: 16,
    gap: 10,
    paddingBottom: 36,
  },
  questCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#eae6dc',
  },
  questCardClaimable: {
    borderWidth: 1.5,
    borderColor: '#eab308',
    backgroundColor: '#fffdf7',
  },
  questCardClaimed: {
    opacity: 0.55,
  },
  questIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  questCenter: {
    flex: 1,
    gap: 5,
  },
  questTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1c1917',
  },
  thinBarTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#eae6dc',
    overflow: 'hidden',
  },
  thinBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  questProgressText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#78716c',
    fontVariant: ['tabular-nums'],
  },
  questRight: {
    width: 88,
    alignItems: 'center',
    justifyContent: 'center',
  },
  xpPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#f5f2eb',
    borderWidth: 1,
    borderColor: '#e7e2d7',
  },
  xpPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#57534e',
    fontVariant: ['tabular-nums'],
  },
  claimBtn: {
    width: 84,
    height: 34,
    borderRadius: 999,
    backgroundColor: '#1c1917',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  claimBtnPressed: {
    opacity: 0.85,
  },
  claimBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#fbbf24',
  },
  claimedCheckWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  catStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#eae6dc',
    marginBottom: 2,
  },
  catStripItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  catStripImg: {
    width: 28,
    height: 28,
  },
  catStripName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1c1917',
  },
  catStripCount: {
    fontSize: 12,
    fontWeight: '800',
    color: '#4a6b46',
    fontVariant: ['tabular-nums'],
  },
  catStripDivider: {
    width: StyleSheet.hairlineWidth,
    height: 24,
    backgroundColor: '#e5e0d5',
    marginHorizontal: 8,
  },
  badgeRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#eae6dc',
    borderLeftWidth: 3,
  },
  badgeRowMaxed: {
    opacity: 0.72,
  },
  badgeRowPressed: {
    backgroundColor: '#faf8f3',
  },
  badgeRowIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeRowCenter: {
    flex: 1,
    gap: 5,
  },
  badgeRowTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  badgeRowTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: '#1c1917',
  },
  badgeRowTitleLocked: {
    color: '#57534e',
  },
  badgeTierPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  badgeTierPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1c1917',
    fontVariant: ['tabular-nums'],
  },
  badgeRowBottomLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  badgeRowMeta: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#78716c',
    fontVariant: ['tabular-nums'],
  },
  badgeRowPct: {
    fontSize: 12,
    fontWeight: '700',
    color: '#57534e',
    fontVariant: ['tabular-nums'],
  },
  emptyCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#eae6dc',
    paddingVertical: 28,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#78716c',
    textAlign: 'center',
  },
});
