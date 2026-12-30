import { describe, expect, it } from 'vitest';
import { computeLiveNavStatus, formatCueDistance } from '../src/utils/liveNavigation';
import { mergeCloudAndPendingActivities } from '../src/utils/activityStorage';

describe('liveNavigation', () => {
  // L-shaped route going North then East (90° Right Turn at node 1)
  const route = [
    { lat: 41.39, lng: 2.17 },
    { lat: 41.391, lng: 2.17 }, // ~111m North
    { lat: 41.391, lng: 2.172 }, // ~167m East
  ];

  it('identifies the upcoming right turn, following finish cue, and remaining distance', () => {
    const status = computeLiveNavStatus({ lat: 41.39, lng: 2.17 }, route);
    expect(status).not.toBeNull();
    expect(status!.isOffRoute).toBe(false);
    expect(status!.snappedIdx).toBe(0);
    expect(status!.remainingKm).toBeGreaterThan(0.25);
    expect(status!.nextCue).not.toBeNull();
    expect(status!.nextCue!.name.toLowerCase()).toContain('right');
    expect(status!.nextCue!.distanceMeters).toBeGreaterThan(90);
    expect(status!.followingCue?.type).toBe('Finish');
  });

  it('uses monotonic snapping so closed loops do not jump prematurely to the finish', () => {
    // Closed square loop where Start == Finish at (41.390, 2.170)
    const loop = [
      { lat: 41.39, lng: 2.17 },
      { lat: 41.392, lng: 2.17 },
      { lat: 41.392, lng: 2.173 },
      { lat: 41.39, lng: 2.173 },
      { lat: 41.39, lng: 2.17 },
    ];

    // At the start of the loop (with lastProgressIdx = 0), must snap to index 0, NOT index 4
    const status = computeLiveNavStatus({ lat: 41.3901, lng: 2.17 }, loop, undefined, 0);
    expect(status).not.toBeNull();
    expect(status!.snappedIdx).toBe(0);
    expect(status!.remainingKm).toBeGreaterThan(0.8);
  });

  it('flags off-route when GPS is far from the polyline', () => {
    const status = computeLiveNavStatus({ lat: 41.395, lng: 2.175 }, route);
    expect(status).not.toBeNull();
    expect(status!.isOffRoute).toBe(true);
    expect(status!.distanceToRouteMeters).toBeGreaterThan(100);
  });

  it('formats cue distances cleanly in meters and kilometers', () => {
    expect(formatCueDistance(42)).toBe('40 m');
    expect(formatCueDistance(1250)).toBe('1.3 km');
  });

  it('merges cloud activities with unsynced offline pending activities without duplicates', () => {
    const cloud = [
      {
        id: 'a1',
        name: 'Cloud Walk',
        coordinates: [[2.17, 41.39]] as [number, number][],
        importedAt: '2026-12-25',
      },
    ];
    const pending = [
      {
        id: 'a1',
        name: 'Cloud Walk',
        coordinates: [[2.17, 41.39]] as [number, number][],
        importedAt: '2026-12-25',
        syncStatus: 'pending' as const,
      },
      {
        id: 'live-2',
        name: 'Offline Walk',
        coordinates: [[2.18, 41.4]] as [number, number][],
        importedAt: '2026-12-26',
        syncStatus: 'pending' as const,
      },
    ];
    const merged = mergeCloudAndPendingActivities(cloud, pending);
    expect(merged.map((a) => a.id)).toEqual(['live-2', 'a1']);
  });
});
