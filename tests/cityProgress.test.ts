import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  filterValidCities,
  groupCitiesByCountry,
  isValidCountryCode,
} from '../packages/core/src/cityProgress';

describe('City Progress Country Grouping & No-Other Regression Guardrails', () => {
  it('validates only 2-letter ISO country codes', () => {
    expect(isValidCountryCode('ES')).toBe(true);
    expect(isValidCountryCode('pt')).toBe(true);
    expect(isValidCountryCode('BR')).toBe(true);
    expect(isValidCountryCode(undefined)).toBe(false);
    expect(isValidCountryCode(null)).toBe(false);
    expect(isValidCountryCode('')).toBe(false);
    expect(isValidCountryCode('OTHER')).toBe(false);
    expect(isValidCountryCode('Other')).toBe(false);
    expect(isValidCountryCode('12')).toBe(false);
  });

  it('hides rows without a valid ISO-2 country code and never creates an OTHER group', () => {
    const sample = [
      { divisionName: 'Barcelona', country: 'ES' },
      { divisionName: 'Badalona', country: 'es' },
      { divisionName: 'Lisboa', country: 'PT' },
      { divisionName: 'Porto Alegre', country: 'BR' },
      // Legacy / sub-municipal rows without a country code (e.g. old freguesias/comarcas from cloud)
      { divisionName: 'Barcelonès', country: undefined },
      { divisionName: 'Benfica', country: '' },
      { divisionName: 'Unknown Area', country: 'OTHER' },
    ];

    const filtered = filterValidCities(sample);
    expect(filtered.map((c) => c.divisionName)).toEqual([
      'Barcelona',
      'Badalona',
      'Lisboa',
      'Porto Alegre',
    ]);

    const groups = groupCitiesByCountry(
      sample,
      (code) => code,
      (code) => `[${code}]`,
    );
    expect(groups.map((g) => g.code)).toEqual(['ES', 'PT', 'BR']);
    expect(groups.some((g) => g.code === 'OTHER' || g.label.toLowerCase() === 'other')).toBe(false);
  });

  it('mobile analytics screen uses filterValidCities/groupCitiesByCountry and has no OTHER bucket', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'apps/mobile/app/(tabs)/analytics.tsx'),
      'utf8',
    );
    expect(src).toContain('filterValidCities');
    expect(src).toContain('groupCitiesByCountry');
    expect(src).not.toContain("'OTHER'");
    expect(src).not.toContain('"OTHER"');
  });

  it('does not truncate dense metro areas to 6 municipalities (keeps Sant Adrià de Besòs etc.)', () => {
    const runnerSrc = readFileSync(
      resolve(process.cwd(), 'apps/mobile/src/utils/cityCoverageRunner.ts'),
      'utf8',
    );
    const analyticsSrc = readFileSync(
      resolve(process.cwd(), 'apps/mobile/app/(tabs)/analytics.tsx'),
      'utf8',
    );
    expect(runnerSrc).not.toContain('visitedFeatures.slice(0, 6)');
    expect(analyticsSrc).not.toContain('visitedFeatures.slice(0, 6)');
    expect(runnerSrc).toContain('visitedFeatures.slice(0, 24)');
  });
});
