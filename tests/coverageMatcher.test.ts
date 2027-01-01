import { describe, it, expect } from 'vitest';
import {
  buildActivitySegmentGrid,
  isSegmentCompleted,
  pointToSegmentMeters,
} from '../src/utils/coverageMatcher';

describe('coverageMatcher', () => {
  it('pointToSegmentMeters computes accurate perpendicular distance', () => {
    // Segment along equator from (0,0) to (0, 0.001)
    // Point at (0.0001, 0.0005) is ~11.13m north of midpoint
    const d = pointToSegmentMeters(0.0001, 0.0005, 0, 0, 0, 0.001);
    expect(d).toBeGreaterThan(10.5);
    expect(d).toBeLessThan(11.8);
  });

  it('marks a street segment completed when a GPS track runs along it within tolerance', () => {
    const grid = buildActivitySegmentGrid([
      [
        [41.387, 2.168],
        [41.388, 2.168], // ~111m north
      ],
    ]);

    // Same street shifted ~8m east (GPS jitter)
    const completed = isSegmentCompleted(41.387, 2.16809, 41.388, 2.16809, grid, 15);
    expect(completed).toBe(true);
  });

  it('does not mark a parallel street 50m away as completed', () => {
    const grid = buildActivitySegmentGrid([
      [
        [41.387, 2.168],
        [41.388, 2.168],
      ],
    ]);

    // ~50m east
    const completed = isSegmentCompleted(41.387, 2.1686, 41.388, 2.1686, grid, 15);
    expect(completed).toBe(false);
  });

  it('does not mark a short perpendicular side-street stub at an intersection as completed', () => {
    const grid = buildActivitySegmentGrid([
      [
        [41.3875, 2.1675],
        [41.3875, 2.1685], // East-West street (~83m)
      ],
    ]);

    // Short 15m North-South stub right on top of the East-West intersection
    const completed = isSegmentCompleted(41.38743, 2.168, 41.38757, 2.168, grid, 15);
    expect(completed).toBe(false);
  });

  it('preserves simplified straight-avenue Strava summary_polyline segments (160-350m) without leaving gaps', () => {
    // Reproduces Passeig de Maragall gap where Strava summary_polyline simplified a straight
    // stretch into a ~205m segment between two vertices.
    const grid = buildActivitySegmentGrid([
      [
        [41.4241, 2.17727],
        [41.42259, 2.17867], // ~205m straight avenue segment
      ],
    ]);

    expect(grid.segmentCount).toBe(1);
    const completed = isSegmentCompleted(41.42394, 2.17748, 41.42293, 2.17842, grid, 24);
    expect(completed).toBe(true);
  });

  it('ignores GPS pause/teleport jumps longer than 450m', () => {
    const grid = buildActivitySegmentGrid([
      [
        [41.387, 2.168],
        [41.392, 2.168], // ~556m single-segment jump (metro/GPS pause)
      ],
    ]);

    expect(grid.segmentCount).toBe(0);
    const completed = isSegmentCompleted(41.388, 2.168, 41.389, 2.168, grid, 15);
    expect(completed).toBe(false);
  });
});
