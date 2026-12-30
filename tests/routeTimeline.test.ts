import { describe, it, expect } from 'vitest';
import {
  haversineMeters,
  buildCumulativeDistances,
  slicePathAtDistance,
} from '../src/utils/routeTimeline';

describe('routeTimeline utilities', () => {
  const straightPath = [
    { lat: 41.3874, lng: 2.1686 },
    { lat: 41.3964, lng: 2.1686 }, // ~1.00 km north
    { lat: 41.4054, lng: 2.1686 }, // ~2.00 km north
  ];

  it('haversineMeters returns 0 for identical points and ~1000m for 0.009 deg lat', () => {
    expect(haversineMeters(straightPath[0], straightPath[0])).toBe(0);
    const dist = haversineMeters(straightPath[0], straightPath[1]);
    expect(dist).toBeGreaterThan(990);
    expect(dist).toBeLessThan(1010);
  });

  it('buildCumulativeDistances builds monotonically increasing km array', () => {
    expect(buildCumulativeDistances([])).toEqual([]);
    const cum = buildCumulativeDistances(straightPath);
    expect(cum).toHaveLength(3);
    expect(cum[0]).toBe(0);
    expect(cum[1]).toBeCloseTo(1.0, 1);
    expect(cum[2]).toBeCloseTo(2.0, 1);
  });

  it('slicePathAtDistance interpolates midpoint accurately', () => {
    const cum = buildCumulativeDistances(straightPath);
    const halfKm = cum[1] / 2;
    const slice = slicePathAtDistance(straightPath, cum, halfKm);

    expect(slice.progress).toBeCloseTo(0.25, 2);
    expect(slice.currentPosition).not.toBeNull();
    expect(slice.currentPosition!.lat).toBeCloseTo(
      (straightPath[0].lat + straightPath[1].lat) / 2,
      5,
    );
    expect(slice.traveledPath).toHaveLength(2);
    expect(slice.remainingPath).toHaveLength(3);
  });

  it('slicePathAtDistance clamps below 0 and above totalKm', () => {
    const cum = buildCumulativeDistances(straightPath);
    const startSlice = slicePathAtDistance(straightPath, cum, -5);
    expect(startSlice.clampedKm).toBe(0);
    expect(startSlice.progress).toBe(0);
    expect(startSlice.traveledPath).toEqual([straightPath[0]]);
    expect(startSlice.remainingPath).toEqual(straightPath);

    const endSlice = slicePathAtDistance(straightPath, cum, 999);
    expect(endSlice.clampedKm).toBe(cum[2]);
    expect(endSlice.progress).toBe(1);
    expect(endSlice.traveledPath).toEqual(straightPath);
    expect(endSlice.remainingPath).toEqual([straightPath[2]]);
  });

  it('slicePathAtDistance handles empty path safely', () => {
    const slice = slicePathAtDistance([], [], 0.5);
    expect(slice.currentPosition).toBeNull();
    expect(slice.totalKm).toBe(0);
    expect(slice.traveledPath).toEqual([]);
    expect(slice.remainingPath).toEqual([]);
  });
});
