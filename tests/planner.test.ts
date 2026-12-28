import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../worker/overture', () => ({
  handleRoadsRequest: vi.fn(),
}));

vi.mock('../worker/overpass', () => ({
  handleOverpassRequest: vi.fn(),
  isAllowedOrigin: () => true,
}));

vi.mock('../worker/auth', () => ({
  getAuthenticatedUser: vi.fn().mockResolvedValue(null),
}));

import { handleRoadsRequest } from '../worker/overture';
import { handleOverpassRequest } from '../worker/overpass';
import {
  handlePlanRequest,
  solveMultiWaypointNavigate,
  validatePlanRequest,
} from '../worker/planner';

describe('validatePlanRequest (20 km max path guard)', () => {
  it('accepts gap_fill up to 20 km and rejects > 20 km', () => {
    expect(
      validatePlanRequest({
        requestType: 'gap_fill',
        mode: 'walk',
        startPoint: { lat: 41.3874, lng: 2.1686 },
        targetDistanceKm: 12,
      }),
    ).toBeNull();

    expect(
      validatePlanRequest({
        requestType: 'gap_fill',
        mode: 'bike',
        startPoint: { lat: 41.3874, lng: 2.1686 },
        targetDistanceKm: 20,
      }),
    ).toBeNull();

    expect(
      validatePlanRequest({
        requestType: 'gap_fill',
        mode: 'bike',
        startPoint: { lat: 41.3874, lng: 2.1686 },
        targetDistanceKm: 25,
      }),
    ).toMatch(/20 km/);
  });

  it('rejects navigate_ab when straight-line distance exceeds 16 km', () => {
    expect(
      validatePlanRequest({
        requestType: 'navigate_ab',
        mode: 'walk',
        startPoint: { lat: 41.3874, lng: 2.1686 },
        endPoint: { lat: 41.4036, lng: 2.1744 }, // ~1.9 km
      }),
    ).toBeNull();

    expect(
      validatePlanRequest({
        requestType: 'navigate_ab',
        mode: 'bike',
        startPoint: { lat: 41.3874, lng: 2.1686 },
        endPoint: { lat: 41.6, lng: 2.3 }, // > 25 km
      }),
    ).toMatch(/too far/i);
  });

  it('accepts multi-waypoint navigate_ab (3+ points) and rejects >16 km total span', () => {
    expect(
      validatePlanRequest({
        requestType: 'navigate_ab',
        mode: 'walk',
        waypoints: [
          { lat: 41.3874, lng: 2.1686 },
          { lat: 41.392, lng: 2.171 },
          { lat: 41.397, lng: 2.174 },
        ],
      }),
    ).toBeNull();

    expect(
      validatePlanRequest({
        requestType: 'navigate_ab',
        mode: 'walk',
        waypoints: [
          { lat: 41.3874, lng: 2.1686 },
          { lat: 41.48, lng: 2.1686 }, // ~10.3 km
          { lat: 41.58, lng: 2.1686 }, // ~11.1 km -> total ~21.4 km > 16 km
        ],
      }),
    ).toMatch(/too far/i);

    expect(
      validatePlanRequest({
        requestType: 'navigate_ab',
        mode: 'walk',
        waypoints: [{ lat: 41.3874, lng: 2.1686 }],
      }),
    ).toMatch(/between 2 and 12/i);
  });

  it('rejects polygon draw area when diagonal exceeds 4.5 km', () => {
    expect(
      validatePlanRequest({
        requestType: 'polygon',
        mode: 'walk',
        polygon: [
          { lat: 41.385, lng: 2.165 },
          { lat: 41.385, lng: 2.175 },
          { lat: 41.392, lng: 2.175 },
          { lat: 41.392, lng: 2.165 },
        ],
      }),
    ).toBeNull();

    expect(
      validatePlanRequest({
        requestType: 'polygon',
        mode: 'walk',
        polygon: [
          { lat: 41.35, lng: 2.1 },
          { lat: 41.35, lng: 2.22 },
          { lat: 41.45, lng: 2.22 },
          { lat: 41.45, lng: 2.1 },
        ],
      }),
    ).toMatch(/too wide/i);
  });
});

describe('multi-waypoint navigate_ab & footway fallback', () => {
  // Simple connected grid:
  // 1 (41.387, 2.168) -- 2 (41.388, 2.168) -- 3 (41.389, 2.168)
  // |                    |                    |
  // 4 (41.387, 2.169) -- 5 (41.388, 2.169) -- 6 (41.389, 2.169)
  const gridGraph = {
    elements: [
      { type: 'node', id: 1, lat: 41.387, lon: 2.168 },
      { type: 'node', id: 2, lat: 41.388, lon: 2.168 },
      { type: 'node', id: 3, lat: 41.389, lon: 2.168 },
      { type: 'node', id: 4, lat: 41.387, lon: 2.169 },
      { type: 'node', id: 5, lat: 41.388, lon: 2.169 },
      { type: 'node', id: 6, lat: 41.389, lon: 2.169 },
      { type: 'way', id: 10, nodes: [1, 2, 3], tags: { highway: 'residential' } },
      { type: 'way', id: 11, nodes: [4, 5, 6], tags: { highway: 'residential' } },
      { type: 'way', id: 12, nodes: [1, 4], tags: { highway: 'residential' } },
      { type: 'way', id: 13, nodes: [2, 5], tags: { highway: 'residential' } },
      { type: 'way', id: 14, nodes: [3, 6], tags: { highway: 'residential' } },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('stitches A -> B -> C cleanly without duplicate junction points', () => {
    const res = solveMultiWaypointNavigate({
      waypoints: [
        { lat: 41.387, lng: 2.168 }, // A (node 1)
        { lat: 41.388, lng: 2.168 }, // B (node 2)
        { lat: 41.389, lng: 2.169 }, // C (node 6)
      ],
      mode: 'walk',
      overpassData: gridGraph,
    });

    expect(res.type).toBe('success');
    expect(res.path).toBeDefined();
    expect(res.path!.length).toBeGreaterThanOrEqual(4);
    expect(res.distance).toBeGreaterThan(0.25);

    // Ensure no consecutive duplicate junction points
    for (let i = 1; i < res.path!.length; i++) {
      const a = res.path![i - 1];
      const b = res.path![i];
      const same = Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lng - b.lng) < 1e-6;
      expect(same).toBe(false);
    }
  });

  it('handlePlanRequest supports multi-waypoint navigate_ab end-to-end', async () => {
    vi.mocked(handleRoadsRequest).mockResolvedValue(
      new Response(JSON.stringify({ ...gridGraph, source: 'overture', release: '2026-11-18.0' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const req = new Request('https://www.rotas.cc/api/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'navigate_ab',
        mode: 'walk',
        waypoints: [
          { lat: 41.387, lng: 2.168 },
          { lat: 41.388, lng: 2.168 },
          { lat: 41.389, lng: 2.169 },
        ],
        activityPaths: [],
      }),
    });

    const res = await handlePlanRequest(req, {} as D1Database, {} as ExecutionContext);
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.path.length).toBeGreaterThanOrEqual(4);
    expect(json.distanceKm).toBeGreaterThan(0.25);
    expect(json.usedFootwayFallback).toBe(false);
    expect(handleRoadsRequest).toHaveBeenCalledTimes(1);
  });

  it('triggers automatic footway fallback when regular streets yield no route', async () => {
    // Disconnected streets on first call (includeFootways: false), connected graph on second call (includeFootways: true)
    const disconnectedGraph = {
      elements: [
        { type: 'node', id: 1, lat: 41.387, lon: 2.168 },
        { type: 'node', id: 2, lat: 41.3872, lon: 2.168 },
        { type: 'node', id: 3, lat: 41.389, lon: 2.169 },
        { type: 'node', id: 4, lat: 41.3892, lon: 2.169 },
        { type: 'way', id: 10, nodes: [1, 2], tags: { highway: 'residential' } },
        { type: 'way', id: 11, nodes: [3, 4], tags: { highway: 'residential' } },
        { type: 'way', id: 12, nodes: [1, 2], tags: { highway: 'residential' } },
        { type: 'way', id: 13, nodes: [3, 4], tags: { highway: 'residential' } },
      ],
    };

    const seenIncludeFootways: boolean[] = [];
    vi.mocked(handleRoadsRequest).mockImplementation(async (roadReq) => {
      const parsed = (await roadReq.json()) as { includeFootways?: boolean };
      seenIncludeFootways.push(Boolean(parsed.includeFootways));
      const payload = parsed.includeFootways ? gridGraph : disconnectedGraph;
      return new Response(
        JSON.stringify({ ...payload, source: 'overture', release: '2026-11-18.0' }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    });

    vi.mocked(handleOverpassRequest).mockResolvedValue(
      new Response(JSON.stringify({ elements: [] }), { status: 200 }),
    );

    const req = new Request('https://www.rotas.cc/api/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'navigate_ab',
        mode: 'walk',
        startPoint: { lat: 41.387, lng: 2.168 },
        endPoint: { lat: 41.389, lng: 2.169 },
        activityPaths: [],
      }),
    });

    const res = await handlePlanRequest(req, {} as D1Database, {} as ExecutionContext);
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.usedFootwayFallback).toBe(true);
    expect(json.path.length).toBeGreaterThanOrEqual(2);
    expect(seenIncludeFootways).toEqual([false, true]);
  });
});
