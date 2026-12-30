#!/usr/bin/env node
/**
 * Local Strava Activities Backup Tool
 *
 * Downloads all activities into `.backups/strava/` (gitignored) in both:
 *  - `raw-activities.json` (original Strava API payload)
 *  - `rotas-activities.json` (Rotas LocalActivity[] format with decoded GeoJSON [lng, lat] coords)
 *
 * Usage:
 *   STRAVA_ACCESS_TOKEN=<token> pnpm run strava:backup
 *   pnpm run strava:backup -- --from-d1   (uses connected Strava token stored in remote D1 `rotas-db`)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const OUT_DIR = path.resolve(process.cwd(), '.backups', 'strava');
const PER_PAGE = 200;

function decodePolyline(encoded) {
  const coords = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lng / 1e5, lat / 1e5]);
  }
  return coords;
}

function mapSport(sportType) {
  const s = String(sportType || '').toLowerCase();
  if (s.includes('ride') || s.includes('bike') || s.includes('cycl')) return 'bike';
  if (s.includes('run')) return 'run';
  return 'walk';
}

function getTokenFromArgsOrEnv() {
  const arg = process.argv.find((a) => a.startsWith('--token='));
  if (arg) return arg.slice('--token='.length).trim();
  if (process.env.STRAVA_ACCESS_TOKEN) return process.env.STRAVA_ACCESS_TOKEN.trim();
  return null;
}

function getTokenFromRemoteD1() {
  const out = execFileSync(
    'npx',
    [
      'wrangler',
      'd1',
      'execute',
      'rotas-db',
      '--remote',
      '--json',
      '--command',
      'SELECT access_token FROM strava_connections ORDER BY updated_at DESC LIMIT 1',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const parsed = JSON.parse(out);
  const row = parsed?.[0]?.results?.[0];
  return row?.access_token || null;
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const useD1 = process.argv.includes('--from-d1');
  let token = getTokenFromArgsOrEnv();
  if (!token && useD1) {
    console.log('[strava:backup] Reading access token from remote D1 strava_connections...');
    token = getTokenFromRemoteD1();
  }
  if (!token) {
    console.error(
      'Missing Strava access token. Pass STRAVA_ACCESS_TOKEN=<token> or --from-d1 (after connecting Strava in the app).',
    );
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const allRaw = [];
  let page = 1;

  while (true) {
    const res = await fetch(
      `https://www.strava.com/api/v3/athlete/activities?page=${page}&per_page=${PER_PAGE}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );

    const usage = res.headers.get('X-ReadRateLimit-Usage');
    const limit = res.headers.get('X-ReadRateLimit-Limit');

    if (res.status === 401) {
      const body = await res.text();
      console.error(
        `[strava:backup] 401 Unauthorized (token may lack activity:read_all scope or be expired): ${body}`,
      );
      process.exit(2);
    }
    if (res.status === 429) {
      console.warn('[strava:backup] Rate limited (429). Saving progress and waiting 60s...');
      await sleep(60_000);
      continue;
    }
    if (!res.ok) {
      console.error(`[strava:backup] Strava API error ${res.status}: ${await res.text()}`);
      process.exit(1);
    }

    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) {
      break;
    }
    allRaw.push(...batch);
    console.log(
      `[strava:backup] Page ${page}: fetched ${batch.length} activities (total=${allRaw.length}, readRate=${usage || '?'}/${limit || '?'})`,
    );

    if (batch.length < PER_PAGE) break;
    page += 1;

    // Gentle pacing so we never spike Strava's 100 reads / 15 min window
    if (usage) {
      const [shortUsed] = usage.split(',').map(Number);
      if (Number.isFinite(shortUsed) && shortUsed >= 90) {
        console.warn('[strava:backup] Approaching 15-min read limit (90/100); pausing 60s...');
        await sleep(60_000);
      }
    }
    await sleep(300);
  }

  const rotasActivities = allRaw
    .filter((a) => a.map?.summary_polyline && a.map.summary_polyline.length >= 2)
    .map((a) => ({
      id: `strava-${a.id}`,
      name: a.name || `Strava ${a.id}`,
      sport: mapSport(a.sport_type || a.type),
      importedAt: a.start_date || new Date().toISOString(),
      coordinates: decodePolyline(a.map.summary_polyline),
    }))
    .filter((a) => a.coordinates.length >= 2);

  const rawPath = path.join(OUT_DIR, 'raw-activities.json');
  const rotasPath = path.join(OUT_DIR, 'rotas-activities.json');
  fs.writeFileSync(rawPath, JSON.stringify(allRaw, null, 2));
  fs.writeFileSync(rotasPath, JSON.stringify(rotasActivities, null, 2));

  console.log(
    `[strava:backup] Done! Saved ${allRaw.length} raw activities (${rotasActivities.length} with GPS polylines) to:\n  - ${rawPath}\n  - ${rotasPath}`,
  );
}

main().catch((err) => {
  console.error('[strava:backup] Fatal error:', err);
  process.exit(1);
});
