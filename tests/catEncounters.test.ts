import { describe, expect, it } from 'vitest';
import {
  findDiscoveredCatSpawns,
  generateDailyCatSpawns,
} from '../apps/mobile/src/utils/catEncounters';

describe('Cappuccino & Limoncello daily encounters', () => {
  it('generates deterministic daily spawns for the same date and cell', () => {
    const anchor = { lat: 41.395, lng: 2.175 };
    const first = generateDailyCatSpawns(anchor, [], new Set(), '2026-12-29');
    const second = generateDailyCatSpawns({ lat: 41.396, lng: 2.174 }, [], new Set(), '2026-12-29');

    expect(first.length).toBeGreaterThanOrEqual(1);
    expect(first[0].catId).toBe('cappuccino');
    expect(first).toEqual(second);
  });

  it('spawns rare Limoncello on roughly 30-50% of days deterministically', () => {
    const anchor = { lat: 41.395, lng: 2.175 };
    let rareCount = 0;
    for (let day = 1; day <= 30; day++) {
      const dateKey = `2026-11-${String(day).padStart(2, '0')}`;
      const spawns = generateDailyCatSpawns(anchor, [], new Set(), dateKey);
      if (spawns.some((s) => s.catId === 'limoncello')) rareCount++;
    }
    expect(rareCount).toBeGreaterThan(3);
    expect(rareCount).toBeLessThan(22);
  });

  it('discovers spawns within 45m and ignores already-discovered ones', () => {
    const spawns = generateDailyCatSpawns({ lat: 41.395, lng: 2.175 }, [], new Set(), '2026-12-29');
    const target = spawns[0];

    const farMiss = findDiscoveredCatSpawns([{ lat: 41.5, lng: 2.3 }], spawns);
    expect(farMiss).toHaveLength(0);

    const hit = findDiscoveredCatSpawns([{ lat: target.lat, lng: target.lng }], spawns);
    expect(hit).toHaveLength(1);
    expect(hit[0].id).toBe(target.id);

    const alreadyFound = generateDailyCatSpawns(
      { lat: 41.395, lng: 2.175 },
      [],
      new Set([target.id]),
      '2026-12-29',
    );
    expect(
      findDiscoveredCatSpawns([{ lat: target.lat, lng: target.lng }], alreadyFound),
    ).toHaveLength(0);
  });
});
