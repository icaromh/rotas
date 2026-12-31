import { describe, expect, it } from 'vitest';
import {
  buildShareFilename,
  computeActivityDiscoveryMetrics,
  computeActivityDistanceKm,
  computeActivityNewAreaPct,
  computeActivityViewportBounds,
  countryCodeToFlag,
  formatActivityDistanceKm,
  formatCityDeltaBadge,
  formatNewAreaPct,
  formatNewStreetsDelta,
  projectActivityShareArtwork,
} from '../apps/mobile/src/utils/activityShareGeometry';

describe('Activity share card geometry projection', () => {
  it('projects a route polyline onto the 9:16 canvas with Mercator aspect-ratio correction', () => {
    const route: [number, number][] = [
      [2.15, 41.38],
      [2.17, 41.39],
      [2.19, 41.4],
      [2.18, 41.42],
    ];

    const art = projectActivityShareArtwork({
      routes: [route],
      width: 300,
      height: 360,
      padding: 20,
    });

    expect(art.hasRoute).toBe(true);
    expect(art.polylines).toHaveLength(1);
    expect(art.polylines[0]).toHaveLength(4);
    expect(art.startPoint).toEqual(art.polylines[0][0]);
    expect(art.endPoint).toEqual(art.polylines[0][3]);
    expect(art.bounds).toEqual({
      minLng: 2.15,
      minLat: 41.38,
      maxLng: 2.19,
      maxLat: 41.42,
    });

    for (const [x, y] of art.polylines[0]) {
      expect(x).toBeGreaterThanOrEqual(19.9);
      expect(x).toBeLessThanOrEqual(280.1);
      expect(y).toBeGreaterThanOrEqual(19.9);
      expect(y).toBeLessThanOrEqual(340.1);
    }

    // Higher latitude (41.42) should map closer to top (smaller y) than lower latitude (41.38)
    expect(art.polylines[0][3][1]).toBeLessThan(art.polylines[0][0][1]);
  });

  it('decimates dense GPS tracks while preserving exact start and end vertices', () => {
    const denseRoute: [number, number][] = [];
    for (let i = 0; i <= 5000; i++) {
      denseRoute.push([2.1 + i * 0.00001, 41.38 + Math.sin(i / 200) * 0.005]);
    }

    const art = projectActivityShareArtwork({
      routes: [denseRoute],
      width: 280,
      height: 320,
      padding: 16,
      maxPointsPerRoute: 600,
    });

    expect(art.hasRoute).toBe(true);
    expect(art.polylines[0].length).toBeLessThanOrEqual(602);
    // End point should sit near the right edge of the padded box
    expect(art.endPoint?.[0]).toBeCloseTo(280 - 16, 0);
  });

  it('handles multi-route sync batches, degenerate coordinates, and empty inputs cleanly', () => {
    const empty = projectActivityShareArtwork({ routes: [], width: 300, height: 360 });
    expect(empty.hasRoute).toBe(false);
    expect(empty.polylines).toEqual([]);

    const stationary = projectActivityShareArtwork({
      routes: [
        [
          [2.17, 41.38],
          [2.17, 41.38],
        ],
      ],
      width: 300,
      height: 360,
    });
    expect(stationary.hasRoute).toBe(true);
    expect(stationary.startPoint).toEqual([150, 180]);

    const batch = projectActivityShareArtwork({
      routes: [
        [
          [2.15, 41.38],
          [2.16, 41.39],
        ],
        [
          [2.17, 41.4],
          [2.18, 41.41],
        ],
      ],
      width: 300,
      height: 360,
      padding: 16,
    });
    expect(batch.polylines).toHaveLength(2);
    for (const line of batch.polylines) {
      for (const [x, y] of line) {
        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
      }
    }
  });
});

describe('Activity share card metadata formatting', () => {
  it('computes activity distance while filtering out >5 km GPS jump glitches', () => {
    const clean = computeActivityDistanceKm([
      [2.17, 41.38],
      [2.17, 41.39], // ~1.11 km north
    ]);
    expect(clean).toBeGreaterThan(1.0);
    expect(clean).toBeLessThan(1.2);

    const withGlitch = computeActivityDistanceKm([
      [2.17, 41.38],
      [2.17, 41.39], // ~1.11 km
      [10.0, 50.0], // huge GPS teleport (>5 km) -> ignored
    ]);
    expect(withGlitch).toBeCloseTo(clean, 5);
  });

  it('formats distance, new streets, city percentage deltas, flags, and filenames', () => {
    expect(formatActivityDistanceKm(5.426)).toBe('5.43 km');
    expect(formatActivityDistanceKm(-1)).toBe('0.00 km');

    expect(formatNewStreetsDelta(1.236)).toBe('+1.24 km');
    expect(formatNewStreetsDelta(0.002)).toBeNull();
    expect(formatNewStreetsDelta(undefined)).toBeNull();

    expect(formatCityDeltaBadge('Barcelona', 0.14)).toBe('Barcelona +0.14%');
    expect(formatCityDeltaBadge('Barcelona', 0.042)).toBe('Barcelona +0.042%');
    expect(formatCityDeltaBadge('Barcelona', 0)).toBeNull();
    expect(formatCityDeltaBadge('', 0.5)).toBeNull();

    expect(countryCodeToFlag('es')).toBe('🇪🇸');
    expect(countryCodeToFlag('BR')).toBe('🇧🇷');
    expect(countryCodeToFlag('invalid')).toBe('');

    expect(buildShareFilename('São Paulo Morning Run!', 'sticker', 'activity')).toBe(
      'rotas-sao-paulo-morning-run-activity-sticker.png',
    );
    expect(buildShareFilename('Barcelona', 'sticker-stack', 'progress')).toBe(
      'rotas-barcelona-progress-sticker-stack.png',
    );
    expect(buildShareFilename('Barcelona', 'sticker-compact', 'progress')).toBe(
      'rotas-barcelona-progress-sticker-compact.png',
    );
    expect(buildShareFilename('   ', 'paper', 'progress')).toBe(
      'rotas-activity-progress-paper.png',
    );
  });

  it('formats and computes new area percentages cleanly', () => {
    expect(formatNewAreaPct(64.4)).toBe('64%');
    expect(formatNewAreaPct(99.6)).toBe('100%');
    expect(formatNewAreaPct(0.4)).toBe('<1%');
    expect(formatNewAreaPct(0)).toBeNull();
    expect(formatNewAreaPct(undefined)).toBeNull();

    expect(computeActivityNewAreaPct(3.2, 5.0)).toBeCloseTo(64, 5);
    expect(computeActivityNewAreaPct(6.0, 5.0)).toBe(100);
    expect(computeActivityNewAreaPct(0.001, 5.0)).toBeUndefined();
    expect(computeActivityNewAreaPct(1.0, 0)).toBeUndefined();
  });

  it('projects surrounding street segments and nearby explored activities while excluding self', () => {
    const route: [number, number][] = [
      [2.16, 41.385],
      [2.17, 41.39],
      [2.18, 41.395],
    ];
    const viewport = computeActivityViewportBounds([route], 240, 260, 24);
    expect(viewport).not.toBeNull();
    expect(viewport!.minLng).toBeLessThan(2.16);
    expect(viewport!.maxLng).toBeGreaterThan(2.18);

    const art = projectActivityShareArtwork({
      routes: [route],
      surroundingSegments: [
        [
          [41.386, 2.162],
          [41.392, 2.174],
        ],
        // Duplicate edge -> should be screen-space deduplicated
        [
          [41.392, 2.174],
          [41.386, 2.162],
        ],
        // Far away segment outside viewport -> clipped out
        [
          [48.85, 2.35],
          [48.86, 2.36],
        ],
      ],
      contextActivities: [
        {
          id: 'self-act',
          name: 'Self',
          importedAt: '2026-05-01T10:00:00Z',
          coordinates: route,
        },
        {
          id: 'prior-act',
          name: 'Prior',
          importedAt: '2026-04-01T10:00:00Z',
          coordinates: [
            [2.161, 41.386],
            [2.165, 41.389],
            [2.169, 41.392],
          ],
        },
      ],
      excludeActivityIds: ['self-act'],
      width: 240,
      height: 260,
      padding: 24,
    });

    expect(art.surroundingLines).toHaveLength(1);
    expect(art.exploredContextLines.length).toBeGreaterThan(0);
  });

  it('computes on-the-fly discovery metrics (newKm, newAreaPct, cityDeltaPct) against prior activities', () => {
    // ~50m spacing between GPS vertices (well within coverageMatcher's 150m segment cap)
    const sharedLeg: [number, number][] = Array.from({ length: 12 }, (_, i) => [
      2.16 + i * 0.0005,
      41.385,
    ]);
    const endLng = sharedLeg[sharedLeg.length - 1][0];
    const newLeg: [number, number][] = Array.from({ length: 12 }, (_, i) => [
      endLng,
      41.385 + i * 0.0005,
    ]);
    const prior = {
      id: 'act-1',
      name: 'First walk',
      importedAt: '2026-04-01T08:00:00Z',
      coordinates: sharedLeg,
    };
    const current = {
      id: 'act-2',
      name: 'Second walk',
      importedAt: '2026-04-02T08:00:00Z',
      coordinates: [...sharedLeg, ...newLeg.slice(1)],
    };
    const barcelona = {
      divisionId: 'bcn',
      divisionName: 'Barcelona',
      country: 'ES',
      totalMeters: 100_000,
      coveredMeters: 5_000,
      bbox: [2.1, 41.35, 2.25, 41.45] as [number, number, number, number],
    };

    const firstMetrics = computeActivityDiscoveryMetrics(prior, [prior, current], [barcelona]);
    expect(firstMetrics.newAreaPct).toBeCloseTo(100, 1);
    expect(firstMetrics.cityName).toBe('Barcelona');
    expect(firstMetrics.cityCountry).toBe('ES');
    expect(firstMetrics.cityDeltaPct).toBeGreaterThan(0);

    const secondMetrics = computeActivityDiscoveryMetrics(current, [prior, current], [barcelona]);
    // Roughly half of current overlapped prior, half was brand new
    expect(secondMetrics.newAreaPct).toBeGreaterThan(35);
    expect(secondMetrics.newAreaPct).toBeLessThan(75);
    expect(secondMetrics.newKm).toBeGreaterThan(0.5);
    expect(secondMetrics.cityName).toBe('Barcelona');
    expect(secondMetrics.cityDeltaPct).toBeGreaterThan(0);
  });
});
