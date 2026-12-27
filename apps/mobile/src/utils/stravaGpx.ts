import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { buildRecordedGpxContent, type RecordedTrackPoint } from '@rotas/core';

/**
 * Writes a Strava-compatible GPX 1.1 file to app cache and opens the native
 * iOS/Android Share Sheet so the user can send it directly to Strava or Files.
 */
export async function shareRecordedGpx(
  points: RecordedTrackPoint[],
  options: {
    name: string;
    sport: 'walk' | 'run' | 'bike';
    startedAt?: string;
    appendAppName?: boolean;
  },
): Promise<void> {
  if (points.length < 2) return;

  const xml = buildRecordedGpxContent(points, options);
  const slug = options.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const datePart = (options.startedAt || new Date().toISOString()).slice(0, 10);
  const filename = `${slug || `rotas-${options.sport}`}-${datePart}.gpx`;
  const file = new File(Paths.cache, filename);
  file.write(xml);

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, {
      mimeType: 'application/gpx+xml',
      UTI: 'com.topografix.gpx',
      dialogTitle: options.name,
    });
  }
}
