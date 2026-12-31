import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildActivitySegmentGrid } from '../packages/core/src/coverageMatcher';
import { createDivisionCoverageAccumulator } from '../packages/core/src/divisionCoverage';

describe('Mobile OOM & Large-Scale Memory Guardrails', () => {
  it('createDivisionCoverageAccumulator retains zero segment arrays when collectSegments=false', () => {
    // Synthesize a 15,000-segment grid inside a Porto Alegre bounding polygon
    const polygon = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [-51.3, -30.15],
          [-51.1, -30.15],
          [-51.1, -29.95],
          [-51.3, -29.95],
          [-51.3, -30.15],
        ],
      ],
    };

    const elements: any[] = [];
    let nodeId = 1;
    let wayId = 1;
    // 150 rows x 100 segments = 15,000 unique road segments
    for (let r = 0; r < 150; r++) {
      const lat = -30.1 + r * 0.0005;
      const wayNodes: number[] = [];
      for (let c = 0; c <= 100; c++) {
        const id = nodeId++;
        elements.push({ type: 'node', id, lat, lon: -51.25 + c * 0.0005 });
        wayNodes.push(id);
      }
      elements.push({ type: 'way', id: wayId++, nodes: wayNodes });
    }

    // One walk along row 0 in proper [lat, lng] order
    const activityLatLng: [number, number][] = Array.from({ length: 101 }, (_, c) => [
      -30.1,
      -51.25 + c * 0.0005,
    ]);
    const grid = buildActivitySegmentGrid([activityLatLng]);

    const accNoSegs = createDivisionCoverageAccumulator(polygon, grid, 24, false);
    accNoSegs.addRoadData({ elements });
    const resNoSegs = accNoSegs.getResult();

    expect(resNoSegs.segmentCount).toBe(15_000);
    expect(resNoSegs.totalMeters).toBeGreaterThan(500_000);
    expect(resNoSegs.coveredMeters).toBeGreaterThan(3_000);
    // CRITICAL OOM guard: zero segment arrays retained during multi-city discovery
    expect(resNoSegs.coveredSegments).toHaveLength(0);
    expect(resNoSegs.uncoveredSegments).toHaveLength(0);

    // CRITICAL OOM guard: when collectSegments=true, uncoveredSegments is strictly capped while totalMeters stays exact
    const accCapped = createDivisionCoverageAccumulator(polygon, grid, 24, true, 250);
    accCapped.addRoadData({ elements });
    const resCapped = accCapped.getResult();

    expect(resCapped.totalMeters).toBeCloseTo(resNoSegs.totalMeters, 3);
    expect(resCapped.coveredMeters).toBeCloseTo(resNoSegs.coveredMeters, 3);
    expect(resCapped.coveredSegments.length).toBeGreaterThan(50);
    expect(resCapped.uncoveredSegments.length).toBeLessThanOrEqual(250);
  });

  it('saveCachedCities never persists coveredSegments or uncoveredSegments into SQLite payload_json', () => {
    const dbSrc = readFileSync(resolve(process.cwd(), 'apps/mobile/src/storage/db.ts'), 'utf8');
    const fnStart = dbSrc.indexOf('export async function saveCachedCities');
    const fnEnd = dbSrc.indexOf('export async function loadCachedCities', fnStart);
    expect(fnStart).toBeGreaterThan(-1);
    expect(fnEnd).toBeGreaterThan(fnStart);

    const saveBody = dbSrc.slice(fnStart, fnEnd);
    expect(saveBody).not.toContain('c.coveredSegments');
    expect(saveBody).not.toContain('c.uncoveredSegments');
  });

  it('RotasMap guards activityTracksGeoJson with isNativeFogTilesAvailable on iOS', () => {
    const mapSrc = readFileSync(resolve(process.cwd(), 'apps/mobile/src/map/RotasMap.tsx'), 'utf8');
    const blockStart = mapSrc.indexOf('const activityTracksGeoJson');
    const blockEnd = mapSrc.indexOf('const completedRouteGeoJson', blockStart);
    expect(blockStart).toBeGreaterThan(-1);
    expect(blockEnd).toBeGreaterThan(blockStart);

    const block = mapSrc.slice(blockStart, blockEnd);
    expect(block).toContain('isNativeFogTilesAvailable');
  });

  it('worker/planner.ts bounds D1 activity queries with bbox + LIMIT and clips coordinates to prevent 503 CPU crashes', () => {
    const plannerSource = readFileSync(resolve(process.cwd(), 'worker/planner.ts'), 'utf8');
    expect(plannerSource).toContain('LIMIT ?');
    expect(plannerSource).toContain('clipPathToBbox');
    expect(plannerSource).toContain('MAX_PLANNER_ACTIVITY_POINTS');
    expect(plannerSource).not.toMatch(
      /SELECT coordinates_json FROM activities WHERE user_id = \?`/,
    );
  });

  it('src/api/auth.ts fetchCloudActivities uses ids_only=1 and /api/activities/batch instead of unbounded GET /api/activities', () => {
    const authSrc = readFileSync(resolve(process.cwd(), 'src/api/auth.ts'), 'utf8');
    const fnStart = authSrc.indexOf('export async function fetchCloudActivities');
    const fnEnd = authSrc.indexOf('export async function uploadCloudActivities', fnStart);
    expect(fnStart).toBeGreaterThan(-1);
    expect(fnEnd).toBeGreaterThan(fnStart);

    const fnBody = authSrc.slice(fnStart, fnEnd);
    expect(fnBody).toContain('/api/activities?ids_only=1');
    expect(fnBody).toContain('&since=');
    expect(authSrc).toContain('/api/activities/batch');
    expect(fnBody).not.toMatch(/fetch\(\s*['"`]\/api\/activities['"`]/);
  });
});
