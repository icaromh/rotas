import { describe, expect, it } from 'vitest';
import { buildActivitySegmentGrid } from '../src/utils/coverageMatcher';
import {
  cellKeyToBbox,
  computeActivitySignature,
  getActiveCellKeys,
  matchRoadElementsToActivities,
  STREET_CELL_DEG,
} from '../src/utils/streetCompletion';

describe('streetCompletion', () => {
  it('computes active cell keys and filters by viewport bbox', () => {
    const polylines: [number, number][][] = [
      [
        [41.385, 2.165],
        [41.390, 2.170],
      ],
      [
        [41.450, 2.250],
        [41.455, 2.255],
      ],
    ];

    const allKeys = getActiveCellKeys(polylines);
    expect(allKeys.length).toBe(2);

    const viewportKeys = getActiveCellKeys(polylines, [41.38, 2.16, 41.40, 2.18]);
    expect(viewportKeys).toEqual([
      `${Math.floor(41.385 / STREET_CELL_DEG)},${Math.floor(2.165 / STREET_CELL_DEG)}`,
    ]);

    const bbox = cellKeyToBbox(viewportKeys[0]);
    expect(bbox[0]).toBeLessThanOrEqual(41.385);
    expect(bbox[2]).toBeGreaterThanOrEqual(41.385);
  });

  it('deduplicates repeated GPS passes into a single snapped street segment', () => {
    // One street running east-west from (41.3850, 2.1650) to (41.3850, 2.1660)
    const elements = [
      { type: 'node', id: 1, lat: 41.3850, lon: 2.1650 },
      { type: 'node', id: 2, lat: 41.3850, lon: 2.1660 },
      // Parallel unwalked street 50m north
      { type: 'node', id: 3, lat: 41.3855, lon: 2.1650 },
      { type: 'node', id: 4, lat: 41.3855, lon: 2.1660 },
      { type: 'way', id: 100, nodes: [1, 2] },
      { type: 'way', id: 101, nodes: [3, 4] },
      // Duplicate overlapping way sharing the same coordinates
      { type: 'way', id: 102, nodes: [2, 1] },
    ];

    // User walked the first street 3 times with slight GPS jitter (~4m)
    const polylines: [number, number][][] = [
      [
        [41.38502, 2.1650],
        [41.38503, 2.1655],
        [41.38501, 2.1660],
      ],
      [
        [41.38498, 2.1660],
        [41.38499, 2.1650],
      ],
      [
        [41.38501, 2.1650],
        [41.38502, 2.1660],
      ],
    ];

    const grid = buildActivitySegmentGrid(polylines);
    const features = matchRoadElementsToActivities(elements, grid);

    const streetFeatures = features.filter((f) => f.properties?.kind === 'street');
    expect(streetFeatures).toHaveLength(1);
    expect(streetFeatures[0].geometry).toEqual({
      type: 'LineString',
      coordinates: [
        [2.1650, 41.3850],
        [2.1660, 41.3850],
      ],
    });
  });

  it('matches wide-boulevard sidewalks (~21m from road centerline) without matching parallel streets 50m away', () => {
    const elements = [
      { type: 'node', id: 1, lat: 41.3850, lon: 2.1650 },
      { type: 'node', id: 2, lat: 41.3850, lon: 2.1660 },
      { type: 'node', id: 3, lat: 41.3855, lon: 2.1650 }, // ~55m north
      { type: 'node', id: 4, lat: 41.3855, lon: 2.1660 },
      { type: 'way', id: 100, nodes: [1, 2] },
      { type: 'way', id: 101, nodes: [3, 4] },
    ];

    // Sidewalk walk ~21m south of the boulevard centerline (0.00019 deg lat ≈ 21.1m)
    const polylines: [number, number][][] = [
      [
        [41.38481, 2.1650],
        [41.38481, 2.1655],
        [41.38481, 2.1660],
      ],
    ];

    const grid = buildActivitySegmentGrid(polylines);
    const features = matchRoadElementsToActivities(elements, grid);

    const streetFeatures = features.filter((f) => f.properties?.kind === 'street');
    expect(streetFeatures).toHaveLength(1);
    expect(streetFeatures[0].properties?.wayId).toBe(100);
  });

  it('computes stable activity signatures', () => {
    expect(computeActivitySignature(null)).toBe('0:0');
    expect(
      computeActivitySignature({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { id: 'a1', name: 'Walk', sport: 'walk' },
            geometry: {
              type: 'LineString',
              coordinates: [
                [2.16, 41.38],
                [2.17, 41.39],
              ],
            },
          },
        ],
      })
    ).toBe('1:2');
  });
});
