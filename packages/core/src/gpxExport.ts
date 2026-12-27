import type { Point } from './routeSharing';
import { haversineMeters } from './routeTimeline';

export interface GpxWaypoint {
  lat: number;
  lng: number;
  name: string;
  desc: string;
  sym: string;
  type: string;
}

const MIN_TURN_ANGLE_DEG = 40;
const MIN_WAYPOINT_SPACING_M = 25;

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function bearingDeg(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLon = (b.lng - a.lng) * rad;
  const y = Math.sin(dLon) * Math.cos(b.lat * rad);
  const x =
    Math.cos(a.lat * rad) * Math.sin(b.lat * rad) -
    Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Signed turn angle in (-180, 180]: positive = right turn, negative = left turn.
 */
function signedTurnDeg(b1: number, b2: number): number {
  let diff = ((b2 - b1 + 540) % 360) - 180;
  if (diff === -180) diff = 180;
  return diff;
}

/**
 * Extracts watch-friendly turn-by-turn `<wpt>` cues from a route polyline.
 */
export function extractTurnWaypoints(path: Point[]): GpxWaypoint[] {
  if (path.length < 2) return [];

  const waypoints: GpxWaypoint[] = [
    {
      lat: path[0].lat,
      lng: path[0].lng,
      name: 'Start',
      desc: 'Route start (0.00 km)',
      sym: 'Flag, Green',
      type: 'Start',
    },
  ];

  let cumMeters = 0;
  let lastWptMeters = 0;
  let prevBearing: number | null = null;

  for (let i = 1; i < path.length; i++) {
    const segLen = haversineMeters(path[i - 1], path[i]);
    if (segLen < 1) continue;

    const currBearing = bearingDeg(path[i - 1], path[i]);

    if (prevBearing !== null && cumMeters - lastWptMeters >= MIN_WAYPOINT_SPACING_M) {
      const turn = signedTurnDeg(prevBearing, currBearing);
      const absTurn = Math.abs(turn);

      if (absTurn >= MIN_TURN_ANGLE_DEG) {
        const kmStr = (cumMeters / 1000).toFixed(2);
        let label: string;
        let sym: string;
        let type: string;

        if (absTurn >= 150) {
          label = 'U-turn';
          sym = 'U-Turn';
          type = 'U-Turn';
        } else if (turn > 0) {
          label = absTurn >= 115 ? 'Sharp Right' : 'Turn Right';
          sym = 'Right';
          type = 'Right';
        } else {
          label = absTurn >= 115 ? 'Sharp Left' : 'Turn Left';
          sym = 'Left';
          type = 'Left';
        }

        waypoints.push({
          lat: path[i - 1].lat,
          lng: path[i - 1].lng,
          name: `${label} (${kmStr} km)`,
          desc: `${label} at km ${kmStr}`,
          sym,
          type,
        });
        lastWptMeters = cumMeters;
      }
    }

    cumMeters += segLen;
    prevBearing = currBearing;
  }

  const last = path[path.length - 1];
  waypoints.push({
    lat: last.lat,
    lng: last.lng,
    name: `Finish (${(cumMeters / 1000).toFixed(2)} km)`,
    desc: `Route finish (${(cumMeters / 1000).toFixed(2)} km)`,
    sym: 'Flag, Checkered',
    type: 'Finish',
  });

  return waypoints;
}

/**
 * Builds a GPX 1.1 XML string with watch-compatible `<wpt>` turn cues and `<trkpt>` trackpoints.
 */
export function buildGpxContent(path: Point[], routeName = 'Optimized Route'): string {
  const waypoints = extractTurnWaypoints(path);
  let gpx = '<?xml version="1.0" encoding="UTF-8"?>\n';
  gpx += '<gpx version="1.1" creator="Rotas App" xmlns="http://www.topografix.com/GPX/1/1">\n';
  for (const w of waypoints) {
    gpx += `  <wpt lat="${w.lat}" lon="${w.lng}">\n`;
    gpx += `    <name>${escapeXml(w.name)}</name>\n`;
    gpx += `    <desc>${escapeXml(w.desc)}</desc>\n`;
    gpx += `    <sym>${escapeXml(w.sym)}</sym>\n`;
    gpx += `    <type>${escapeXml(w.type)}</type>\n`;
    gpx += '  </wpt>\n';
  }
  gpx += '  <trk>\n';
  gpx += `    <name>${escapeXml(routeName)}</name>\n`;
  gpx += '    <trkseg>\n';
  path.forEach((p) => {
    gpx += `      <trkpt lat="${p.lat}" lon="${p.lng}"></trkpt>\n`;
  });
  gpx += '    </trkseg>\n';
  gpx += '  </trk>\n';
  gpx += '</gpx>';
  return gpx;
}

/**
 * Generates a GPX file from the given path and triggers a browser download.
 * Returns early (no-op) when path is empty.
 */
export function downloadGpx(path: Point[], filename = 'rotas-optimized.gpx'): void {
  if (path.length === 0) return;

  const content = buildGpxContent(path);
  const blob = new Blob([content], { type: 'application/gpx+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export interface RecordedTrackPoint {
  lat: number;
  lng: number;
  ts: number;
}

/**
 * Builds a Strava-compatible GPX 1.1 XML string from a live-recorded GPS track,
 * including `<metadata><time>`, activity `<type>` (`walking` | `cycling`),
 * and per-point UTC `<time>` timestamps required by Strava.
 */
export function buildRecordedGpxContent(
  points: RecordedTrackPoint[],
  options: {
    name: string;
    sport: 'walk' | 'run' | 'bike';
    startedAt?: string;
    appendAppName?: boolean;
  },
): string {
  const startIso =
    options.startedAt ||
    (points.length > 0 ? new Date(points[0].ts).toISOString() : new Date().toISOString());
  const stravaType =
    options.sport === 'bike' ? 'cycling' : options.sport === 'run' ? 'running' : 'walking';
  const baseName = options.name.trim() || 'Rotas activity';
  const finalName =
    options.appendAppName && !baseName.toLowerCase().includes('rotas.cc')
      ? `${baseName} - rotas.cc`
      : baseName;

  let gpx = '<?xml version="1.0" encoding="UTF-8"?>\n';
  gpx += '<gpx version="1.1" creator="Rotas App" xmlns="http://www.topografix.com/GPX/1/1">\n';
  gpx += '  <metadata>\n';
  gpx += `    <name>${escapeXml(finalName)}</name>\n`;
  gpx += `    <time>${escapeXml(startIso)}</time>\n`;
  gpx += '  </metadata>\n';
  gpx += '  <trk>\n';
  gpx += `    <name>${escapeXml(finalName)}</name>\n`;
  gpx += `    <type>${stravaType}</type>\n`;
  gpx += '    <trkseg>\n';
  for (const p of points) {
    const ptTime = new Date(p.ts).toISOString();
    gpx += `      <trkpt lat="${p.lat}" lon="${p.lng}">\n`;
    gpx += `        <time>${ptTime}</time>\n`;
    gpx += '      </trkpt>\n';
  }
  gpx += '    </trkseg>\n';
  gpx += '  </trk>\n';
  gpx += '</gpx>';
  return gpx;
}

/**
 * Exports a recorded activity as a Strava-compatible `.gpx` file.
 * Uses the native Web Share sheet on iOS/mobile when file sharing is supported
 * (letting users send directly to Strava or Files), falling back to download.
 */
export async function exportRecordedGpx(
  points: RecordedTrackPoint[],
  options: {
    name: string;
    sport: 'walk' | 'run' | 'bike';
    startedAt?: string;
    appendAppName?: boolean;
  },
): Promise<void> {
  if (points.length < 2) return;

  const content = buildRecordedGpxContent(points, options);
  const slug = options.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const datePart = (options.startedAt || new Date().toISOString()).slice(0, 10);
  const filename = `${slug || `rotas-${options.sport}`}-${datePart}.gpx`;

  if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && navigator.share) {
    try {
      const file = new File([content], filename, { type: 'application/gpx+xml' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: options.name });
        return;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
  }

  const blob = new Blob([content], { type: 'application/gpx+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
