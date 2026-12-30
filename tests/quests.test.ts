import { describe, it, expect } from 'vitest';
import {
  computeQuests,
  formatQuestProgress,
  formatResetCountdown,
  getQuestPeriodKey,
  sortAndFilterBadges,
  sortQuests,
  type QuestItem,
} from '../apps/mobile/src/utils/quests';
import type { MasteryBadge } from '../apps/mobile/src/utils/achievements';
import type { LocalActivity } from '../packages/core/src/activityParser';

function makeTrack(id: string, km: number, importedAt: string): LocalActivity {
  const stepDeg = 0.0008; // ~89 m
  const steps = Math.max(2, Math.ceil((km * 1000) / 89));
  const coordinates: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    coordinates.push([2.17, 41.38 + i * stepDeg]);
  }
  return { id, name: id, coordinates, importedAt, sport: 'walk' };
}

describe('Quests & Badges list engine', () => {
  it('computes daily and weekly quest states and sorts claimable -> in_progress (%) -> claimed', () => {
    const now = new Date(2026, 11, 30, 16, 11, 0); // Wed Dec 30 2026, 16:11 local
    const todayIso = new Date(2026, 11, 30, 10, 0, 0).toISOString();
    const monIso = new Date(2026, 11, 28, 9, 0, 0).toISOString();
    const dailyKey = getQuestPeriodKey('daily', now);

    const { daily, weekly } = computeQuests({
      activities: [makeTrack('a1', 1.5, todayIso), makeTrack('a2', 12.0, monIso)],
      recentImpacts: [
        {
          id: 'imp1',
          title: 'Morning walk',
          dateIso: todayIso,
          distanceKm: 1.5,
          newKm: 0.35, // 350 / 500 m = 70%
        },
      ],
      catEncounters: [
        {
          id: 'enc1',
          catId: 'cappuccino',
          dateKey: '2026-12-30',
          lat: 41.38,
          lng: 2.17,
          discoveredAt: todayIso,
        },
      ],
      currentStreakDays: 3,
      claimedQuests: {
        [dailyKey]: ['daily_streak'],
      },
      now,
    });

    // daily_session is claimable (1/1) -> must be first
    expect(daily[0].id).toBe('daily_session');
    expect(daily[0].status).toBe('claimable');

    // in_progress quests sorted by % descending: daily_new_streets (70%) before daily_distance (50%)
    expect(daily[1].id).toBe('daily_new_streets');
    expect(daily[1].status).toBe('in_progress');
    expect(daily[2].id).toBe('daily_distance');
    expect(daily[2].status).toBe('in_progress');

    // claimed quest always last
    expect(daily[daily.length - 1].id).toBe('daily_streak');
    expect(daily[daily.length - 1].status).toBe('claimed');

    // weekly_cat is claimable (1/1) -> first in weekly
    expect(weekly[0].id).toBe('weekly_cat');
    expect(weekly[0].status).toBe('claimable');
    expect(formatQuestProgress(daily[1])).toBe('350 / 500 m');
  });

  it('sorts arbitrary quests strictly by status rank then completion ratio', () => {
    const sample: QuestItem[] = [
      {
        id: 'q1',
        scope: 'daily',
        titleKey: 'a',
        descKey: 'a_desc',
        current: 1,
        target: 1,
        rewardXp: 25,
        status: 'claimed',
        icon: 'flame',
        tintBg: '#fff',
        tintColor: '#000',
      },
      {
        id: 'q2',
        scope: 'daily',
        titleKey: 'b',
        descKey: 'b_desc',
        current: 2,
        target: 10,
        rewardXp: 50,
        status: 'in_progress',
        icon: 'flame',
        tintBg: '#fff',
        tintColor: '#000',
      },
      {
        id: 'q3',
        scope: 'daily',
        titleKey: 'c',
        descKey: 'c_desc',
        current: 8,
        target: 10,
        rewardXp: 30,
        status: 'in_progress',
        icon: 'flame',
        tintBg: '#fff',
        tintColor: '#000',
      },
      {
        id: 'q4',
        scope: 'daily',
        titleKey: 'd',
        descKey: 'd_desc',
        current: 5,
        target: 5,
        rewardXp: 40,
        status: 'claimable',
        icon: 'flame',
        tintBg: '#fff',
        tintColor: '#000',
      },
    ];
    expect(sortQuests(sample).map((q) => q.id)).toEqual(['q4', 'q3', 'q2', 'q1']);
  });

  it('filters and sorts badges for All, Near unlock, and Maxed', () => {
    const makeBadge = (id: MasteryBadge['id'], progress: number, maxed: boolean): MasteryBadge => ({
      id,
      icon: 'footsteps-outline',
      level: maxed ? 20 : 5,
      maxLevel: 20,
      tier: maxed ? 'legend' : 'bronze',
      color: '#f59e0b',
      unlocked: true,
      progress,
      currentValue: 100,
      currentThreshold: 50,
      nextThreshold: maxed ? null : 200,
      currentText: '100',
      targetText: '200',
      milestoneText: '50',
      nextLevelXpBonus: maxed ? 0 : 150,
      tierMilestones: [],
    });

    const badges: MasteryBadge[] = [
      makeBadge('distance', 0.2, false),
      makeBadge('streak', 1, true),
      makeBadge('cities', 0.85, false),
      makeBadge('countries', 0.55, false),
    ];

    expect(sortAndFilterBadges(badges, 'all').map((b) => b.id)).toEqual([
      'cities',
      'countries',
      'distance',
      'streak',
    ]);
    expect(sortAndFilterBadges(badges, 'near_unlock').map((b) => b.id)).toEqual([
      'cities',
      'countries',
    ]);
    expect(sortAndFilterBadges(badges, 'maxed').map((b) => b.id)).toEqual(['streak']);
  });

  it('formats daily and weekly reset countdowns cleanly', () => {
    const now = new Date(2026, 11, 30, 16, 11, 0); // Wed 16:11 -> 07h 49m until midnight
    expect(formatResetCountdown('daily', now)).toBe('07h 49m');
    expect(formatResetCountdown('weekly', now)).toBe('4d 07h');
  });
});
