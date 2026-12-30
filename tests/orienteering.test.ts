import { describe, it, expect } from 'vitest';
import { CustomMultiGraph, type BaseEdge } from '../src/workers/optimizer.worker';
import { solveArcOrienteering } from '../src/workers/orienteering';

describe('solveArcOrienteering (Phase 3 Gap-Fill)', () => {
  it('generates a closed loop within budget that prioritizes uncompleted streets', () => {
    // 2x2 grid of 400m blocks
    const nodes = new Map<number, any>([
      [1, { lat: 41.387, lon: 2.168 }],
      [2, { lat: 41.3906, lon: 2.168 }], // ~400m N
      [3, { lat: 41.3906, lon: 2.1728 }], // ~400m E
      [4, { lat: 41.387, lon: 2.1728 }], // ~400m S
      [5, { lat: 41.387, lon: 2.1776 }], // another block E (uncompleted)
      [6, { lat: 41.3906, lon: 2.1776 }],
    ]);

    const edges: BaseEdge[] = [
      // Left block: already completed
      { id: 'e1', u: '1', v: '2', dist: 400, isOneway: false, isTarget: true, isCompleted: true },
      { id: 'e2', u: '2', v: '3', dist: 400, isOneway: false, isTarget: true, isCompleted: true },
      { id: 'e3', u: '3', v: '4', dist: 400, isOneway: false, isTarget: true, isCompleted: false },
      { id: 'e4', u: '4', v: '1', dist: 400, isOneway: false, isTarget: true, isCompleted: false },
      // Right block: uncompleted
      { id: 'e5', u: '4', v: '5', dist: 400, isOneway: false, isTarget: true, isCompleted: false },
      { id: 'e6', u: '5', v: '6', dist: 400, isOneway: false, isTarget: true, isCompleted: false },
      { id: 'e7', u: '6', v: '3', dist: 400, isOneway: false, isTarget: true, isCompleted: false },
    ];

    const scc = new CustomMultiGraph();
    for (const e of edges) {
      scc.addNode(e.u, nodes.get(Number(e.u)));
      scc.addNode(e.v, nodes.get(Number(e.v)));
      scc.addDirectedEdge(e.u, e.v, { distance: e.dist, id: e.id });
      scc.addDirectedEdge(e.v, e.u, { distance: e.dist, id: e.id });
    }

    const res = solveArcOrienteering(
      nodes,
      scc,
      edges,
      { lat: 41.387, lng: 2.168 },
      2500, // 2.5 km budget
      'walk',
    );

    expect(res.path.length).toBeGreaterThan(2);
    // Closed loop: starts and ends at start node
    expect(res.path[0]).toEqual(res.path[res.path.length - 1]);
    // Respects distance budget (with small return tolerance)
    expect(res.totalDistanceMeters).toBeLessThanOrEqual(2700);
    // Prioritizes uncompleted streets
    expect(res.newDistanceMeters).toBeGreaterThan(1000);
  });

  it('supports open-path mode (closeLoop=false) without forcing a return to start', () => {
    const nodes = new Map<number, any>([
      [1, { lat: 41.387, lon: 2.168 }],
      [2, { lat: 41.3906, lon: 2.168 }],
      [3, { lat: 41.3942, lon: 2.168 }],
      [4, { lat: 41.3978, lon: 2.168 }],
    ]);
    const edges: BaseEdge[] = [
      { id: 'e1', u: '1', v: '2', dist: 400, isOneway: false, isTarget: true, isCompleted: false },
      { id: 'e2', u: '2', v: '3', dist: 400, isOneway: false, isTarget: true, isCompleted: false },
      { id: 'e3', u: '3', v: '4', dist: 400, isOneway: false, isTarget: true, isCompleted: false },
    ];
    const scc = new CustomMultiGraph();
    for (const e of edges) {
      scc.addNode(e.u, nodes.get(Number(e.u)));
      scc.addNode(e.v, nodes.get(Number(e.v)));
      scc.addDirectedEdge(e.u, e.v, { distance: e.dist, id: e.id });
      scc.addDirectedEdge(e.v, e.u, { distance: e.dist, id: e.id });
    }

    const res = solveArcOrienteering(
      nodes,
      scc,
      edges,
      { lat: 41.387, lng: 2.168 },
      1250,
      'walk',
      false,
    );
    expect(res.path.length).toBeGreaterThan(2);
    expect(res.newDistanceMeters).toBe(1200);
    expect(res.totalDistanceMeters).toBe(1200);
    expect(res.path[0]).not.toEqual(res.path[res.path.length - 1]);
  });
});
