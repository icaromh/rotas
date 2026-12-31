import { describe, expect, it } from 'vitest';
import {
  buildShareFilename,
  computeActivityDistanceKm,
  countryCodeToFlag,
  formatActivityDistanceKm,
  formatCityDeltaBadge,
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
});
