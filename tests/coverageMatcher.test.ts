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
        [41.3870, 2.1680],
        [41.3880, 2.1680], // ~111m north
      ],
    ]);

    // Same street shifted ~8m east (GPS jitter)
    const completed = isSegmentCompleted(41.3870, 2.16809, 41.3880, 2.16809, grid, 15);
    expect(completed).toBe(true);
  });

  it('does not mark a parallel street 50m away as completed', () => {
    const grid = buildActivitySegmentGrid([
      [
        [41.3870, 2.1680],
        [41.3880, 2.1680],
      ],
    ]);

    // ~50m east
    const completed = isSegmentCompleted(41.3870, 2.1686, 41.3880, 2.1686, grid, 15);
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
    const completed = isSegmentCompleted(41.38743, 2.1680, 41.38757, 2.1680, grid, 15);
    expect(completed).toBe(false);
  });

  it('ignores GPS pause/teleport jumps longer than 150m', () => {
    const grid = buildActivitySegmentGrid([
      [
        [41.3870, 2.1680],
        [41.3920, 2.1680], // ~556m single-segment jump (metro/GPS pause)
      ],
    ]);

    expect(grid.segmentCount).toBe(0);
    const completed = isSegmentCompleted(41.3880, 2.1680, 41.3890, 2.1680, grid, 15);
    expect(completed).toBe(false);
  });
});
