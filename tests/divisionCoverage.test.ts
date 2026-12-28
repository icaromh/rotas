import { describe, it, expect } from 'vitest';
import { buildActivitySegmentGrid } from '../src/utils/coverageMatcher';
import {
  computeDivisionCoverage,
  createDivisionCoverageAccumulator,
  extractOuterRing,
  pointInGeometry,
  sampleActivityPoints,
  splitBboxIntoRoadChunks,
  type PolygonGeometry,
} from '../src/utils/divisionCoverage';
import {
  computeDivisionCoverage as computeCoreDivisionCoverage,
  createDivisionCoverageAccumulator as createCoreDivisionCoverageAccumulator,
} from '../packages/core/src/divisionCoverage';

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
      { type: 'node', id: 3, lat: 41.387, lon: 2.17 },
      { type: 'node', id: 4, lat: 41.388, lon: 2.17 }, // street B (~111m, ~167m east)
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
      coordinates: [
        [
          [2.16, 41.38],
          [2.17, 41.38],
          [2.17, 41.39],
          [2.16, 41.38],
        ],
      ],
    });
    expect(ring).toHaveLength(4);
    expect(ring[0]).toEqual({ lat: 41.38, lng: 2.16 });
  });

  it('deduplicates overlapping segments across multiple road chunks with different node IDs', () => {
    const grid = buildActivitySegmentGrid([
      [
        [41.387, 2.168],
        [41.388, 2.168],
      ],
    ]);

    const chunk1 = {
      elements: [
        { type: 'node', id: 1, lat: 41.387, lon: 2.168 },
        { type: 'node', id: 2, lat: 41.388, lon: 2.168 },
        { type: 'way', id: 1, nodes: [1, 2], tags: {} },
      ],
    };
    // Same street in chunk 2 with completely different sequential node IDs + a second street
    const chunk2 = {
      elements: [
        { type: 'node', id: 100, lat: 41.388, lon: 2.168 },
        { type: 'node', id: 101, lat: 41.387, lon: 2.168 },
        { type: 'node', id: 102, lat: 41.387, lon: 2.17 },
        { type: 'node', id: 103, lat: 41.388, lon: 2.17 },
        { type: 'way', id: 1, nodes: [100, 101], tags: {} },
        { type: 'way', id: 2, nodes: [102, 103], tags: {} },
      ],
    };

    const acc = createDivisionCoverageAccumulator(polygon, grid, 20);
    acc.addRoadData(chunk1);
    acc.addRoadData(chunk2);
    const res = acc.getResult();

    expect(res.segmentCount).toBe(2);
    expect(res.coveredSegmentCount).toBe(1);
    expect(res.percentage).toBeCloseTo(50, 0);
  });

  it('pointInGeometry supports MultiPolygon and Polygon holes', () => {
    const multiPoly: PolygonGeometry = {
      type: 'MultiPolygon',
      coordinates: [
        [
          // Outer square
          [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
            [0, 0],
          ],
          // Inner hole
          [
            [4, 4],
            [6, 4],
            [6, 6],
            [4, 6],
            [4, 4],
          ],
        ],
        [
          // Second island
          [
            [20, 20],
            [22, 20],
            [22, 22],
            [20, 22],
            [20, 20],
          ],
        ],
      ],
    };

    expect(pointInGeometry(2, 2, multiPoly)).toBe(true);
    expect(pointInGeometry(5, 5, multiPoly)).toBe(false); // inside hole
    expect(pointInGeometry(21, 21, multiPoly)).toBe(true); // second polygon
    expect(pointInGeometry(15, 15, multiPoly)).toBe(false); // outside both
  });

  it('sampleActivityPoints deduplicates dense tracks while preserving distinct cities', () => {
    const barcelonaTrack: [number, number][] = Array.from({ length: 100 }, (_, i) => [
      41.385 + i * 0.00005,
      2.168 + i * 0.00005,
    ]);
    const madridTrack: [number, number][] = [
      [40.4168, -3.7038],
      [40.4175, -3.7042],
    ];

    const samples = sampleActivityPoints([barcelonaTrack, madridTrack], 0.015, 40);
    expect(samples.length).toBeGreaterThanOrEqual(2);
    expect(samples.length).toBeLessThan(10);
    expect(samples.some(([lat]) => Math.abs(lat - 40.4168) < 0.05)).toBe(true);
    expect(samples.some(([lat]) => Math.abs(lat - 41.385) < 0.05)).toBe(true);
  });

  it('splitBboxIntoRoadChunks splits large city bboxes into sub-chunks', () => {
    // Roughly Barcelona's bbox (~12km x 13km)
    const chunks = splitBboxIntoRoadChunks([41.32, 2.05, 41.47, 2.23], undefined, 4);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.length).toBeLessThanOrEqual(16);
  });

  it('credits a wide avenue centerline when walking parallel 23-24 m away on the sidewalk (default 28 m tolerance)', () => {
    // At 41.3875°N, 0.000285° lng ≈ 23.8 m parallel offset from street A (lng 2.168)
    const sidewalkTrack: [number, number][] = [
      [41.387, 2.168285],
      [41.388, 2.168285],
    ];
    const grid = buildActivitySegmentGrid([sidewalkTrack]);

    // Default tolerance (28 m) credits street A in both packages/core and src/utils
    const coreRes = computeCoreDivisionCoverage(polygon, roadData, grid);
    expect(coreRes.coveredSegmentCount).toBe(1);
    expect(coreRes.percentage).toBeCloseTo(50, 0);

    const coreAcc = createCoreDivisionCoverageAccumulator(polygon, grid);
    coreAcc.addRoadData(roadData);
    expect(coreAcc.getResult().coveredSegmentCount).toBe(1);

    const webRes = computeDivisionCoverage(polygon, roadData, grid);
    expect(webRes.coveredSegmentCount).toBe(1);
    expect(webRes.percentage).toBeCloseTo(50, 0);

    // At the tighter 20 m tolerance, 23.8 m would not credit the street
    const strictRes = computeCoreDivisionCoverage(polygon, roadData, grid, 20);
    expect(strictRes.coveredSegmentCount).toBe(0);
  });
});
