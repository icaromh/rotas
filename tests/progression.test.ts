import { describe, it, expect } from 'vitest';
import {
  computeMasteryBonusXp,
  computeUnifiedXp,
  computeWeeklyStreak,
  cumulativeXpForLevel,
  getExplorerRank,
  resolveLevelFromXp,
  xpRequiredForNextLevel,
} from '../packages/core/src/progression';
import type { LocalActivity } from '../packages/core/src/activityParser';

function makeTrack(
  id: string,
  km: number,
  sport: string = 'walk',
  importedAt = '2026-12-29T10:00:00Z',
): LocalActivity {
  const stepDeg = 0.0008; // ~89m
  const steps = Math.max(2, Math.ceil((km * 1000) / 89));
  const coordinates: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    coordinates.push([2.17, 41.38 + i * stepDeg]);
  }
  return { id, name: id, coordinates, importedAt, sport };
}

describe('Unified RPG Progression Engine', () => {
  it('follows the polynomial XP curve with rounded-50 milestones', () => {
    expect(xpRequiredForNextLevel(1)).toBe(150);
    expect(xpRequiredForNextLevel(2)).toBe(400);
    expect(xpRequiredForNextLevel(3)).toBe(650);
    expect(xpRequiredForNextLevel(5)).toBe(1300);
    expect(xpRequiredForNextLevel(10)).toBe(3350);
    expect(xpRequiredForNextLevel(20)).toBe(8550);
    expect(cumulativeXpForLevel(1)).toBe(0);
    expect(cumulativeXpForLevel(2)).toBe(150);
    expect(cumulativeXpForLevel(3)).toBe(550);
    expect(cumulativeXpForLevel(5)).toBe(2150);
  });

  it('resolves Explorer Level, progress, and Guild Rank cleanly from total XP', () => {
    const fresh = resolveLevelFromXp(0);
    expect(fresh.level).toBe(1);
    expect(fresh.xpInCurrentLevel).toBe(0);
    expect(fresh.xpForNextLevel).toBe(150);
    expect(fresh.rank.id).toBe('street_wanderer');
    expect(fresh.nextRank?.id).toBe('fog_seeker');

    const day1 = resolveLevelFromXp(200);
    expect(day1.level).toBe(2);
    expect(day1.xpInCurrentLevel).toBe(50);
    expect(day1.xpForNextLevel).toBe(400);

    const lv10 = resolveLevelFromXp(cumulativeXpForLevel(10));
    expect(lv10.level).toBe(10);
    expect(lv10.rank.id).toBe('trail_scout');

    const legend = resolveLevelFromXp(cumulativeXpForLevel(50));
    expect(legend.level).toBe(50);
    expect(legend.rank.id).toBe('world_chronicler');
    expect(legend.nextRank).toBeNull();
    expect(getExplorerRank(55).id).toBe('world_chronicler');
  });

  it('computes unified XP with novelty priority, sport effort scaling, and mastery bonuses', () => {
    const walk = makeTrack('w1', 4, 'walk');
    const bike = makeTrack('b1', 10, 'bike');

    const walkOnly = computeUnifiedXp({
      activities: [walk],
      coveredCityMeters: 2000, // 2 new km -> 240 XP
      badges: [{ level: 2, maxLevel: 12 }], // 2 bronze levels -> 300 XP
      catCounts: { cappuccino: 1, limoncello: 1 }, // 75 + 150 = 225 XP
      questXp: 145,
    });

    expect(walkOnly.newStreetsXp).toBe(240);
    expect(walkOnly.masteryXp).toBe(300);
    expect(walkOnly.encountersXp).toBe(225);
    expect(walkOnly.questsXp).toBe(145);
    expect(walkOnly.distanceXp).toBeGreaterThanOrEqual(55);
    expect(walkOnly.totalXp).toBe(
      walkOnly.newStreetsXp +
        walkOnly.distanceXp +
        walkOnly.masteryXp +
        walkOnly.encountersXp +
        walkOnly.questsXp,
    );

    // Bike distance is scaled at 0.4x so cyclists do not trivially out-level walkers
    const bikeOnly = computeUnifiedXp({
      activities: [bike],
      coveredCityMeters: 2000,
      badges: [],
      catCounts: { cappuccino: 0, limoncello: 0 },
      questXp: 0,
    });
    expect(bikeOnly.newStreetsXp).toBe(120); // 2 km * 120 * 0.5
    expect(bikeOnly.distanceXp).toBeLessThan(80); // ~10 km * 15 * 0.4 = 60

    // Mastery bonus grows across tiers
    expect(computeMasteryBonusXp([{ level: 1, maxLevel: 12 }])).toBe(150);
    expect(computeMasteryBonusXp([{ level: 12, maxLevel: 12 }])).toBeGreaterThan(7000);
  });

  it('tracks Weekly Streaks and bridges missed weeks with earned Streak Freezes', () => {
    const now = new Date(2026, 11, 30, 12, 0, 0); // Wed Dec 30, 2026
    // 4 consecutive active weeks (Nov 16, Nov 23, Nov 30, Dec 7) -> earns 1 freeze,
    // skips Dec 14 week (bridged by freeze!), active Dec 21 & Dec 28 -> 6-week streak!
    const dates = [
      new Date(2026, 10, 18, 10, 0, 0).toISOString(),
      new Date(2026, 10, 25, 10, 0, 0).toISOString(),
      new Date(2026, 11, 2, 10, 0, 0).toISOString(),
      new Date(2026, 11, 9, 10, 0, 0).toISOString(),
      // Dec 16 skipped -> covered by earned freeze
      new Date(2026, 11, 23, 10, 0, 0).toISOString(),
      new Date(2026, 11, 30, 10, 0, 0).toISOString(),
    ];

    const stats = computeWeeklyStreak(dates, now);
    expect(stats.activeThisWeek).toBe(true);
    expect(stats.freezesUsed).toBe(1);
    expect(stats.currentWeeks).toBe(6);
    expect(stats.longestWeeks).toBe(6);
    expect(stats.freezesAvailable).toBe(0);
  });
});
