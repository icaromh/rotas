import { describe, expect, it } from 'vitest';
import {
  buildNoveltyRoadGraph,
  solveNoveltyNavigation,
  solveOnNoveltyRoadGraph,
} from '../src/workers/noveltyRouter';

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
});
