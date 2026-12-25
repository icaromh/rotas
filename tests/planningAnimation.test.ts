import { describe, expect, it } from 'vitest';
import {
  buildPlanningGraph,
  buildScanBeamFC,
  clipHorizontalScanToPolygon,
  createProbeRunners,
  stepProbeRunners,
} from '../src/utils/planningAnimation';

const SQUARE = [
  { lat: 41.38, lng: 2.16 },
  { lat: 41.38, lng: 2.18 },
  { lat: 41.40, lng: 2.18 },
  { lat: 41.40, lng: 2.16 },
];

describe('planningAnimation', () => {
  it('clips horizontal scan lines strictly to polygon bounds', () => {
    const intervals = clipHorizontalScanToPolygon(SQUARE, 41.39);
    expect(intervals).toHaveLength(1);
    expect(intervals[0][0][0]).toBeCloseTo(2.16, 5);
    expect(intervals[0][1][0]).toBeCloseTo(2.18, 5);

    expect(clipHorizontalScanToPolygon(SQUARE, 41.5)).toHaveLength(0);
  });

  it('builds a scan beam FeatureCollection with area + clipped beam', () => {
    const fc = buildScanBeamFC(SQUARE, 0.25);
    expect(fc.features.some((f) => f.properties?.kind === 'area')).toBe(true);
    expect(fc.features.some((f) => f.properties?.kind === 'beam')).toBe(true);
  });

  it('extracts only street segments inside the polygon and steps probes along connected streets', () => {
    const mockRoads = {
      elements: [
        { type: 'node', id: 1, lat: 41.385, lon: 2.165 },
        { type: 'node', id: 2, lat: 41.390, lon: 2.170 },
        { type: 'node', id: 3, lat: 41.395, lon: 2.175 },
        { type: 'node', id: 4, lat: 41.500, lon: 2.500 }, // outside
        { type: 'node', id: 5, lat: 41.510, lon: 2.510 }, // outside
        { type: 'way', id: 10, nodes: [1, 2, 3] },
        { type: 'way', id: 11, nodes: [4, 5] },
      ],
    };

    const graph = buildPlanningGraph(mockRoads, SQUARE);
    expect(graph.segments).toHaveLength(2);

    const runners = createProbeRunners(graph, 2);
    expect(runners).toHaveLength(2);

    const frame = stepProbeRunners(graph, runners, 6);
    expect(frame.features.some((f) => f.properties?.kind === 'trail')).toBe(true);
    expect(frame.features.some((f) => f.properties?.kind === 'head')).toBe(true);
  });
});
