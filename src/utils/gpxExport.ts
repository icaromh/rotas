import {
  buildGpxContent,
  buildRecordedGpxContent,
  type Point,
  type RecordedTrackPoint,
} from '@rotas/core';

export {
  extractTurnWaypoints,
  buildGpxContent,
  buildRecordedGpxContent,
  type GpxWaypoint,
  type RecordedTrackPoint,
} from '@rotas/core';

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

/**
 * Exports a recorded activity as a Strava-compatible `.gpx` file.
 * Uses the native Web Share sheet on iOS/mobile when file sharing is supported
 * (letting users send directly to Strava or Files), falling back to download.
 */
export async function exportRecordedGpx(
  points: RecordedTrackPoint[],
  options: { name: string; sport: 'walk' | 'run' | 'bike'; startedAt?: string },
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
