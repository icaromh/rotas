import { describe, expect, it } from 'vitest';
import { computeLiveNavStatus, formatCueDistance } from '../src/utils/liveNavigation';

describe('liveNavigation', () => {
  // L-shaped route going North then East (90° Right Turn at node 1)
  const route = [
    { lat: 41.390, lng: 2.170 },
    { lat: 41.391, lng: 2.170 }, // ~111m North
    { lat: 41.391, lng: 2.172 }, // ~167m East
  ];

  it('identifies the upcoming right turn and remaining distance', () => {
    const status = computeLiveNavStatus({ lat: 41.390, lng: 2.170 }, route);
    expect(status).not.toBeNull();
    expect(status!.isOffRoute).toBe(false);
    expect(status!.remainingKm).toBeGreaterThan(0.25);
    expect(status!.nextCue).not.toBeNull();
    expect(status!.nextCue!.name.toLowerCase()).toContain('right');
    expect(status!.nextCue!.distanceMeters).toBeGreaterThan(90);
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
});
