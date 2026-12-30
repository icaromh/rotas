import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EXPLORER_RANKS,
  cumulativeXpForLevel,
  formatQuestProgress,
  formatResetCountdown,
  getQuestPeriodKey,
  getTierVisuals,
  type ExplorerLevelState,
  type MasteryBadge,
  type ProgressStats,
  type QuestItem,
  type XpBreakdown,
} from '@rotas/core';
import { MasteryMedalSvg } from './MasteryMedalSvg';

interface Props {
  onClose: () => void;
  stats: ProgressStats;
  levelState: ExplorerLevelState;
  xpBreakdown: XpBreakdown;
  dailyQuests: QuestItem[];
  weeklyQuests: QuestItem[];
  streakFreezes: number;
  onClaimQuest: (quest: QuestItem, periodKey: string) => Promise<void> | void;
  onClaimAll: (quests: QuestItem[], periodKey: string) => Promise<void> | void;
  initialTab?: 'daily' | 'weekly' | 'badges';
}

type ModalTab = 'daily' | 'weekly' | 'badges';

export const QuestsAndBadgesModal: React.FC<Props> = ({
  onClose,
  stats,
  levelState,
  xpBreakdown,
  dailyQuests,
  weeklyQuests,
  streakFreezes,
  onClaimQuest,
  onClaimAll,
  initialTab = 'daily',
}) => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<ModalTab>(initialTab);
  const [showXpGuide, setShowXpGuide] = useState(false);
  const [inspectedBadge, setInspectedBadge] = useState<MasteryBadge | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (inspectedBadge) setInspectedBadge(null);
        else if (showXpGuide) setShowXpGuide(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedBadge, showXpGuide, onClose]);

  const dailyClaimable = useMemo(
    () => dailyQuests.filter((q) => q.status === 'claimable'),
    [dailyQuests],
  );
  const weeklyClaimable = useMemo(
    () => weeklyQuests.filter((q) => q.status === 'claimable'),
    [weeklyQuests],
  );

  const inProgressBadges = useMemo(
    () => stats.badges.filter((b) => b.level < b.maxLevel),
    [stats.badges],
  );
  const maxedBadges = useMemo(
    () => stats.badges.filter((b) => b.level >= b.maxLevel),
    [stats.badges],
  );

  const activeQuests = activeTab === 'daily' ? dailyQuests : weeklyQuests;
  const activeClaimable = activeTab === 'daily' ? dailyClaimable : weeklyClaimable;
  const activePeriodKey =
    activeTab === 'daily' ? getQuestPeriodKey('daily') : getQuestPeriodKey('weekly');
  const resetCountdown =
    activeTab === 'daily' ? formatResetCountdown('daily') : formatResetCountdown('weekly');

  const handleClaimSingle = async (quest: QuestItem) => {
    setClaimingId(quest.id);
    try {
      await onClaimQuest(quest, activePeriodKey);
    } finally {
      setClaimingId(null);
    }
  };

  const handleClaimBatch = async () => {
    if (activeClaimable.length === 0) return;
    setClaimingId('__all__');
    try {
      await onClaimAll(activeClaimable, activePeriodKey);
    } finally {
      setClaimingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-end md:items-center justify-center bg-ink/55 backdrop-blur-xs p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('quests.title')}
      onClick={onClose}
    >
      <div
        className="w-full md:max-w-xl max-h-[90vh] bg-canvas text-ink rounded-t-3xl md:rounded-3xl border border-border-subtle shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-border-subtle shrink-0">
          <div className="flex items-center gap-2">
            {(showXpGuide || inspectedBadge) && (
              <button
                type="button"
                onClick={() => {
                  setShowXpGuide(false);
                  setInspectedBadge(null);
                }}
                className="px-2.5 py-1 rounded-full text-xs font-bold bg-surface-muted text-ink hover:bg-border-subtle transition-colors cursor-pointer"
              >
                ← {t('common.back')}
              </button>
            )}
            <h2 className="text-lg font-extrabold tracking-tight text-ink">
              {inspectedBadge
                ? t(`progress.mastery.${inspectedBadge.id}`)
                : showXpGuide
                  ? t('progression.xpGuideTitle')
                  : t('quests.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-full bg-surface-muted hover:bg-border-subtle text-ink flex items-center justify-center font-bold cursor-pointer transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Subview: Badge Inspection Sheet */}
        {inspectedBadge ? (
          <div className="overflow-y-auto p-5 space-y-5">
            <div className="bg-surface rounded-2xl border border-border-subtle p-5 flex flex-col items-center text-center gap-3">
              <MasteryMedalSvg tier={inspectedBadge.tier} icon={inspectedBadge.icon} size={96} />
              <div>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-surface-muted text-ink mb-2">
                  <span>{t(`progress.tiers.${inspectedBadge.tier}`)}</span>
                  <span>·</span>
                  <span>
                    Lv. {inspectedBadge.level} / {inspectedBadge.maxLevel}
                  </span>
                </div>
                <h3 className="text-xl font-extrabold text-ink">
                  {t(`progress.mastery.${inspectedBadge.id}`)}
                </h3>
                <p className="text-sm text-ink-secondary mt-1">
                  {t(`progress.masteryDetail.${inspectedBadge.id}`)}
                </p>
                <p className="text-xs italic text-ink-tertiary mt-2">
                  “{t(`progress.masteryLore.${inspectedBadge.id}`)}”
                </p>
              </div>

              <div className="w-full pt-2 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-ink">{inspectedBadge.currentText}</span>
                  <span className="text-ink-secondary">
                    {inspectedBadge.nextThreshold !== null
                      ? `${t('quests.nextLevel')}: ${inspectedBadge.targetText}`
                      : t('progress.maxLevel')}
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-surface-muted overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.round(inspectedBadge.progress * 100)}%`,
                      backgroundColor: getTierVisuals(inspectedBadge.tier).accent,
                    }}
                  />
                </div>
                {inspectedBadge.nextLevelXpBonus > 0 && (
                  <p className="text-xs font-semibold text-gold-text">
                    +{inspectedBadge.nextLevelXpBonus.toLocaleString()} XP
                  </p>
                )}
              </div>
            </div>

            {/* 5-Tier Medallion Roadmap */}
            <div className="bg-surface rounded-2xl border border-border-subtle p-4 space-y-3">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-ink-secondary">
                {t('progress.tierRoadmapTitle')}
              </h4>
              <div className="space-y-2">
                {inspectedBadge.tierMilestones.map((m) => (
                  <div
                    key={m.tier}
                    className={`flex items-center justify-between p-2.5 rounded-xl border ${
                      m.reached
                        ? 'bg-brand-soft/60 border-brand/25'
                        : 'bg-canvas border-border-subtle'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <MasteryMedalSvg
                        tier={m.reached ? m.tier : 'locked'}
                        icon={inspectedBadge.icon}
                        size={36}
                      />
                      <div>
                        <div className="text-sm font-bold text-ink flex items-center gap-1.5">
                          <span>{t(`progress.tiers.${m.tier}`)}</span>
                          {m.reached && <span className="text-brand text-xs">✓</span>}
                        </div>
                        <div className="text-xs text-ink-secondary">
                          Lv. {m.minLevel}
                          {m.maxLevel > m.minLevel ? `–${m.maxLevel}` : ''} · {m.thresholdText}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-bold text-gold-text bg-gold-soft px-2.5 py-1 rounded-full">
                      +{m.xpBonus.toLocaleString()} XP
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : showXpGuide ? (
          /* Subview: Explorer Ranks & XP Guide */
          <div className="overflow-y-auto p-5 space-y-4">
            {/* Total XP & Weekly Streak Card */}
            <div className="bg-ink text-white rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs uppercase tracking-wider text-white/60 font-bold">
                    {t('progression.totalXpLabel')}
                  </div>
                  <div className="text-2xl font-extrabold tabular-nums">
                    {levelState.totalXp.toLocaleString()} XP
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-bold text-gold">
                    {t(`progression.ranks.${levelState.rank.id}`)}
                  </div>
                  <div className="text-sm font-extrabold">Lv. {levelState.level}</div>
                </div>
              </div>
              <div className="h-2 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gold transition-all"
                  style={{ width: `${Math.round(levelState.progress * 100)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-xs text-white/75">
                <span>
                  {levelState.xpInCurrentLevel.toLocaleString()} /{' '}
                  {levelState.xpForNextLevel.toLocaleString()} XP
                </span>
                <span>
                  {levelState.nextRank
                    ? t('progression.nextRankAt', {
                        rank: t(`progression.ranks.${levelState.nextRank.id}`),
                        level: levelState.nextRank.minLevel,
                      })
                    : t('progression.maxRankReached')}
                </span>
              </div>
            </div>

            {/* Weekly Streak & Freezes */}
            <div className="bg-surface rounded-2xl border border-border-subtle p-4 space-y-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-ink-secondary">
                {t('progression.weeklyStreakTitle')}
              </h3>
              <div className="grid grid-cols-3 gap-2">
                <div className="bg-canvas rounded-xl p-2.5 text-center border border-border-subtle">
                  <div className="text-lg font-extrabold text-ink tabular-nums">
                    {stats.weeklyStreak.currentWeeks}
                  </div>
                  <div className="text-[11px] font-semibold text-ink-secondary">
                    {t('progression.currentWeeks')}
                  </div>
                </div>
                <div className="bg-canvas rounded-xl p-2.5 text-center border border-border-subtle">
                  <div className="text-lg font-extrabold text-ink tabular-nums">
                    {stats.weeklyStreak.longestWeeks}
                  </div>
                  <div className="text-[11px] font-semibold text-ink-secondary">
                    {t('progression.bestWeeks')}
                  </div>
                </div>
                <div className="bg-canvas rounded-xl p-2.5 text-center border border-border-subtle">
                  <div className="text-lg font-extrabold text-brand tabular-nums">
                    {streakFreezes} / 2
                  </div>
                  <div className="text-[11px] font-semibold text-ink-secondary">
                    {t('progression.streakFreezes')}
                  </div>
                </div>
              </div>
              <p className="text-xs text-ink-secondary">{t('progression.weeklyStreakExplain')}</p>
            </div>

            {/* XP Breakdown */}
            <div className="bg-surface rounded-2xl border border-border-subtle p-4 space-y-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-ink-secondary">
                {t('progression.yourBreakdown')}
              </h3>
              {(
                [
                  ['newStreets', xpBreakdown.newStreetsXp],
                  ['distance', xpBreakdown.distanceXp],
                  ['mastery', xpBreakdown.masteryXp],
                  ['quests', xpBreakdown.questsXp],
                  ['encounters', xpBreakdown.encountersXp],
                ] as const
              ).map(([key, val]) => (
                <div key={key} className="flex items-center justify-between text-sm py-1">
                  <span className="text-ink-secondary font-medium">
                    {t(`progression.sources.${key}`)}
                  </span>
                  <span className="font-bold text-ink tabular-nums">
                    +{val.toLocaleString()} XP
                  </span>
                </div>
              ))}
            </div>

            {/* All 8 Cartographer Guild Explorer Ranks */}
            <div className="bg-surface rounded-2xl border border-border-subtle p-4 space-y-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-ink-secondary">
                {t('progression.allRanksTitle')}
              </h3>
              <div className="space-y-1.5">
                {EXPLORER_RANKS.map((rank) => {
                  const isCurrent = rank.id === levelState.rank.id;
                  const isUnlocked = levelState.level >= rank.minLevel;
                  const minXp = cumulativeXpForLevel(rank.minLevel);
                  const levelRange = rank.maxLevel
                    ? t('progression.rankLevelRange', {
                        min: rank.minLevel,
                        max: rank.maxLevel,
                      })
                    : t('progression.rankLevelPlus', { min: rank.minLevel });

                  return (
                    <div
                      key={rank.id}
                      className={`flex items-center justify-between px-3 py-2.5 rounded-xl border ${
                        isCurrent
                          ? 'bg-gold-soft/75 border-gold'
                          : isUnlocked
                            ? 'bg-brand-soft/50 border-brand/20'
                            : 'bg-canvas border-border-subtle opacity-75'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: rank.accentColor }}
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-ink flex items-center gap-2">
                            <span className="truncate">{t(`progression.ranks.${rank.id}`)}</span>
                            {isCurrent && (
                              <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-gold text-ink">
                                {t('progression.currentRankTag')}
                              </span>
                            )}
                            {!isCurrent && isUnlocked && (
                              <span className="text-xs text-brand font-bold">✓</span>
                            )}
                          </div>
                          <div className="text-xs text-ink-secondary">{levelRange}</div>
                        </div>
                      </div>
                      <span className="text-xs font-bold text-ink-secondary tabular-nums shrink-0">
                        {minXp.toLocaleString()} XP
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          /* Main View: Fixed Dark XP Card + Tabs + Scrollable Body */
          <>
            <div className="px-5 pt-4 pb-3 space-y-3 shrink-0">
              {/* Dark Ink Explorer Level Banner */}
              <button
                type="button"
                onClick={() => setShowXpGuide(true)}
                className="w-full text-left bg-ink text-white rounded-2xl p-4 shadow-md hover:bg-[#262520] transition-colors cursor-pointer space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-2.5 py-0.5 rounded-full bg-gold text-ink text-xs font-extrabold shrink-0">
                      {t('progress.explorerLevel', { level: levelState.level })}
                    </span>
                    <span className="text-sm font-bold truncate">
                      {t(`progression.ranks.${levelState.rank.id}`)}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-gold shrink-0">
                    {t('progression.howXpWorksShort')} →
                  </span>
                </div>
                <div className="h-2 rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gold transition-all"
                    style={{ width: `${Math.round(levelState.progress * 100)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-white/75 tabular-nums">
                  <span>
                    {levelState.xpInCurrentLevel.toLocaleString()} /{' '}
                    {levelState.xpForNextLevel.toLocaleString()} XP
                  </span>
                  <span>
                    🔥{' '}
                    {t('progression.weeklyStreakPill', { weeks: stats.weeklyStreak.currentWeeks })}
                  </span>
                </div>
              </button>

              {/* Segmented Tabs: Daily | Weekly | Badges */}
              <div className="grid grid-cols-3 gap-1.5 bg-surface-muted p-1 rounded-2xl border border-border-subtle">
                {(
                  [
                    ['daily', t('quests.tabs.daily'), dailyClaimable.length],
                    ['weekly', t('quests.tabs.weekly'), weeklyClaimable.length],
                    ['badges', t('quests.tabs.badges'), 0],
                  ] as const
                ).map(([id, label, count]) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setActiveTab(id)}
                      className={`py-2 px-3 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        active
                          ? 'bg-surface text-ink shadow-xs'
                          : 'text-ink-secondary hover:text-ink'
                      }`}
                    >
                      <span>{label}</span>
                      {count > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-gold text-ink text-[10px] font-extrabold leading-none">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tab Content */}
            <div className="overflow-y-auto px-5 pb-5 space-y-3 flex-1">
              {activeTab === 'badges' ? (
                <>
                  {inProgressBadges.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-ink-secondary">
                        {t('quests.inProgressSection')}
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        {inProgressBadges.map((badge) => (
                          <button
                            key={badge.id}
                            type="button"
                            onClick={() => setInspectedBadge(badge)}
                            className="bg-surface rounded-2xl border border-border-subtle p-3.5 text-left hover:border-brand/50 transition-all flex flex-col items-center text-center gap-2 cursor-pointer"
                          >
                            <MasteryMedalSvg tier={badge.tier} icon={badge.icon} size={62} />
                            <div className="w-full">
                              <div className="text-xs font-extrabold text-ink truncate">
                                {t(`progress.mastery.${badge.id}`)}
                              </div>
                              <div className="text-[11px] text-ink-secondary truncate mt-0.5">
                                {badge.currentText} / {badge.targetText}
                              </div>
                              <div className="h-1.5 rounded-full bg-surface-muted overflow-hidden mt-2">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${Math.round(badge.progress * 100)}%`,
                                    backgroundColor: getTierVisuals(badge.tier).accent,
                                  }}
                                />
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {maxedBadges.length > 0 && (
                    <div className="space-y-2.5 pt-2">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-ink-secondary">
                        {t('quests.maxedSection')}
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        {maxedBadges.map((badge) => (
                          <button
                            key={badge.id}
                            type="button"
                            onClick={() => setInspectedBadge(badge)}
                            className="bg-surface rounded-2xl border border-gold/50 p-3.5 text-left hover:border-gold transition-all flex flex-col items-center text-center gap-2 cursor-pointer"
                          >
                            <MasteryMedalSvg tier={badge.tier} icon={badge.icon} size={62} />
                            <div className="w-full">
                              <div className="text-xs font-extrabold text-ink truncate">
                                {t(`progress.mastery.${badge.id}`)}
                              </div>
                              <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-gold-soft text-gold-text text-[10px] font-extrabold uppercase">
                                {t('quests.maxTag')}
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs text-ink-secondary">
                    <span>{t('quests.resetsIn', { time: resetCountdown })}</span>
                    {activeClaimable.length >= 2 && (
                      <button
                        type="button"
                        disabled={claimingId !== null}
                        onClick={handleClaimBatch}
                        className="px-3 py-1 rounded-full bg-gold text-ink font-extrabold text-xs hover:brightness-95 disabled:opacity-50 cursor-pointer"
                      >
                        {t('quests.claimAll', { count: activeClaimable.length })}
                      </button>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {activeQuests.map((quest) => {
                      const pct = Math.min(
                        100,
                        Math.round((quest.current / Math.max(1, quest.target)) * 100),
                      );
                      const isClaimable = quest.status === 'claimable';
                      const isClaimed = quest.status === 'claimed';

                      return (
                        <div
                          key={quest.id}
                          className={`bg-surface rounded-2xl border p-3.5 space-y-2.5 ${
                            isClaimable ? 'border-gold shadow-xs' : 'border-border-subtle'
                          } ${isClaimed ? 'opacity-65' : ''}`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-sm font-extrabold text-ink">
                                {t(quest.titleKey)}
                              </div>
                              <div className="text-xs text-ink-secondary mt-0.5">
                                {t(quest.descKey)}
                              </div>
                            </div>

                            {isClaimable ? (
                              <button
                                type="button"
                                disabled={claimingId !== null}
                                onClick={() => handleClaimSingle(quest)}
                                className="px-3.5 py-1.5 rounded-full bg-gold text-ink text-xs font-extrabold shrink-0 hover:brightness-95 disabled:opacity-50 cursor-pointer"
                              >
                                {t('quests.claim')} +{quest.rewardXp} XP
                              </button>
                            ) : isClaimed ? (
                              <span className="px-2.5 py-1 rounded-full bg-brand-soft text-brand text-xs font-extrabold shrink-0">
                                ✓ +{quest.rewardXp} XP
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 rounded-full bg-surface-muted text-ink-secondary text-xs font-bold shrink-0">
                                +{quest.rewardXp} XP
                              </span>
                            )}
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-bold text-ink-secondary tabular-nums">
                              <span>{formatQuestProgress(quest)}</span>
                              <span>{pct}%</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-surface-muted overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  isClaimable || isClaimed ? 'bg-gold' : 'bg-brand'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
