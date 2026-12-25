import { describe, it, expect } from 'vitest';
import { buildActivitySegmentGrid } from '../src/utils/coverageMatcher';
import { computeDivisionCoverage, extractOuterRing } from '../src/utils/divisionCoverage';

describe('divisionCoverage', () => {
  const polygon = [
    { lat: 41.385, lng: 2.165 },
    { lat: 41.385, lng: 2.172 },
    { lat: 41.391, lng: 2.172 },
    { lat: 41.391, lng: 2.165 },
  ];

  const roadData = {
    elements: [
      { type: 'node', id: 1, lat: 41.387, lon: 2.168 },
      { type: 'node', id: 2, lat: 41.388, lon: 2.168 }, // street A (~111m)
      { type: 'node', id: 3, lat: 41.387, lon: 2.170 },
      { type: 'node', id: 4, lat: 41.388, lon: 2.170 }, // street B (~111m, ~167m east)
      { type: 'way', id: 10, nodes: [1, 2], tags: {} },
      { type: 'way', id: 11, nodes: [3, 4], tags: {} },
    ],
  };

  it('computes 50% completion when 1 of 2 equal streets is covered', () => {
    const grid = buildActivitySegmentGrid([
      [
        [41.387, 2.168],
        [41.388, 2.168],
      ],
    ]);

    const res = computeDivisionCoverage(polygon, roadData, grid, 20);
    expect(res.segmentCount).toBe(2);
    expect(res.coveredSegmentCount).toBe(1);
    expect(res.percentage).toBeCloseTo(50, 0);
  });

  it('computes 0% completion with no activities', () => {
    const emptyGrid = buildActivitySegmentGrid([]);
    const res = computeDivisionCoverage(polygon, roadData, emptyGrid, 20);
    expect(res.coveredMeters).toBe(0);
    expect(res.percentage).toBe(0);
    expect(res.totalMeters).toBeGreaterThan(200);
  });

  it('extractOuterRing extracts coordinates from Polygon geometry', () => {
    const ring = extractOuterRing({
      type: 'Polygon',
      coordinates: [[[2.16, 41.38], [2.17, 41.38], [2.17, 41.39], [2.16, 41.38]]],
    });
    expect(ring).toHaveLength(4);
    expect(ring[0]).toEqual({ lat: 41.38, lng: 2.16 });
  });
});
