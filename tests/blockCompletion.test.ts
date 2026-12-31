import { describe, expect, it } from 'vitest';
import {
  buildActivitySegmentGrid,
  extractCompletedBlocksFromRoadData,
  findCompletedBlocks,
} from '@rotas/core';

function quantize(lat: number, lng: number): string {
  return `${Math.round(lat * 1e5)},${Math.round(lng * 1e5)}`;
}

function edgeKey(lat1: number, lng1: number, lat2: number, lng2: number): string {
  const k1 = quantize(lat1, lng1);
  const k2 = quantize(lat2, lng2);
  return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
}

describe('blockCompletion', () => {
  it('clears an enclosed city block when all 4 perimeter streets are completed', () => {
    // ~110m x 85m block
    const elements = [
      { type: 'node', id: 1, lat: 41.385, lon: 2.165 },
      { type: 'node', id: 2, lat: 41.385, lon: 2.166 },
      { type: 'node', id: 3, lat: 41.386, lon: 2.166 },
      { type: 'node', id: 4, lat: 41.386, lon: 2.165 },
      { type: 'way', id: 10, nodes: [1, 2] },
      { type: 'way', id: 11, nodes: [2, 3] },
      { type: 'way', id: 12, nodes: [3, 4] },
      { type: 'way', id: 13, nodes: [4, 1] },
    ];

    const completed = new Set([
      edgeKey(41.385, 2.165, 41.385, 2.166),
      edgeKey(41.385, 2.166, 41.386, 2.166),
      edgeKey(41.386, 2.166, 41.386, 2.165),
      edgeKey(41.386, 2.165, 41.385, 2.165),
    ]);

    const blocks = findCompletedBlocks(elements, completed);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].geometry.type).toBe('Polygon');
    expect(blocks[0].properties?.kind).toBe('block');
    expect(blocks[0].properties?.areaM2).toBeGreaterThan(5000);
  });

  it('does not clear a block when one perimeter street is missing', () => {
    const elements = [
      { type: 'node', id: 1, lat: 41.385, lon: 2.165 },
      { type: 'node', id: 2, lat: 41.385, lon: 2.166 },
      { type: 'node', id: 3, lat: 41.386, lon: 2.166 },
      { type: 'node', id: 4, lat: 41.386, lon: 2.165 },
      { type: 'way', id: 10, nodes: [1, 2] },
      { type: 'way', id: 11, nodes: [2, 3] },
      { type: 'way', id: 12, nodes: [3, 4] },
      { type: 'way', id: 13, nodes: [4, 1] },
    ];

    // Missing edge (4 -> 1)
    const completed = new Set([
      edgeKey(41.385, 2.165, 41.385, 2.166),
      edgeKey(41.385, 2.166, 41.386, 2.166),
      edgeKey(41.386, 2.166, 41.386, 2.165),
    ]);

    const blocks = findCompletedBlocks(elements, completed);
    expect(blocks).toHaveLength(0);
  });

  it('does not clear a block that contains an uncompleted interior street', () => {
    const elements = [
      { type: 'node', id: 1, lat: 41.385, lon: 2.165 },
      { type: 'node', id: 2, lat: 41.385, lon: 2.166 },
      { type: 'node', id: 3, lat: 41.386, lon: 2.166 },
      { type: 'node', id: 4, lat: 41.386, lon: 2.165 },
      // Uncompleted interior alley inside the block
      { type: 'node', id: 5, lat: 41.3855, lon: 2.1652 },
      { type: 'node', id: 6, lat: 41.3855, lon: 2.1658 },
      { type: 'way', id: 10, nodes: [1, 2] },
      { type: 'way', id: 11, nodes: [2, 3] },
      { type: 'way', id: 12, nodes: [3, 4] },
      { type: 'way', id: 13, nodes: [4, 1] },
      { type: 'way', id: 14, nodes: [5, 6] },
    ];

    const completed = new Set([
      edgeKey(41.385, 2.165, 41.385, 2.166),
      edgeKey(41.385, 2.166, 41.386, 2.166),
      edgeKey(41.386, 2.166, 41.386, 2.165),
      edgeKey(41.386, 2.165, 41.385, 2.165),
    ]);

    const blocks = findCompletedBlocks(elements, completed);
    expect(blocks).toHaveLength(0);
  });

  it('ignores huge loops exceeding MAX_BLOCK_AREA_M2 (8 ha)', () => {
    // ~550m x 420m (~23 ha)
    const elements = [
      { type: 'node', id: 1, lat: 41.385, lon: 2.165 },
      { type: 'node', id: 2, lat: 41.385, lon: 2.17 },
      { type: 'node', id: 3, lat: 41.39, lon: 2.17 },
      { type: 'node', id: 4, lat: 41.39, lon: 2.165 },
      { type: 'way', id: 10, nodes: [1, 2] },
      { type: 'way', id: 11, nodes: [2, 3] },
      { type: 'way', id: 12, nodes: [3, 4] },
      { type: 'way', id: 13, nodes: [4, 1] },
    ];

    const completed = new Set([
      edgeKey(41.385, 2.165, 41.385, 2.17),
      edgeKey(41.385, 2.17, 41.39, 2.17),
      edgeKey(41.39, 2.17, 41.39, 2.165),
      edgeKey(41.39, 2.165, 41.385, 2.165),
    ]);

    const blocks = findCompletedBlocks(elements, completed);
    expect(blocks).toHaveLength(0);
  });

  it('extractCompletedBlocksFromRoadData matches GPS tracks directly against road graph and rejects blocks with unwalked interior streets (Issue #77)', () => {
    const outerElements = [
      { type: 'node', id: 1, lat: 41.39, lon: 2.17 },
      { type: 'node', id: 2, lat: 41.39, lon: 2.1712 },
      { type: 'node', id: 3, lat: 41.3909, lon: 2.1712 },
      { type: 'node', id: 4, lat: 41.3909, lon: 2.17 },
      { type: 'way', id: 10, nodes: [1, 2, 3, 4, 1] },
    ];

    const grid = buildActivitySegmentGrid([
      [
        [41.39, 2.17],
        [41.39, 2.1712],
        [41.3909, 2.1712],
        [41.3909, 2.17],
        [41.39, 2.17],
      ],
    ]);

    const rings = extractCompletedBlocksFromRoadData(outerElements, grid, 24);
    expect(rings).toHaveLength(1);
    expect(rings[0].length).toBeGreaterThanOrEqual(4);

    const withInteriorAlley = [
      ...outerElements,
      { type: 'node', id: 5, lat: 41.39045, lon: 2.17 },
      { type: 'node', id: 6, lat: 41.39045, lon: 2.1712 },
      { type: 'way', id: 11, nodes: [5, 6] },
    ];
    const ringsWithAlley = extractCompletedBlocksFromRoadData(withInteriorAlley, grid, 24);
    expect(ringsWithAlley).toHaveLength(0);
  });
});
