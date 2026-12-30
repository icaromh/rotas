import {
  bboxToTiles,
  lonLatToTile,
  matchesRoadFilter,
  mergeTilePolygons,
  parseOnewayDirection,
  polygonAreaKm2,
} from '../worker/overture';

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
});
