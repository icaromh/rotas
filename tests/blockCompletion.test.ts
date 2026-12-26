import { describe, expect, it } from 'vitest';
import { findCompletedBlocks } from '../src/utils/blockCompletion';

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
      { type: 'node', id: 1, lat: 41.3850, lon: 2.1650 },
      { type: 'node', id: 2, lat: 41.3850, lon: 2.1660 },
      { type: 'node', id: 3, lat: 41.3860, lon: 2.1660 },
      { type: 'node', id: 4, lat: 41.3860, lon: 2.1650 },
      { type: 'way', id: 10, nodes: [1, 2] },
      { type: 'way', id: 11, nodes: [2, 3] },
      { type: 'way', id: 12, nodes: [3, 4] },
      { type: 'way', id: 13, nodes: [4, 1] },
    ];

    const completed = new Set([
      edgeKey(41.3850, 2.1650, 41.3850, 2.1660),
      edgeKey(41.3850, 2.1660, 41.3860, 2.1660),
      edgeKey(41.3860, 2.1660, 41.3860, 2.1650),
      edgeKey(41.3860, 2.1650, 41.3850, 2.1650),
    ]);

    const blocks = findCompletedBlocks(elements, completed);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].geometry.type).toBe('Polygon');
    expect(blocks[0].properties?.kind).toBe('block');
    expect(blocks[0].properties?.areaM2).toBeGreaterThan(5000);
  });

  it('does not clear a block when one perimeter street is missing', () => {
    const elements = [
      { type: 'node', id: 1, lat: 41.3850, lon: 2.1650 },
      { type: 'node', id: 2, lat: 41.3850, lon: 2.1660 },
      { type: 'node', id: 3, lat: 41.3860, lon: 2.1660 },
      { type: 'node', id: 4, lat: 41.3860, lon: 2.1650 },
      { type: 'way', id: 10, nodes: [1, 2] },
      { type: 'way', id: 11, nodes: [2, 3] },
      { type: 'way', id: 12, nodes: [3, 4] },
      { type: 'way', id: 13, nodes: [4, 1] },
    ];

    // Missing edge (4 -> 1)
    const completed = new Set([
      edgeKey(41.3850, 2.1650, 41.3850, 2.1660),
      edgeKey(41.3850, 2.1660, 41.3860, 2.1660),
      edgeKey(41.3860, 2.1660, 41.3860, 2.1650),
    ]);

    const blocks = findCompletedBlocks(elements, completed);
    expect(blocks).toHaveLength(0);
  });

  it('does not clear a block that contains an uncompleted interior street', () => {
    const elements = [
      { type: 'node', id: 1, lat: 41.3850, lon: 2.1650 },
      { type: 'node', id: 2, lat: 41.3850, lon: 2.1660 },
      { type: 'node', id: 3, lat: 41.3860, lon: 2.1660 },
      { type: 'node', id: 4, lat: 41.3860, lon: 2.1650 },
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
      edgeKey(41.3850, 2.1650, 41.3850, 2.1660),
      edgeKey(41.3850, 2.1660, 41.3860, 2.1660),
      edgeKey(41.3860, 2.1660, 41.3860, 2.1650),
      edgeKey(41.3860, 2.1650, 41.3850, 2.1650),
    ]);

    const blocks = findCompletedBlocks(elements, completed);
    expect(blocks).toHaveLength(0);
  });

  it('ignores huge loops exceeding MAX_BLOCK_AREA_M2 (8 ha)', () => {
    // ~550m x 420m (~23 ha)
    const elements = [
      { type: 'node', id: 1, lat: 41.3850, lon: 2.1650 },
      { type: 'node', id: 2, lat: 41.3850, lon: 2.1700 },
      { type: 'node', id: 3, lat: 41.3900, lon: 2.1700 },
      { type: 'node', id: 4, lat: 41.3900, lon: 2.1650 },
      { type: 'way', id: 10, nodes: [1, 2] },
      { type: 'way', id: 11, nodes: [2, 3] },
      { type: 'way', id: 12, nodes: [3, 4] },
      { type: 'way', id: 13, nodes: [4, 1] },
    ];

    const completed = new Set([
      edgeKey(41.3850, 2.1650, 41.3850, 2.1700),
      edgeKey(41.3850, 2.1700, 41.3900, 2.1700),
      edgeKey(41.3900, 2.1700, 41.3900, 2.1650),
      edgeKey(41.3900, 2.1650, 41.3850, 2.1650),
    ]);

    const blocks = findCompletedBlocks(elements, completed);
    expect(blocks).toHaveLength(0);
  });
});
