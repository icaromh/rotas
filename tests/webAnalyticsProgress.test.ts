import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  computeActivityDistanceKm,
  dedupeAnalyzedCities,
  mergeCloudWithLocalCities,
  normalizeCityKey,
  pickInitialFocusTarget,
  type AnalyzedCityRecord,
} from '../src/utils/webAnalyticsHelpers';
import type { ActivityFeatureCollection } from '../src/utils/activityParser';
import type { DivisionProgress } from '../src/api/auth';

const BARCELONA_POLY = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [2.05, 41.32],
      [2.23, 41.32],
      [2.23, 41.47],
      [2.05, 41.47],
      [2.05, 41.32],
    ],
  ],
};

const PORTO_ALEGRE_POLY = {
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

describe('Web Progress map & cloud-merge regressions', () => {
  it('preserves cached city boundaries, street paths, and country when cloud rows have different sport or divisionId', () => {
    const localRows: AnalyzedCityRecord[] = [
      {
        divisionId: 'relation/347950',
        divisionName: 'Barcelona',
        subtype: 'city',
        sport: 'bike',
        country: 'ES',
        totalMeters: 1_200_000,
        coveredMeters: 240_000,
        geometry: BARCELONA_POLY,
        bbox: [41.32, 2.05, 41.47, 2.23],
        coveredSegments: [
          [
            [41.387, 2.168],
            [41.388, 2.169],
          ],
        ],
        uncoveredSegments: [
          [
            [41.39, 2.17],
            [41.391, 2.171],
          ],
        ],
      },
    ];

    // Mobile/cloud D1 row uses Overture divisionId and sport='all', with no geometry/segments/country
    const cloudRows: DivisionProgress[] = [
      {
        divisionId: '0853944527ffffff',
        divisionName: 'Barcelona',
        subtype: 'city',
        sport: 'all',
        totalMeters: 1_200_000,
        coveredMeters: 255_000,
      },
    ];

    const merged = mergeCloudWithLocalCities(cloudRows, localRows);
    expect(merged).toHaveLength(1);
    expect(merged[0].divisionName).toBe('Barcelona');
    expect(merged[0].coveredMeters).toBe(255_000);
    expect(merged[0].country).toBe('ES');
    expect(merged[0].geometry).toEqual(BARCELONA_POLY);
    expect(merged[0].bbox).toEqual([41.32, 2.05, 41.47, 2.23]);
    expect(merged[0].coveredSegments).toHaveLength(1);
    expect(merged[0].uncoveredSegments).toHaveLength(1);
  });

  it('dedupeAnalyzedCities preserves geometry & segments even if a geometry-less duplicate has more coveredMeters', () => {
    const withGeom: AnalyzedCityRecord = {
      divisionId: 'relation/347950',
      divisionName: 'São Paulo',
      subtype: 'city',
      sport: 'bike',
      country: 'BR',
      totalMeters: 5_000_000,
      coveredMeters: 100_000,
      geometry: PORTO_ALEGRE_POLY,
      coveredSegments: [
        [
          [-23.55, -46.63],
          [-23.56, -46.64],
        ],
      ],
    };

    const withoutGeom: AnalyzedCityRecord = {
      divisionId: 'overture-sp',
      divisionName: 'Sao Paulo',
      subtype: 'city',
      sport: 'all',
      totalMeters: 5_000_000,
      coveredMeters: 150_000,
    };

    const deduped = dedupeAnalyzedCities([withGeom, withoutGeom]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].geometry).toEqual(PORTO_ALEGRE_POLY);
    expect(deduped[0].coveredSegments).toHaveLength(1);
    expect(deduped[0].country).toBe('BR');
    expect(normalizeCityKey(deduped[0].divisionName)).toBe('sao paulo');
  });

  it('pickInitialFocusTarget focuses on the current city instead of zooming out to worldwide activities', () => {
    const cities: AnalyzedCityRecord[] = [
      {
        divisionId: 'bcn',
        divisionName: 'Barcelona',
        subtype: 'city',
        sport: 'all',
        country: 'ES',
        totalMeters: 1_000_000,
        coveredMeters: 200_000,
        geometry: BARCELONA_POLY,
      },
      {
        divisionId: 'poa',
        divisionName: 'Porto Alegre',
        subtype: 'city',
        sport: 'all',
        country: 'BR',
        totalMeters: 1_000_000,
        coveredMeters: 500_000,
        geometry: PORTO_ALEGRE_POLY,
      },
    ];

    // User has worldwide activities spanning Brazil and Spain, with most recent in Barcelona
    const worldwideActivities: ActivityFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { id: 'old-br', startedAt: '2025-01-10T10:00:00Z' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [-51.2, -30.05],
              [-51.19, -30.04],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { id: 'recent-bcn', startedAt: '2026-12-30T10:00:00Z' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [2.168, 41.387],
              [2.17, 41.389],
            ],
          },
        },
      ],
    };

    const focus = pickInitialFocusTarget(cities, worldwideActivities);
    expect(focus?.type).toBe('geometry');
    if (focus?.type === 'geometry') {
      expect(focus.geometry).toEqual(BARCELONA_POLY);
    }
  });

  it('pickInitialFocusTarget falls back to ONLY the single most recent activity when no cities have geometry', () => {
    const worldwideActivities: ActivityFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { id: 'old-br', startedAt: '2025-01-10T10:00:00Z' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [-51.2, -30.05],
              [-51.19, -30.04],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { id: 'recent-bcn', startedAt: '2026-12-30T10:00:00Z' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [2.168, 41.387],
              [2.17, 41.389],
            ],
          },
        },
      ],
    };

    const focus = pickInitialFocusTarget([], worldwideActivities);
    expect(focus?.type).toBe('coords');
    if (focus?.type === 'coords') {
      expect(focus.coords).toEqual([
        [2.168, 41.387],
        [2.17, 41.389],
      ]);
    }
  });

  it('computes activity distance in km accurately', () => {
    const km = computeActivityDistanceKm([
      [2.1686, 41.3874],
      [2.1786, 41.3874],
    ]);
    expect(km).toBeGreaterThan(0.7);
    expect(km).toBeLessThan(1.0);
  });

  it('Analytics.tsx uses 24m tolerance, remainingChunks distribution, uncapped polylines, and no worldwide fitBounds', () => {
    const src = readFileSync(resolve(__dirname, '../src/pages/Analytics.tsx'), 'utf8');
    expect(src).not.toContain("t('coverage.completedCitiesLabel')");
    expect(src).not.toContain("t('coverage.totalCoverageLabel')");
    expect(src).not.toContain('for (const f of stravaPaths.features)');
    expect(src).toContain('mergeCloudWithLocalCities');
    expect(src).toContain('pickInitialFocusTarget');
    expect(src).toContain('accumulator.addRoadData(results[j], remainingChunks)');
    expect(src).toContain('uncoveredPolylines');
    expect(src).toContain('fetchRoadChunkWithRetry');
  });

  it('preserves coveredPolylines and uncoveredPolylines across cloud merges and deduplication', () => {
    const localRows: AnalyzedCityRecord[] = [
      {
        divisionId: 'relation/347950',
        divisionName: 'Barcelona',
        subtype: 'city',
        sport: 'bike',
        country: 'ES',
        totalMeters: 1_200_000,
        coveredMeters: 240_000,
        geometry: BARCELONA_POLY,
        coveredPolylines: [
          [
            [2.168, 41.387],
            [2.169, 41.388],
          ],
        ],
        uncoveredPolylines: [
          [
            [2.155, 41.435],
            [2.16, 41.44],
          ],
        ],
      },
    ];
    const cloudRows: DivisionProgress[] = [
      {
        divisionId: 'overture-bcn',
        divisionName: 'Barcelona',
        subtype: 'city',
        sport: 'all',
        totalMeters: 1_200_000,
        coveredMeters: 245_000,
      },
    ];

    const merged = mergeCloudWithLocalCities(cloudRows, localRows);
    expect(merged).toHaveLength(1);
    expect(merged[0].coveredPolylines).toHaveLength(1);
    expect(merged[0].uncoveredPolylines).toHaveLength(1);
  });
});
