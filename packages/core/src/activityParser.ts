import { gunzipSync, unzipSync } from 'fflate';

/**
 * Generates a unique activity ID safely across Web, Node, and React Native Hermes
 * (where global `crypto` / `crypto.randomUUID` may not exist).
 */
function generateActivityId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (typeof g.crypto?.randomUUID === 'function') {
    return g.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface LocalActivity {
  id: string;
  name: string;
  /** GeoJSON order: [lng, lat][] */
  coordinates: [number, number][];
  importedAt: string;
  sport?: string;
  syncStatus?: 'synced' | 'pending';
}

export interface ActivityFeatureCollection {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    geometry: {
      type: 'LineString';
      coordinates: [number, number][];
    };
    properties: {
      id: string;
      name: string;
    };
  }[];
}

const MAX_POINTS_PER_ACTIVITY = 600;

/**
 * Evenly downsamples a coordinate array while preserving the first and last points.
 */
export function simplifyCoordinates(
  coords: [number, number][],
  maxPoints = MAX_POINTS_PER_ACTIVITY,
): [number, number][] {
  if (coords.length <= maxPoints) return coords;
  const result: [number, number][] = [coords[0]];
  const step = (coords.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    result.push(coords[Math.round(i * step)]);
  }
  result.push(coords[coords.length - 1]);
  return result;
}

function parseValidIsoTimestamp(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

function extractGpxTimestamp(xmlText: string): string {
  const metadataBlock = xmlText.match(/<metadata\b[^>]*>([\s\S]*?)<\/metadata>/i)?.[1];
  const metadataTime = metadataBlock?.match(/<time[^>]*>([^<]+)<\/time>/i)?.[1];
  const fromMetadata = parseValidIsoTimestamp(metadataTime);
  if (fromMetadata) return fromMetadata;

  const trkptTime = xmlText.match(/<trkpt\b[^>]*>[\s\S]*?<time[^>]*>([^<]+)<\/time>/i)?.[1];
  const fromTrkpt = parseValidIsoTimestamp(trkptTime);
  if (fromTrkpt) return fromTrkpt;

  const anyTime = xmlText.match(/<time[^>]*>([^<]+)<\/time>/i)?.[1];
  const fromAny = parseValidIsoTimestamp(anyTime);
  if (fromAny) return fromAny;

  return new Date().toISOString();
}

function extractTcxTimestamp(xmlText: string): string {
  const idTime = xmlText.match(/<Id[^>]*>([^<]+)<\/Id>/i)?.[1];
  const fromId = parseValidIsoTimestamp(idTime);
  if (fromId) return fromId;

  const trackTime = xmlText.match(/<Time[^>]*>([^<]+)<\/Time>/i)?.[1];
  const fromTrack = parseValidIsoTimestamp(trackTime);
  if (fromTrack) return fromTrack;

  return new Date().toISOString();
}

function normalizeImportedSport(
  rawType?: string | null,
  fallbackName?: string,
): 'bike' | 'run' | 'walk' {
  const t = (rawType || '').trim().toLowerCase();
  if (
    t === '1' ||
    t.includes('cycl') ||
    t.includes('bik') ||
    t.includes('ride') ||
    t.includes('mtb') ||
    t.includes('gravel') ||
    t.includes('pedal')
  ) {
    return 'bike';
  }
  if (t === '9' || t.includes('run') || t.includes('jog') || t.includes('corrid')) {
    return 'run';
  }
  if (t === '10' || t.includes('walk') || t.includes('hik') || t.includes('caminh')) {
    return 'walk';
  }
  const n = (fallbackName || '').toLowerCase();
  if (/\b(ride|bike|biking|cycling|mtb|gravel|pedal|bici)\b/.test(n)) return 'bike';
  if (/\b(run|running|jog|corrida)\b/.test(n)) return 'run';
  return 'walk';
}

/**
 * Parses a GPX XML string into a LocalActivity (or null if < 2 points).
 */
export function parseGpx(xmlText: string, fallbackName: string): LocalActivity | null {
  const nameMatch = xmlText.match(/<name[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/name>/i);
  const name = (nameMatch?.[1]?.trim() || fallbackName).replace(/\.gpx(\.gz)?$/i, '');

  const coords: [number, number][] = [];
  const ptRegex = /<(?:trkpt|rtept)\b[^>]*>/gi;
  let match: RegExpExecArray | null;

  while ((match = ptRegex.exec(xmlText)) !== null) {
    const tag = match[0];
    const latMatch = tag.match(/\blat=["']([^"']+)["']/i);
    const lonMatch = tag.match(/\blon=["']([^"']+)["']/i);
    if (latMatch && lonMatch) {
      const lat = Number(latMatch[1]);
      const lng = Number(lonMatch[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        coords.push([lng, lat]);
      }
    }
  }

  if (coords.length < 2) return null;

  const typeMatch = xmlText.match(/<type[^>]*>([\s\S]*?)<\/type>/i);
  const sport = normalizeImportedSport(typeMatch?.[1], name);

  return {
    id: generateActivityId(),
    name,
    sport,
    coordinates: simplifyCoordinates(coords),
    importedAt: extractGpxTimestamp(xmlText),
  };
}

/**
 * Parses a TCX XML string into a LocalActivity (or null if < 2 points).
 */
export function parseTcx(xmlText: string, fallbackName: string): LocalActivity | null {
  const nameMatch =
    xmlText.match(/<Notes[^>]*>([\s\S]*?)<\/Notes>/i) ||
    xmlText.match(/<Id[^>]*>([\s\S]*?)<\/Id>/i);
  const name = (nameMatch?.[1]?.trim() || fallbackName).replace(/\.tcx(\.gz)?$/i, '');

  const coords: [number, number][] = [];
  const posRegex =
    /<Position[^>]*>[\s\S]*?<LatitudeDegrees[^>]*>([^<]+)<\/LatitudeDegrees>[\s\S]*?<LongitudeDegrees[^>]*>([^<]+)<\/LongitudeDegrees>[\s\S]*?<\/Position>/gi;
  let match: RegExpExecArray | null;

  while ((match = posRegex.exec(xmlText)) !== null) {
    const lat = Number(match[1].trim());
    const lng = Number(match[2].trim());
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      coords.push([lng, lat]);
    }
  }

  if (coords.length < 2) return null;

  const sportAttrMatch = xmlText.match(/<Activity\b[^>]*\bSport=["']([^"']+)["']/i);
  const sport = normalizeImportedSport(sportAttrMatch?.[1], name);

  return {
    id: generateActivityId(),
    name,
    sport,
    coordinates: simplifyCoordinates(coords),
    importedAt: extractTcxTimestamp(xmlText),
  };
}

/**
 * Parses a GeoJSON FeatureCollection, Feature, or LineString/MultiLineString into LocalActivities.
 */
export function parseGeoJson(jsonText: string, fallbackName: string): LocalActivity[] {
  const parsed = JSON.parse(jsonText);
  const activities: LocalActivity[] = [];
  const now = new Date().toISOString();

  const extractGeometry = (geometry: any, name: string) => {
    if (!geometry) return;
    if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
      const coords = geometry.coordinates
        .filter(
          (c: any) =>
            Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]),
        )
        .map((c: any) => [Number(c[0]), Number(c[1])] as [number, number]);
      if (coords.length >= 2) {
        activities.push({
          id: generateActivityId(),
          name,
          coordinates: simplifyCoordinates(coords),
          importedAt: now,
        });
      }
    } else if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
      geometry.coordinates.forEach((line: any, idx: number) => {
        extractGeometry({ type: 'LineString', coordinates: line }, `${name} #${idx + 1}`);
      });
    }
  };

  if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
    parsed.features.forEach((feature: any, idx: number) => {
      const name = feature?.properties?.name || `${fallbackName} #${idx + 1}`;
      extractGeometry(feature?.geometry, name);
    });
  } else if (parsed.type === 'Feature') {
    extractGeometry(parsed.geometry, parsed?.properties?.name || fallbackName);
  } else {
    extractGeometry(parsed, fallbackName);
  }

  return activities;
}

const decoder = new TextDecoder();

/**
 * Parses a single binary payload by filename (.gpx, .gpx.gz, .tcx, .tcx.gz, .geojson, .json, .zip).
 */
export function parseActivityBytes(bytes: Uint8Array, fileName: string): LocalActivity[] {
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.zip')) {
    const entries = unzipSync(bytes);
    const results: LocalActivity[] = [];
    for (const [entryPath, entryBytes] of Object.entries(entries)) {
      const baseName = entryPath.split('/').pop() || entryPath;
      if (baseName.startsWith('.') || entryPath.includes('__MACOSX')) continue;
      if (
        baseName.toLowerCase().endsWith('.gpx') ||
        baseName.toLowerCase().endsWith('.gpx.gz') ||
        baseName.toLowerCase().endsWith('.tcx') ||
        baseName.toLowerCase().endsWith('.tcx.gz') ||
        baseName.toLowerCase().endsWith('.geojson')
      ) {
        try {
          results.push(...parseActivityBytes(entryBytes, baseName));
        } catch {
          // Skip malformed entries inside bulk export archives
        }
      }
    }
    return results;
  }

  const rawBytes = lower.endsWith('.gz') ? gunzipSync(bytes) : bytes;
  const unwrappedName = lower.endsWith('.gz') ? fileName.slice(0, -3) : fileName;
  const unwrappedLower = unwrappedName.toLowerCase();
  const text = decoder.decode(rawBytes);

  if (unwrappedLower.endsWith('.gpx')) {
    const act = parseGpx(text, unwrappedName);
    return act ? [act] : [];
  }

  if (unwrappedLower.endsWith('.tcx')) {
    const act = parseTcx(text, unwrappedName);
    return act ? [act] : [];
  }

  if (unwrappedLower.endsWith('.geojson') || unwrappedLower.endsWith('.json')) {
    return parseGeoJson(text, unwrappedName);
  }

  return [];
}

/**
 * Parses one or more browser File objects into LocalActivities.
 */
export async function parseActivityFiles(
  files: ArrayLike<File> | File[],
): Promise<LocalActivity[]> {
  const results: LocalActivity[] = [];
  for (const file of Array.from(files as ArrayLike<File>)) {
    const buffer = await file.arrayBuffer();
    const parsed = parseActivityBytes(new Uint8Array(buffer), file.name);
    results.push(...parsed);
  }
  return results;
}

/**
 * Converts stored LocalActivities into a GeoJSON FeatureCollection for Leaflet.
 */
export function activitiesToFeatureCollection(
  activities: LocalActivity[],
): ActivityFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: activities.map((activity) => ({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: activity.coordinates,
      },
      properties: {
        id: activity.id,
        name: activity.name,
      },
    })),
  };
}
