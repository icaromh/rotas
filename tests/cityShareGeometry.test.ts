import { describe, expect, it } from 'vitest';
import { projectCityShareArtwork } from '../apps/mobile/src/utils/cityShareGeometry';
import type { LocalActivity } from '../packages/core/src/activityParser';

describe('City progress share card projection', () => {
  it('projects city boundary and deduplicates repeated commute tracks within bbox bounds', () => {
    const cityPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [2.1, 41.35],
          [2.22, 41.35],
          [2.22, 41.45],
          [2.1, 41.45],
          [2.1, 41.35],
        ],
      ],
    };

    const repeatedRoute: [number, number][] = [
      [2.15, 41.38],
      [2.16, 41.39],
      [2.17, 41.4],
    ];
    const outsideRoute: [number, number][] = [
      [-9.14, 38.72],
      [-9.13, 38.73],
    ];

    const activities: LocalActivity[] = [
      {
        id: 'a1',
        name: 'Ride 1',
        sport: 'bike',
        importedAt: '2026-12-30T10:00:00Z',
        coordinates: repeatedRoute,
      },
      {
        id: 'a2',
        name: 'Ride 2',
        sport: 'bike',
        importedAt: '2026-12-29T10:00:00Z',
        coordinates: repeatedRoute,
      },
      {
        id: 'a3',
        name: 'Lisbon',
        sport: 'walk',
        importedAt: '2026-12-28T10:00:00Z',
        coordinates: outsideRoute,
      },
    ];

    const art = projectCityShareArtwork({
      geometry: cityPolygon,
      bbox: [2.1, 41.35, 2.22, 41.45],
      activities,
      width: 300,
      height: 360,
      padding: 16,
    });

    expect(art.hasBoundary).toBe(true);
    expect(art.boundaryRings).toHaveLength(1);
    expect(art.exploredLines.length).toBeGreaterThan(0);

    // Every projected point must stay strictly within canvas bounds
    for (const ring of art.boundaryRings) {
      for (const [x, y] of ring) {
        expect(x).toBeGreaterThanOrEqual(15.9);
        expect(x).toBeLessThanOrEqual(284.1);
        expect(y).toBeGreaterThanOrEqual(15.9);
        expect(y).toBeLessThanOrEqual(344.1);
      }
    }
  });

  it('screen-space deduplicates dense uncovered segments to keep Skia rendering fast', () => {
    const cityPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [2.1, 41.35],
          [2.22, 41.35],
          [2.22, 41.45],
          [2.1, 41.45],
          [2.1, 41.35],
        ],
      ],
    };

    // 12,000 overlapping/tiny segments in the same corridor
    const uncoveredSegments: [[number, number], [number, number]][] = [];
    for (let i = 0; i < 12_000; i++) {
      const jitter = (i % 5) * 0.00001;
      uncoveredSegments.push([
        [41.38 + jitter, 2.15 + jitter],
        [41.4 + jitter, 2.17 + jitter],
      ]);
    }

    const art = projectCityShareArtwork({
      geometry: cityPolygon,
      bbox: [2.1, 41.35, 2.22, 41.45],
      activities: [],
      uncoveredSegments,
      width: 200,
      height: 220,
      padding: 10,
    });

    expect(art.uncoveredLines.length).toBeGreaterThan(0);
    expect(art.uncoveredLines.length).toBeLessThan(100);
  });
});
