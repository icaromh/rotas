import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader, PbfWriter } from 'pbf';
import {
  bboxToTiles,
  buildOsmElementsFromTiles,
  lonLatToTile,
  matchesRoadFilter,
  mergeTilePolygons,
  nodeCoordKey,
  parseOnewayDirection,
  polygonAreaKm2,
  projectTilePixel,
  type OsmNodeElement,
  type OsmWayElement,
} from '../worker/overture';

interface SyntheticMvtFeature {
  id?: number;
  /** MVT geometry type: 1=Point, 2=LineString, 3=Polygon */
  type: 1 | 2 | 3;
  properties: Record<string, string>;
  /** Array of polylines in tile pixel space (0..extent) */
  lines: [number, number][][];
}

function zigzag(n: number): number {
  return ((n << 1) ^ (n >> 31)) >>> 0;
}

function encodeMvtSegmentTile(features: SyntheticMvtFeature[], extent = 4096): ArrayBuffer {
  const keys: string[] = [];
  const keyIndex = new Map<string, number>();
  const values: string[] = [];
  const valIndex = new Map<string, number>();

  const getKeyIdx = (k: string): number => {
    let idx = keyIndex.get(k);
    if (idx === undefined) {
      idx = keys.length;
      keys.push(k);
      keyIndex.set(k, idx);
    }
    return idx;
  };

  const getValIdx = (v: string): number => {
    let idx = valIndex.get(v);
    if (idx === undefined) {
      idx = values.length;
      values.push(v);
      valIndex.set(v, idx);
    }
    return idx;
  };

  const layerWriter = new PbfWriter();
  layerWriter.writeVarintField(15, 2); // version = 2
  layerWriter.writeStringField(1, 'segment'); // name
  layerWriter.writeVarintField(5, extent); // extent

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const tags: number[] = [];
    for (const [k, v] of Object.entries(f.properties)) {
      tags.push(getKeyIdx(k), getValIdx(v));
    }

    const geom: number[] = [];
    let cx = 0;
    let cy = 0;
    for (const line of f.lines) {
      if (line.length === 0) continue;
      // MoveTo(1)
      geom.push((1 & 0x7) | (1 << 3));
      geom.push(zigzag(line[0][0] - cx), zigzag(line[0][1] - cy));
      cx = line[0][0];
      cy = line[0][1];
      if (line.length > 1) {
        // LineTo(line.length - 1)
        geom.push((2 & 0x7) | ((line.length - 1) << 3));
        for (let p = 1; p < line.length; p++) {
          geom.push(zigzag(line[p][0] - cx), zigzag(line[p][1] - cy));
          cx = line[p][0];
          cy = line[p][1];
        }
      }
    }

    const featWriter = new PbfWriter();
    if (f.id !== undefined) featWriter.writeVarintField(1, f.id);
    if (tags.length > 0) featWriter.writePackedVarint(2, tags);
    featWriter.writeVarintField(3, f.type);
    featWriter.writePackedVarint(4, geom);

    layerWriter.writeBytesField(2, featWriter.finish());
  }

  for (const k of keys) {
    layerWriter.writeStringField(3, k);
  }
  for (const v of values) {
    const valWriter = new PbfWriter();
    valWriter.writeStringField(1, v);
    layerWriter.writeBytesField(4, valWriter.finish());
  }

  const tileWriter = new PbfWriter();
  tileWriter.writeBytesField(3, layerWriter.finish());
  const bytes = tileWriter.finish();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

describe('worker/overture helpers', () => {
  describe('lonLatToTile & bboxToTiles', () => {
    it('computes expected Z14 tile for central Barcelona', () => {
      expect(lonLatToTile(2.1685, 41.3875, 14)).toEqual({ x: 8290, y: 6119 });
    });

    it('returns all tiles intersecting a small bounding box', () => {
      const tiles = bboxToTiles([41.387, 2.168, 41.388, 2.169], 14);
      expect(tiles).toEqual([{ z: 14, x: 8290, y: 6119 }]);
    });
  });

  describe('matchesRoadFilter', () => {
    it('rejects non-road subtypes (rail, water)', () => {
      expect(matchesRoadFilter({ subtype: 'rail', class: 'subway' }, 'bike', 'any')).toBe(false);
      expect(matchesRoadFilter({ subtype: 'water', class: 'river' }, 'walk', 'any')).toBe(false);
    });

    it('filters bike strict mode to cycleways only', () => {
      expect(matchesRoadFilter({ subtype: 'road', class: 'cycleway' }, 'bike', 'strict')).toBe(
        true,
      );
      expect(matchesRoadFilter({ subtype: 'road', class: 'residential' }, 'bike', 'strict')).toBe(
        false,
      );
    });

    it('filters bike safe mode to exclude primary roads', () => {
      expect(matchesRoadFilter({ subtype: 'road', class: 'primary' }, 'bike', 'safe')).toBe(false);
      expect(matchesRoadFilter({ subtype: 'road', class: 'secondary' }, 'bike', 'safe')).toBe(true);
      expect(matchesRoadFilter({ subtype: 'road', class: 'residential' }, 'bike', 'safe')).toBe(
        true,
      );
    });

    it('allows primary roads in bike any mode and walk mode', () => {
      expect(matchesRoadFilter({ subtype: 'road', class: 'primary' }, 'bike', 'any')).toBe(true);
      expect(matchesRoadFilter({ subtype: 'road', class: 'primary' }, 'walk', 'any')).toBe(true);
      expect(matchesRoadFilter({ subtype: 'road', class: 'cycleway' }, 'walk', 'any')).toBe(false);
    });

    it('includes pedestrian, living_street, and non-sidewalk footways/paths in walk mode by default', () => {
      expect(matchesRoadFilter({ subtype: 'road', class: 'pedestrian' }, 'walk', 'any')).toBe(true);
      expect(matchesRoadFilter({ subtype: 'road', class: 'living_street' }, 'walk', 'any')).toBe(
        true,
      );
      expect(matchesRoadFilter({ subtype: 'road', class: 'footway' }, 'walk', 'any')).toBe(true);
      expect(
        matchesRoadFilter({ subtype: 'road', class: 'footway', subclass: 'alley' }, 'walk', 'any'),
      ).toBe(true);
      expect(matchesRoadFilter({ subtype: 'road', class: 'path' }, 'walk', 'any')).toBe(true);

      // Exclude sidewalks, crosswalks, and steps by default
      expect(
        matchesRoadFilter(
          { subtype: 'road', class: 'footway', subclass: 'sidewalk' },
          'walk',
          'any',
        ),
      ).toBe(false);
      expect(
        matchesRoadFilter(
          { subtype: 'road', class: 'footway', subclass: 'crosswalk' },
          'walk',
          'any',
        ),
      ).toBe(false);
      expect(
        matchesRoadFilter({ subtype: 'road', class: 'path', subclass: 'sidewalk' }, 'walk', 'any'),
      ).toBe(false);
      expect(matchesRoadFilter({ subtype: 'road', class: 'steps' }, 'walk', 'any')).toBe(false);
    });

    it('includes sidewalks, crosswalks, paths, and steps in walk mode when includeFootways is true', () => {
      expect(
        matchesRoadFilter(
          { subtype: 'road', class: 'footway', subclass: 'sidewalk' },
          'walk',
          'any',
          true,
        ),
      ).toBe(true);
      expect(
        matchesRoadFilter(
          { subtype: 'road', class: 'footway', subclass: 'crosswalk' },
          'walk',
          'any',
          true,
        ),
      ).toBe(true);
      expect(
        matchesRoadFilter(
          { subtype: 'road', class: 'path', subclass: 'sidewalk' },
          'walk',
          'any',
          true,
        ),
      ).toBe(true);
      expect(matchesRoadFilter({ subtype: 'road', class: 'steps' }, 'walk', 'any', true)).toBe(
        true,
      );
      // Bike mode still excludes footway/steps even if includeFootways is true
      expect(
        matchesRoadFilter(
          { subtype: 'road', class: 'footway', subclass: 'sidewalk' },
          'bike',
          'any',
          true,
        ),
      ).toBe(false);
    });
  });

  describe('parseOnewayDirection', () => {
    it('returns both for walk mode regardless of access restrictions', () => {
      const raw = JSON.stringify([{ access_type: 'denied', when: { heading: 'backward' } }]);
      expect(parseOnewayDirection(raw, 'walk')).toBe('both');
    });

    it('detects forward oneway when backward heading is denied', () => {
      const raw = JSON.stringify([{ access_type: 'denied', when: { heading: 'backward' } }]);
      expect(parseOnewayDirection(raw, 'bike')).toBe('forward');
    });

    it('detects backward oneway when forward heading is denied', () => {
      const raw = JSON.stringify([{ access_type: 'denied', when: { heading: 'forward' } }]);
      expect(parseOnewayDirection(raw, 'bike')).toBe('backward');
    });

    it('allows bidirectional cycling when bicycle is explicitly allowed', () => {
      const raw = JSON.stringify([
        { access_type: 'denied', when: { heading: 'backward' } },
        { access_type: 'allowed', when: { mode: ['bicycle'] } },
      ]);
      expect(parseOnewayDirection(raw, 'bike')).toBe('both');
    });
  });

  describe('polygonAreaKm2', () => {
    it('computes approximate area for a ~1km x 1km square near Barcelona', () => {
      // ~0.009 deg lat ≈ 1 km, ~0.012 deg lng at 41.39°N ≈ 1 km
      const area = polygonAreaKm2({
        type: 'Polygon',
        coordinates: [
          [
            [2.16, 41.38],
            [2.172, 41.38],
            [2.172, 41.389],
            [2.16, 41.389],
            [2.16, 41.38],
          ],
        ],
      });
      expect(area).toBeGreaterThan(0.8);
      expect(area).toBeLessThan(1.2);
    });
  });

  describe('mergeTilePolygons', () => {
    it('dissolves overlapping buffered tile fragments into a single seamless Polygon without double-counting area', () => {
      // Simulates Lisboa split across two adjacent z10 PMTiles tiles with buffered seam overlap
      const westTile = {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-9.23, 38.7],
            [-9.135, 38.7],
            [-9.135, 38.78],
            [-9.23, 38.78],
            [-9.23, 38.7],
          ],
        ],
      };
      const eastTile = {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-9.146, 38.7],
            [-9.086, 38.7],
            [-9.086, 38.78],
            [-9.146, 38.78],
            [-9.146, 38.7],
          ],
        ],
      };

      const areaWest = polygonAreaKm2(westTile);
      const areaEast = polygonAreaKm2(eastTile);
      const merged = mergeTilePolygons(westTile, eastTile);

      // Must dissolve into ONE seamless Polygon (not a 2-part MultiPolygon with internal seam lines)
      expect(merged.type).toBe('Polygon');
      const ring = merged.coordinates[0] as [number, number][];
      const lngs = ring.map(([lng]) => lng);
      expect(Math.min(...lngs)).toBeCloseTo(-9.23, 4);
      expect(Math.max(...lngs)).toBeCloseTo(-9.086, 4);

      // Dissolved area must be strictly smaller than sum of overlapping buffered tiles
      const mergedArea = polygonAreaKm2(merged);
      expect(mergedArea).toBeGreaterThan(areaWest);
      expect(mergedArea).toBeLessThan(areaWest + areaEast);
    });
  });

  describe('buildOsmElementsFromTiles & direct tile projection (Issue #85)', () => {
    const TILE = { z: 14, x: 8290, y: 6119 }; // Central Barcelona
    const EXTENT = 4096;

    it('projects tile pixel coordinates accurately matching feature.toGeoJSON() within < 1e-6 deg', () => {
      const mvtData = encodeMvtSegmentTile(
        [
          {
            id: 1,
            type: 2,
            properties: { subtype: 'road', class: 'residential', '@name': 'Carrer de Balmes' },
            lines: [
              [
                [500, 1000],
                [1500, 2000],
                [3000, 3500],
              ],
            ],
          },
        ],
        EXTENT,
      );

      const vt = new VectorTile(new PbfReader(new Uint8Array(mvtData)));
      const feature = vt.layers.segment.feature(0);
      const expectedGeoJson = feature.toGeoJSON(TILE.x, TILE.y, TILE.z);
      const expectedCoords =
        expectedGeoJson.geometry.type === 'LineString' ? expectedGeoJson.geometry.coordinates : [];

      expect(expectedCoords).toHaveLength(3);

      // Verify projectTilePixel helper directly
      const size = EXTENT * 2 ** TILE.z;
      const x0 = EXTENT * TILE.x;
      const y0 = EXTENT * TILE.y;
      const pixels: [number, number][] = [
        [500, 1000],
        [1500, 2000],
        [3000, 3500],
      ];
      for (let i = 0; i < pixels.length; i++) {
        const [lon, lat] = projectTilePixel(pixels[i][0], pixels[i][1], x0, y0, size);
        expect(Math.abs(lon - expectedCoords[i][0])).toBeLessThan(1e-6);
        expect(Math.abs(lat - expectedCoords[i][1])).toBeLessThan(1e-6);
      }

      // Verify end-to-end buildOsmElementsFromTiles node coordinates match toGeoJSON()
      const bbox: [number, number, number, number] = [41.37, 2.15, 41.41, 2.19];
      const elements = buildOsmElementsFromTiles([{ ...TILE, data: mvtData }], bbox, 'bike', 'any');
      const nodes = elements.filter((e): e is OsmNodeElement => e.type === 'node');
      const ways = elements.filter((e): e is OsmWayElement => e.type === 'way');

      expect(nodes).toHaveLength(3);
      expect(ways).toHaveLength(1);
      expect(ways[0].tags).toEqual({ highway: 'residential', name: 'Carrer de Balmes' });

      for (let i = 0; i < nodes.length; i++) {
        expect(Math.abs(nodes[i].lon - expectedCoords[i][0])).toBeLessThan(1e-6);
        expect(Math.abs(nodes[i].lat - expectedCoords[i][1])).toBeLessThan(1e-6);
      }
    });

    it('deduplicates shared intersection endpoints cleanly using numeric keys', () => {
      // Verify numeric key stays safely below Number.MAX_SAFE_INTEGER at extreme coordinates
      const maxKey = nodeCoordKey(90, 180);
      const minKey = nodeCoordKey(-90, -180);
      expect(maxKey).toBeLessThan(Number.MAX_SAFE_INTEGER);
      expect(minKey).toBe(0);
      expect(nodeCoordKey(41.3875, 2.1685)).not.toBe(nodeCoordKey(41.38751, 2.1685));

      // Two streets meeting at tile pixel (2000, 2000)
      const mvtData = encodeMvtSegmentTile(
        [
          {
            id: 10,
            type: 2,
            properties: { subtype: 'road', class: 'secondary', '@name': 'Street A' },
            lines: [
              [
                [1000, 2000],
                [2000, 2000],
              ],
            ],
          },
          {
            id: 11,
            type: 2,
            properties: { subtype: 'road', class: 'residential', '@name': 'Street B' },
            lines: [
              [
                [2000, 2000],
                [2000, 3000],
              ],
            ],
          },
        ],
        EXTENT,
      );

      const bbox: [number, number, number, number] = [41.37, 2.15, 41.41, 2.19];
      const elements = buildOsmElementsFromTiles([{ ...TILE, data: mvtData }], bbox, 'bike', 'any');
      const nodes = elements.filter((e): e is OsmNodeElement => e.type === 'node');
      const ways = elements.filter((e): e is OsmWayElement => e.type === 'way');

      // 3 unique nodes total (not 4), and both ways share the exact same intersection node ID
      expect(nodes).toHaveLength(3);
      expect(ways).toHaveLength(2);
      expect(ways[0].nodes[1]).toBe(ways[1].nodes[0]);
    });

    it('skips features outside the requested bbox and non-LineString features', () => {
      // Compute a tight bbox around only the northwest quadrant of the tile (pixels ~200..800)
      const size = EXTENT * 2 ** TILE.z;
      const x0 = EXTENT * TILE.x;
      const y0 = EXTENT * TILE.y;
      const [minLng, maxLat] = projectTilePixel(200, 200, x0, y0, size);
      const [maxLng, minLat] = projectTilePixel(800, 800, x0, y0, size);
      const tightBbox: [number, number, number, number] = [minLat, minLng, maxLat, maxLng];

      const mvtData = encodeMvtSegmentTile(
        [
          {
            id: 1,
            type: 2,
            properties: { subtype: 'road', class: 'residential', '@name': 'Inside Road' },
            lines: [
              [
                [300, 300],
                [700, 700],
              ],
            ],
          },
          {
            id: 2,
            type: 2,
            properties: { subtype: 'road', class: 'residential', '@name': 'Outside Road' },
            lines: [
              [
                [3000, 3000],
                [3800, 3800],
              ],
            ],
          },
          {
            id: 3,
            type: 1, // Point feature — must be skipped even with road properties
            properties: { subtype: 'road', class: 'residential', '@name': 'Road Point' },
            lines: [[[500, 500]]],
          },
          {
            id: 4,
            type: 2,
            properties: {
              subtype: 'road',
              class: 'secondary',
              '@name': 'Backward Oneway',
              access_restrictions: JSON.stringify([
                { access_type: 'denied', when: { heading: 'forward' } },
              ]),
            },
            lines: [
              [
                [400, 400],
                [600, 400],
              ],
            ],
          },
        ],
        EXTENT,
      );

      const elements = buildOsmElementsFromTiles(
        [{ ...TILE, data: mvtData }],
        tightBbox,
        'bike',
        'any',
      );
      const nodes = elements.filter((e): e is OsmNodeElement => e.type === 'node');
      const ways = elements.filter((e): e is OsmWayElement => e.type === 'way');

      expect(ways).toHaveLength(2);
      expect(ways.map((w) => w.tags.name)).toEqual(['Inside Road', 'Backward Oneway']);
      // Outside Road and Road Point must not contribute any nodes
      expect(nodes).toHaveLength(4);

      // Backward oneway must reverse direction (east -> west) and set oneway=yes
      const oneway = ways[1];
      expect(oneway.tags.oneway).toBe('yes');
      const firstNode = nodes.find((n) => n.id === oneway.nodes[0])!;
      const secondNode = nodes.find((n) => n.id === oneway.nodes[1])!;
      expect(firstNode.lon).toBeGreaterThan(secondNode.lon);
    });
  });
});
