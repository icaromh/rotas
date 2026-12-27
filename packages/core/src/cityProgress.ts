const ISO2_COUNTRY_RE = /^[A-Z]{2}$/;

/**
 * Returns true only for valid 2-letter ISO-3166-1 alpha-2 country codes (e.g. "ES", "PT", "BR").
 * Rejects empty strings, undefined, "OTHER", or non-alphabetic placeholders.
 */
export function isValidCountryCode(code?: string | null): code is string {
  if (typeof code !== 'string') return false;
  return ISO2_COUNTRY_RE.test(code.trim().toUpperCase());
}

/**
 * Filters city-progress rows to ONLY genuine cities that belong to a recognized ISO-2 country.
 * Automatically hides legacy/unmatched sub-municipal rows (freguesias, comarcas, or rows with no country).
 */
export function filterValidCities<T extends { country?: string | null }>(rows: T[]): T[] {
  return rows.filter((r) => isValidCountryCode(r.country));
}

export interface CountryCityGroup<T> {
  code: string;
  label: string;
  flag: string;
  cities: T[];
}

/**
 * Groups validated cities strictly by ISO-2 country code. Never emits an "OTHER" / uncategorized bucket.
 */
export function groupCitiesByCountry<T extends { country?: string | null }>(
  rows: T[],
  getLabel: (code: string) => string,
  getFlag: (code: string) => string,
): CountryCityGroup<T>[] {
  const valid = filterValidCities(rows);
  const groups = new Map<string, CountryCityGroup<T>>();
  for (const city of valid) {
    const code = city.country!.trim().toUpperCase();
    const existing = groups.get(code);
    if (existing) {
      existing.cities.push(city);
    } else {
      groups.set(code, {
        code,
        label: getLabel(code),
        flag: getFlag(code),
        cities: [city],
      });
    }
  }
  return Array.from(groups.values()).sort((a, b) => b.cities.length - a.cities.length);
}
