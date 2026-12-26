import { describe, it, expect } from 'vitest';
import { validatePlanRequest } from '../worker/planner';

describe('validatePlanRequest (20 km max path guard)', () => {
  it('accepts gap_fill up to 20 km and rejects > 20 km', () => {
    expect(
      validatePlanRequest({
        requestType: 'gap_fill',
        mode: 'walk',
        startPoint: { lat: 41.3874, lng: 2.1686 },
        targetDistanceKm: 12,
      })
    ).toBeNull();

    expect(
      validatePlanRequest({
        requestType: 'gap_fill',
        mode: 'bike',
        startPoint: { lat: 41.3874, lng: 2.1686 },
        targetDistanceKm: 20,
      })
    ).toBeNull();

    expect(
      validatePlanRequest({
        requestType: 'gap_fill',
        mode: 'bike',
        startPoint: { lat: 41.3874, lng: 2.1686 },
        targetDistanceKm: 25,
      })
    ).toMatch(/20 km/);
  });

  it('rejects navigate_ab when straight-line distance exceeds 16 km', () => {
    expect(
      validatePlanRequest({
        requestType: 'navigate_ab',
        mode: 'walk',
        startPoint: { lat: 41.3874, lng: 2.1686 },
        endPoint: { lat: 41.4036, lng: 2.1744 }, // ~1.9 km
      })
    ).toBeNull();

    expect(
      validatePlanRequest({
        requestType: 'navigate_ab',
        mode: 'bike',
        startPoint: { lat: 41.3874, lng: 2.1686 },
        endPoint: { lat: 41.6, lng: 2.3 }, // > 25 km
      })
    ).toMatch(/too far/i);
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
      })
    ).toBeNull();

    expect(
      validatePlanRequest({
        requestType: 'polygon',
        mode: 'walk',
        polygon: [
          { lat: 41.35, lng: 2.10 },
          { lat: 41.35, lng: 2.22 },
          { lat: 41.45, lng: 2.22 },
          { lat: 41.45, lng: 2.10 },
        ],
      })
    ).toMatch(/too wide/i);
  });
});
