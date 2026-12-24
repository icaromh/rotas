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

  it('marks a street segment completed when a GPS track runs within tolerance', () => {
    const grid = buildActivitySegmentGrid([
      [
        [41.3870, 2.1680],
        [41.3880, 2.1680], // ~111m north
      ],
    ]);

    // Same street shifted ~8m east (GPS jitter)
    const completed = isSegmentCompleted(41.3870, 2.16809, 41.3880, 2.16809, grid, 20);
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
    const completed = isSegmentCompleted(41.3870, 2.1686, 41.3880, 2.1686, grid, 20);
    expect(completed).toBe(false);
  });

  it('does not mark a perpendicular crossing street as completed', () => {
    const grid = buildActivitySegmentGrid([
      [
        [41.3875, 2.1670],
        [41.3875, 2.1690], // East-West street
      ],
    ]);

    // North-South street crossing at midpoint (~111m long, only ~20m near center is covered)
    const completed = isSegmentCompleted(41.3870, 2.1680, 41.3880, 2.1680, grid, 20);
    expect(completed).toBe(false);
  });
});
