import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const LOCALES = ['en-US', 'pt-BR', 'es-ES'] as const;
const LOCALE_DIRS = ['src/i18n/locales', 'packages/core/src/locales'] as const;
const SOURCE_DIRS = ['src', 'apps/mobile/app', 'apps/mobile/src'] as const;

function flattenKeys(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(out, flattenKeys(v as Record<string, unknown>, key));
    } else {
      out[key] = String(v ?? '');
    }
  }
  return out;
}

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkSourceFiles(full));
    } else if (
      (entry.endsWith('.ts') || entry.endsWith('.tsx')) &&
      !entry.endsWith('.test.ts') &&
      !entry.endsWith('.test.tsx') &&
      !entry.endsWith('.d.ts')
    ) {
      results.push(full);
    }
  }
  return results;
}

function extractPlaceholders(str: string): string[] {
  return [...str.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1]).sort();
}

function loadLocaleMap(dir: string, locale: string): Record<string, string> {
  const raw = readFileSync(resolve(process.cwd(), dir, `${locale}.json`), 'utf8');
  return flattenKeys(JSON.parse(raw) as Record<string, unknown>);
}

describe('i18n Localization Guardrails', () => {
  it('keeps en-US, pt-BR, and es-ES key sets identical in both web and core locales', () => {
    for (const dir of LOCALE_DIRS) {
      const enKeys = Object.keys(loadLocaleMap(dir, 'en-US')).sort();
      for (const loc of LOCALES) {
        if (loc === 'en-US') continue;
        const locKeys = Object.keys(loadLocaleMap(dir, loc)).sort();
        const missing = enKeys.filter((k) => !locKeys.includes(k));
        const extra = locKeys.filter((k) => !enKeys.includes(k));
        expect({ dir, loc, missing, extra }).toEqual({ dir, loc, missing: [], extra: [] });
      }
    }
  });

  it('keeps src/i18n/locales and packages/core/src/locales in sync', () => {
    for (const loc of LOCALES) {
      const web = loadLocaleMap('src/i18n/locales', loc);
      const core = loadLocaleMap('packages/core/src/locales', loc);
      expect(Object.keys(core).sort()).toEqual(Object.keys(web).sort());
    }
  });

  it('has no empty values and preserves {{placeholder}} variables across all locales', () => {
    for (const dir of LOCALE_DIRS) {
      const en = loadLocaleMap(dir, 'en-US');
      for (const loc of LOCALES) {
        const dict = loadLocaleMap(dir, loc);
        const emptyKeys = Object.entries(dict)
          .filter(([, v]) => v.trim().length === 0)
          .map(([k]) => k);
        expect({ dir, loc, emptyKeys }).toEqual({ dir, loc, emptyKeys: [] });

        if (loc !== 'en-US') {
          const placeholderMismatches: string[] = [];
          for (const [k, enVal] of Object.entries(en)) {
            const expected = extractPlaceholders(enVal);
            const actual = extractPlaceholders(dict[k] ?? '');
            if (expected.join(',') !== actual.join(',')) {
              placeholderMismatches.push(
                `${k}: en-US=[${expected.join(',')}] vs ${loc}=[${actual.join(',')}]`,
              );
            }
          }
          expect({ dir, loc, placeholderMismatches }).toEqual({
            dir,
            loc,
            placeholderMismatches: [],
          });
        }
      }
    }
  });

  it('verifies every static t("...") key used in web and mobile exists in all locales', () => {
    const webDicts = Object.fromEntries(
      LOCALES.map((loc) => [loc, loadLocaleMap('src/i18n/locales', loc)]),
    );
    const coreDicts = Object.fromEntries(
      LOCALES.map((loc) => [loc, loadLocaleMap('packages/core/src/locales', loc)]),
    );

    const missingUsages: string[] = [];
    for (const srcDir of SOURCE_DIRS) {
      const absDir = resolve(process.cwd(), srcDir);
      const isMobile = srcDir.startsWith('apps/mobile');
      const dicts = isMobile ? coreDicts : webDicts;

      for (const file of walkSourceFiles(absDir)) {
        const content = readFileSync(file, 'utf8');
        for (const match of content.matchAll(
          /(?:^|[^a-zA-Z0-9_])t\(\s*['"]([a-zA-Z0-9_.-]+)['"]/g,
        )) {
          const key = match[1];
          for (const loc of LOCALES) {
            if (dicts[loc][key] === undefined) {
              const rel = file.replace(`${process.cwd()}/`, '');
              missingUsages.push(`${loc}: missing "${key}" (referenced in ${rel})`);
            }
          }
        }
      }
    }

    expect(missingUsages).toEqual([]);
  });
});
