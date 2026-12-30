import { describe, it, expect } from 'vitest';
import {
  computeProgressStats,
  diffMasteryLevelUps,
  tierForLevel,
} from '../apps/mobile/src/utils/achievements';
import type { LocalActivity } from '../packages/core/src/activityParser';

function makeTrack(id: string, km: number, importedAt = '2026-12-29T10:00:00Z'): LocalActivity {
  // ~111.32m per 0.001 deg lat; build segments <= 100m so activityDistanceKm counts every segment
  const stepDeg = 0.0008; // ~89m
  const steps = Math.max(2, Math.ceil((km * 1000) / 89));
  const coordinates: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    coordinates.push([2.17, 41.38 + i * stepDeg]);
  }
  return { id, name: id, coordinates, importedAt, sport: 'walk' };
}

describe('RPG Mastery Level System', () => {
  it('maps levels to Bronze -> Silver -> Gold -> Platinum -> Legend tiers', () => {
    expect(tierForLevel(0, 20)).toBe('locked');
    expect(tierForLevel(1, 20)).toBe('bronze');
    expect(tierForLevel(5, 20)).toBe('bronze');
    expect(tierForLevel(6, 20)).toBe('silver');
    expect(tierForLevel(11, 20)).toBe('gold');
    expect(tierForLevel(16, 20)).toBe('platinum');
    expect(tierForLevel(20, 20)).toBe('legend');
  });

  it('computes Explorer Level and detects incremental level-ups across activities', () => {
    const act1 = makeTrack('a1', 12, '2026-12-28T10:00:00Z');
    const act2 = makeTrack('a2', 16, '2026-12-29T10:00:00Z');

    const before = computeProgressStats(
      [act1],
      [
        {
          divisionId: 'bcn',
          divisionName: 'Barcelona',
          subtype: 'city',
          sport: 'walk',
          country: 'ES',
          totalMeters: 100000,
          coveredMeters: 8000,
          updatedAt: '2026-12-28T10:00:00Z',
        },
      ],
    );

    const after = computeProgressStats(
      [act1, act2],
      [
        {
          divisionId: 'bcn',
          divisionName: 'Barcelona',
          subtype: 'city',
          sport: 'walk',
          country: 'ES',
          totalMeters: 100000,
          coveredMeters: 12000,
          updatedAt: '2026-12-29T10:00:00Z',
        },
      ],
    );

    const beforeDist = before.badges.find((b) => b.id === 'distance')!;
    const afterDist = after.badges.find((b) => b.id === 'distance')!;
    expect(beforeDist.level).toBe(1); // >= 10 km
    expect(afterDist.level).toBe(2); // >= 25 km
    expect(after.explorerLevel).toBeGreaterThan(before.explorerLevel);

    const ups = diffMasteryLevelUps(before, after, '29 Dec');
    expect(ups.some((u) => u.id === 'distance' && u.level === 2)).toBe(true);
    expect(ups.some((u) => u.id === 'city_mastery' && u.level === 4)).toBe(true); // 8% (Lv.3) -> 12% (Lv.4, crosses 10%)
  });
});
