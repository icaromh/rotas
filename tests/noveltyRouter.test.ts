import { describe, expect, it } from 'vitest';
import {
  buildNoveltyRoadGraph,
  clipAndDedupeActivitiesForBbox,
  solveNoveltyNavigation,
  solveOnNoveltyRoadGraph,
} from '../packages/core/src/noveltyRouter';

describe('solveNoveltyNavigation', () => {
  const mockGraph = {
    elements: [
      // Direct path: 1 -> 2 -> 3 (approx 200m total, along lat 41.390)
      { type: 'node', id: 1, lat: 41.39, lon: 2.17 },
      { type: 'node', id: 2, lat: 41.39, lon: 2.1712 },
      { type: 'node', id: 3, lat: 41.39, lon: 2.1724 },
      // Unexplored northern detour: 1 -> 4 -> 5 -> 3 (~350m total)
      { type: 'node', id: 4, lat: 41.391, lon: 2.17 },
      { type: 'node', id: 5, lat: 41.391, lon: 2.1724 },
      { type: 'way', id: 10, nodes: [1, 2, 3], tags: { highway: 'residential' } },
      { type: 'way', id: 11, nodes: [1, 4, 5, 3], tags: { highway: 'residential' } },
    ],
  };

  it('takes the shortest path when no streets are completed', () => {
    const res = solveNoveltyNavigation({
      overpassData: mockGraph,
      start: { lat: 41.39, lng: 2.17 },
      end: { lat: 41.39, lng: 2.1724 },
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
        [41.39, 2.17],
        [41.39, 2.1712],
        [41.39, 2.1724],
      ],
    ];

    const res = solveNoveltyNavigation({
      overpassData: mockGraph,
      start: { lat: 41.39, lng: 2.17 },
      end: { lat: 41.39, lng: 2.1724 },
      mode: 'walk',
      activityPaths: completedDirect,
      penaltyMultiplier: 5,
    });

    // Should choose 1 -> 4 -> 5 -> 3 (4 nodes, 100% new streets!)
    expect(res.path.length).toBe(4);
    expect(res.repeatedDistanceKm).toBe(0);
    expect(res.newDistanceKm).toBeGreaterThan(0.3);
  });

  it('reuses a pre-built NoveltyRoadGraph across multiple sequential legs (A -> B -> C)', () => {
    const graph = buildNoveltyRoadGraph(mockGraph, 'walk', []);
    expect(graph.edgeCount).toBeGreaterThan(0);

    const leg1 = solveOnNoveltyRoadGraph(
      graph,
      { lat: 41.39, lng: 2.17 },
      { lat: 41.391, lng: 2.1724 },
      5,
    );
    const leg2 = solveOnNoveltyRoadGraph(
      graph,
      { lat: 41.391, lng: 2.1724 },
      { lat: 41.39, lng: 2.1724 },
      5,
    );

    expect(leg1.path.length).toBeGreaterThanOrEqual(2);
    expect(leg2.path.length).toBeGreaterThanOrEqual(2);
    expect(leg1.distanceKm + leg2.distanceKm).toBeGreaterThan(0.25);
  });

  it('deduplicates repeated commute tracks so older visited streets are never evicted by point cap', () => {
    // 250 identical commutes along Street A (would burn 10,000+ raw points without deduping)
    const commuteCoords: [number, number][] = Array.from({ length: 40 }, (_, i) => [
      2.17 + i * 0.0002,
      41.39,
    ]);
    const olderStreetB: [number, number][] = [
      [2.17, 41.391],
      [2.1712, 41.391],
      [2.1724, 41.391],
    ];
    const activities = [
      ...Array.from({ length: 250 }, () => ({ coordinates: commuteCoords })),
      { coordinates: olderStreetB },
    ];

    const clipped = clipAndDedupeActivitiesForBbox(activities, [41.385, 2.165, 41.395, 2.185], 500);
    expect(clipped.hitCap).toBe(false);
    expect(clipped.pointCount).toBeLessThan(120);
    // Verify the older Street B track survived and was NOT truncated
    const hasStreetB = clipped.segments.some((seg) =>
      seg.some(([, lat]) => Math.abs(lat - 41.391) < 0.0002),
    );
    expect(hasStreetB).toBe(true);
  });

  it('routes around disconnected courtyard stubs or one-way traps in bike mode instead of throwing', () => {
    // Simulates an address next to a disconnected 2-node courtyard/bike-stub (100 <-> 101)
    // and a destination next to a one-way source stub (200 -> 201, 0 incoming edges on 200),
    // while the real connected bike street (1 -> 2 -> 3) is ~25 m away.
    const trappedBikeGraph = {
      elements: [
        // Disconnected courtyard right at start (0 m away)
        { type: 'node', id: 100, lat: 41.3991, lon: 2.1815 },
        { type: 'node', id: 101, lat: 41.39915, lon: 2.18155 },
        { type: 'way', id: 901, nodes: [100, 101], tags: { highway: 'residential' } },

        // One-way source node right at destination (0 m away, unreachable in bike mode)
        { type: 'node', id: 200, lat: 41.4128, lon: 2.1743 },
        { type: 'node', id: 201, lat: 41.4135, lon: 2.1743 },
        {
          type: 'way',
          id: 902,
          nodes: [200, 201],
          tags: { highway: 'residential', oneway: 'yes' },
        },

        // Real connected bike street ~25 m away from both start and destination
        { type: 'node', id: 1, lat: 41.3993, lon: 2.1815 },
        { type: 'node', id: 2, lat: 41.406, lon: 2.178 },
        { type: 'node', id: 3, lat: 41.4126, lon: 2.1743 },
        {
          type: 'way',
          id: 903,
          nodes: [1, 2, 3],
          tags: { highway: 'cycleway', oneway: 'yes' },
        },
      ],
    };

    const res = solveNoveltyNavigation({
      overpassData: trappedBikeGraph,
      start: { lat: 41.3991, lng: 2.1815 },
      end: { lat: 41.4128, lng: 2.1743 },
      mode: 'bike',
      activityPaths: [],
      penaltyMultiplier: 5,
    });

    expect(res.path.length).toBe(3);
    expect(res.distanceKm).toBeGreaterThan(1.4);
  });
});
