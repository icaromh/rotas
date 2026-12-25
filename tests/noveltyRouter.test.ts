import { describe, expect, it } from 'vitest';
import { solveNoveltyNavigation } from '../src/workers/noveltyRouter';

describe('solveNoveltyNavigation', () => {
  const mockGraph = {
    elements: [
      // Direct path: 1 -> 2 -> 3 (approx 200m total, along lat 41.390)
      { type: 'node', id: 1, lat: 41.390, lon: 2.170 },
      { type: 'node', id: 2, lat: 41.390, lon: 2.1712 },
      { type: 'node', id: 3, lat: 41.390, lon: 2.1724 },
      // Unexplored northern detour: 1 -> 4 -> 5 -> 3 (~350m total)
      { type: 'node', id: 4, lat: 41.391, lon: 2.170 },
      { type: 'node', id: 5, lat: 41.391, lon: 2.1724 },
      { type: 'way', id: 10, nodes: [1, 2, 3], tags: { highway: 'residential' } },
      { type: 'way', id: 11, nodes: [1, 4, 5, 3], tags: { highway: 'residential' } },
    ],
  };

  it('takes the shortest path when no streets are completed', () => {
    const res = solveNoveltyNavigation({
      overpassData: mockGraph,
      start: { lat: 41.390, lng: 2.170 },
      end: { lat: 41.390, lng: 2.1724 },
      mode: 'walk',
      activityPaths: [],
      penaltyMultiplier: 5,
    });

    expect(res.path.length).toBe(3);
    expect(res.newDistanceKm).toBeCloseTo(res.distanceKm, 4);
    expect(res.repeatedDistanceKm).toBe(0);
  });

  it('detours onto unexplored streets when the direct route is already completed', () => {
    const completedDirect: [number, number][][] = [
      [
        [41.390, 2.170],
        [41.390, 2.1712],
        [41.390, 2.1724],
      ],
    ];

    const res = solveNoveltyNavigation({
      overpassData: mockGraph,
      start: { lat: 41.390, lng: 2.170 },
      end: { lat: 41.390, lng: 2.1724 },
      mode: 'walk',
      activityPaths: completedDirect,
      penaltyMultiplier: 5,
    });

    // Should choose 1 -> 4 -> 5 -> 3 (4 nodes, 100% new streets!)
    expect(res.path.length).toBe(4);
    expect(res.repeatedDistanceKm).toBe(0);
    expect(res.newDistanceKm).toBeGreaterThan(0.3);
  });
});
