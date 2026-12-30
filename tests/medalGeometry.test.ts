import { describe, expect, it } from 'vitest';
import {
  diamondPoints,
  regularPolygonPoints,
  shieldPoints,
  starburstPoints,
} from '../apps/mobile/src/utils/medalGeometry';

describe('medalGeometry', () => {
  it('generates regular polygon points at the exact target radius', () => {
    const pts = regularPolygonPoints(100, 100, 50, 8, Math.PI / 8);
    expect(pts).toHaveLength(8);
    for (const [x, y] of pts) {
      const dist = Math.hypot(x - 100, y - 100);
      expect(dist).toBeCloseTo(50, 5);
    }
  });

  it('alternates outer and inner radii for starburst seals', () => {
    const pts = starburstPoints(50, 50, 40, 34, 16);
    expect(pts).toHaveLength(32);
    pts.forEach(([x, y], idx) => {
      const dist = Math.hypot(x - 50, y - 50);
      expect(dist).toBeCloseTo(idx % 2 === 0 ? 40 : 34, 5);
    });
  });

  it('generates a symmetric heraldic shield inside its bounding radius', () => {
    const pts = shieldPoints(60, 60, 40);
    expect(pts).toHaveLength(10);
    // Crown peak and bottom tip are horizontally centered
    expect(pts[0][0]).toBeCloseTo(60, 5);
    expect(pts[5][0]).toBeCloseTo(60, 5);
    // All points stay within the bounding box
    for (const [x, y] of pts) {
      expect(Math.abs(x - 60)).toBeLessThanOrEqual(40);
      expect(Math.abs(y - 60)).toBeLessThanOrEqual(40);
    }
  });

  it('generates 4 symmetric cardinal diamond points', () => {
    const pts = diamondPoints(20, 30, 4, 6);
    expect(pts).toEqual([
      [20, 24],
      [24, 30],
      [20, 36],
      [16, 30],
    ]);
  });
});
