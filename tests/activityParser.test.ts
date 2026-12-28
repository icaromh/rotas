import { describe, it, expect, vi } from 'vitest';
import { parseGeoJson, parseGpx, parseTcx } from '../packages/core/src/activityParser';

describe('activityParser Hermes / no-crypto compatibility', () => {
  it('parses GPX, TCX, and GeoJSON without throwing when global crypto is undefined', () => {
    vi.stubGlobal('crypto', undefined);
    try {
      const gpx = `<?xml version="1.0"?><gpx><trk><name>Morning Walk</name><trkseg>
        <trkpt lat="41.3851" lon="2.1734"></trkpt>
        <trkpt lat="41.3861" lon="2.1744"></trkpt>
      </trkseg></trk></gpx>`;
      const gpxRes = parseGpx(gpx, 'walk.gpx');
      expect(gpxRes).not.toBeNull();
      expect(gpxRes!.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(gpxRes!.name).toBe('Morning Walk');

      const tcx = `<TrainingCenterDatabase><Activities><Activity><Id>Run 1</Id><Lap><Track>
        <Trackpoint><Position><LatitudeDegrees>41.3851</LatitudeDegrees><LongitudeDegrees>2.1734</LongitudeDegrees></Position></Trackpoint>
        <Trackpoint><Position><LatitudeDegrees>41.3861</LatitudeDegrees><LongitudeDegrees>2.1744</LongitudeDegrees></Position></Trackpoint>
      </Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
      const tcxRes = parseTcx(tcx, 'run.tcx');
      expect(tcxRes).not.toBeNull();
      expect(tcxRes!.id).toMatch(/^[0-9a-f-]{36}$/);

      const geojson = JSON.stringify({
        type: 'Feature',
        properties: { name: 'Bike Ride' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [2.1734, 41.3851],
            [2.1744, 41.3861],
          ],
        },
      });
      const gjRes = parseGeoJson(geojson, 'ride.geojson');
      expect(gjRes).toHaveLength(1);
      expect(gjRes[0].id).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
