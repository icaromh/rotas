import { describe, it, expect, vi } from 'vitest';
import { gzipSync, strToU8, zipSync } from 'fflate';
import {
  activitiesToFeatureCollection,
  parseActivityBytes,
  parseGeoJson,
  parseGpx,
  parseTcx,
  simplifyCoordinates,
} from '../src/utils/activityParser';
import {
  parseGeoJson as parseCoreGeoJson,
  parseGpx as parseCoreGpx,
  parseTcx as parseCoreTcx,
} from '../packages/core/src/activityParser';

const SAMPLE_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <trk>
    <name>Morning Ride</name>
    <trkseg>
      <trkpt lat="41.387" lon="2.168"></trkpt>
      <trkpt lat="41.388" lon="2.169"></trkpt>
      <trkpt lat="41.389" lon="2.170"></trkpt>
    </trkseg>
  </trk>
</gpx>`;

const SAMPLE_TCX = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase>
  <Activities>
    <Activity Sport="Biking">
      <Id>2026-07-01T08:00:00Z</Id>
      <Lap>
        <Track>
          <Trackpoint>
            <Position>
              <LatitudeDegrees>41.387</LatitudeDegrees>
              <LongitudeDegrees>2.168</LongitudeDegrees>
            </Position>
          </Trackpoint>
          <Trackpoint>
            <Position>
              <LatitudeDegrees>41.388</LatitudeDegrees>
              <LongitudeDegrees>2.169</LongitudeDegrees>
            </Position>
          </Trackpoint>
        </Track>
      </Lap>
    </Activity>
  </Activities>
</TrainingCenterDatabase>`;

describe('activityParser', () => {
  it('parses GPX tracks into [lng, lat] coordinates', () => {
    const activity = parseGpx(SAMPLE_GPX, 'fallback.gpx');
    expect(activity).not.toBeNull();
    expect(activity?.name).toBe('Morning Ride');
    expect(activity?.coordinates).toEqual([
      [2.168, 41.387],
      [2.169, 41.388],
      [2.17, 41.389],
    ]);
  });

  it('parses TCX tracks into [lng, lat] coordinates', () => {
    const activity = parseTcx(SAMPLE_TCX, 'ride.tcx');
    expect(activity).not.toBeNull();
    expect(activity?.name).toBe('2026-07-01T08:00:00Z');
    expect(activity?.coordinates).toEqual([
      [2.168, 41.387],
      [2.169, 41.388],
    ]);
  });

  it('parses GeoJSON FeatureCollections', () => {
    const geoJson = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'Loop' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [2.1, 41.3],
              [2.2, 41.4],
            ],
          },
        },
      ],
    });
    const activities = parseGeoJson(geoJson, 'export.geojson');
    expect(activities).toHaveLength(1);
    expect(activities[0].name).toBe('Loop');
    expect(activities[0].coordinates).toEqual([
      [2.1, 41.3],
      [2.2, 41.4],
    ]);
  });

  it('parses Strava-style ZIP archives containing .gpx and .gpx.gz files', () => {
    const archive = zipSync({
      'activities/ride1.gpx': strToU8(SAMPLE_GPX),
      'activities/ride2.gpx.gz': gzipSync(strToU8(SAMPLE_GPX)),
      'activities/notes.txt': strToU8('ignored'),
    });

    const parsed = parseActivityBytes(archive, 'export_12345.zip');
    expect(parsed).toHaveLength(2);

    const fc = activitiesToFeatureCollection(parsed);
    expect(fc.type).toBe('FeatureCollection');
    expect(fc.features).toHaveLength(2);
    expect(fc.features[0].geometry.type).toBe('LineString');
  });

  it('simplifies dense tracks while preserving endpoints', () => {
    const dense: [number, number][] = Array.from({ length: 1000 }, (_, i) => [i, i]);
    const simplified = simplifyCoordinates(dense, 100);
    expect(simplified).toHaveLength(100);
    expect(simplified[0]).toEqual([0, 0]);
    expect(simplified[simplified.length - 1]).toEqual([999, 999]);
  });

  it('parses GPX, TCX, and GeoJSON in @rotas/core without throwing when global crypto is undefined (Hermes)', () => {
    vi.stubGlobal('crypto', undefined);
    try {
      const gpxRes = parseCoreGpx(SAMPLE_GPX, 'walk.gpx');
      expect(gpxRes).not.toBeNull();
      expect(gpxRes!.id).toMatch(/^[0-9a-f-]{36}$/);

      const tcxRes = parseCoreTcx(SAMPLE_TCX, 'run.tcx');
      expect(tcxRes).not.toBeNull();
      expect(tcxRes!.id).toMatch(/^[0-9a-f-]{36}$/);

      const gjRes = parseCoreGeoJson(
        JSON.stringify({
          type: 'Feature',
          properties: { name: 'Bike Ride' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [2.1734, 41.3851],
              [2.1744, 41.3861],
            ],
          },
        }),
        'ride.geojson',
      );
      expect(gjRes).toHaveLength(1);
      expect(gjRes[0].id).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('extracts GPX timestamps from <metadata><time>, <trkpt><time>, and falls back when absent', () => {
    const gpxWithMetadataTime = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <metadata>
    <time>2025-03-14T09:15:00Z</time>
  </metadata>
  <trk>
    <name>Metadata Ride</name>
    <trkseg>
      <trkpt lat="41.387" lon="2.168"><time>2025-03-14T09:16:00Z</time></trkpt>
      <trkpt lat="41.388" lon="2.169"><time>2025-03-14T09:17:00Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>`;

    const metaRes = parseCoreGpx(gpxWithMetadataTime, 'meta.gpx');
    expect(metaRes).not.toBeNull();
    expect(metaRes!.importedAt).toBe('2025-03-14T09:15:00.000Z');

    const gpxWithTrkptTime = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <trk>
    <name>Trkpt Walk</name>
    <trkseg>
      <trkpt lat="41.387" lon="2.168"><time>2025-06-20T18:30:00+02:00</time></trkpt>
      <trkpt lat="41.388" lon="2.169"><time>2025-06-20T18:31:00+02:00</time></trkpt>
    </trkseg>
  </trk>
</gpx>`;

    const trkptRes = parseCoreGpx(gpxWithTrkptTime, 'trkpt.gpx');
    expect(trkptRes).not.toBeNull();
    expect(trkptRes!.importedAt).toBe('2025-06-20T16:30:00.000Z');

    const before = Date.now();
    const fallbackRes = parseCoreGpx(SAMPLE_GPX, 'no-time.gpx');
    const after = Date.now();
    expect(fallbackRes).not.toBeNull();
    const fallbackMs = Date.parse(fallbackRes!.importedAt);
    expect(Number.isNaN(fallbackMs)).toBe(false);
    expect(fallbackMs).toBeGreaterThanOrEqual(before - 1000);
    expect(fallbackMs).toBeLessThanOrEqual(after + 1000);
  });

  it('extracts TCX timestamps from <Id> or <Time> and falls back when invalid', () => {
    const tcxIdRes = parseCoreTcx(SAMPLE_TCX, 'ride.tcx');
    expect(tcxIdRes).not.toBeNull();
    expect(tcxIdRes!.importedAt).toBe('2026-07-01T08:00:00.000Z');

    const tcxTrackTimeOnly = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase>
  <Activities>
    <Activity Sport="Running">
      <Id>Morning Run</Id>
      <Lap>
        <Track>
          <Trackpoint>
            <Time>2025-11-02T07:45:12Z</Time>
            <Position>
              <LatitudeDegrees>41.387</LatitudeDegrees>
              <LongitudeDegrees>2.168</LongitudeDegrees>
            </Position>
          </Trackpoint>
          <Trackpoint>
            <Position>
              <LatitudeDegrees>41.388</LatitudeDegrees>
              <LongitudeDegrees>2.169</LongitudeDegrees>
            </Position>
          </Trackpoint>
        </Track>
      </Lap>
    </Activity>
  </Activities>
</TrainingCenterDatabase>`;

    const tcxTrackRes = parseCoreTcx(tcxTrackTimeOnly, 'run.tcx');
    expect(tcxTrackRes).not.toBeNull();
    expect(tcxTrackRes!.importedAt).toBe('2025-11-02T07:45:12.000Z');
  });

  it('detects sport (bike / run / walk) from GPX <type> and TCX Sport attribute', () => {
    const stravaRideGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <trk>
    <name>Afternoon Ride</name>
    <type>cycling</type>
    <trkseg>
      <trkpt lat="41.3988" lon="2.1820"></trkpt>
      <trkpt lat="41.3990" lon="2.1825"></trkpt>
    </trkseg>
  </trk>
</gpx>`;
    const ride = parseCoreGpx(stravaRideGpx, 'Afternoon_Ride.gpx');
    expect(ride?.sport).toBe('bike');

    const runGpx = stravaRideGpx.replace('<type>cycling</type>', '<type>running</type>');
    expect(parseCoreGpx(runGpx, 'run.gpx')?.sport).toBe('run');

    const bikeTcx = `<TrainingCenterDatabase><Activities><Activity Sport="Biking"><Lap><Track>
      <Trackpoint><Position><LatitudeDegrees>41.38</LatitudeDegrees><LongitudeDegrees>2.17</LongitudeDegrees></Position></Trackpoint>
      <Trackpoint><Position><LatitudeDegrees>41.39</LatitudeDegrees><LongitudeDegrees>2.18</LongitudeDegrees></Position></Trackpoint>
    </Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
    expect(parseCoreTcx(bikeTcx, 'export.tcx')?.sport).toBe('bike');
  });
});
