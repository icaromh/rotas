import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';
import type { MapTheme } from '../utils/mapThemes';

const OFM_SOURCE = 'ofm';

interface VectorPalette {
  name: string;
  land: string;
  residential: string;
  commercial: string;
  industrial: string;
  school: string;
  hospital: string;
  cemetery: string;
  pitch: string;
  grass: string;
  park: string;
  forest: string;
  sand: string;
  wetland: string;
  farmland: string;
  water: string;
  waterEdge: string;
  roadMinor: string;
  roadMinorCase: string;
  roadMid: string;
  roadMidCase: string;
  roadMajor: string;
  roadMajorCase: string;
  roadMotor: string;
  roadMotorCase: string;
  path: string;
  cycle: string;
  cycleCase: string;
  rail: string;
  label: string;
  labelHalo: string;
  place: string;
  waterLabel: string;
  buildingOutline: string;
  buildings: [string, string, string, string, string, string, string];
  skyColor: string;
  horizonColor: string;
  fogColor: string;
  lightColor: string;
}

const CLASSIC_PALETTE: VectorPalette = {
  name: 'Rotas Classic',
  land: '#f4f3ef',
  residential: '#f0efe9',
  commercial: '#f5ece6',
  industrial: '#ebe9e4',
  school: '#f7f1de',
  hospital: '#fbe8e8',
  cemetery: '#dce6d5',
  pitch: '#c9e4b5',
  grass: '#d8ecc7',
  park: '#cbe6b8',
  forest: '#b8dba1',
  sand: '#f5ebd1',
  wetland: '#d2e8e0',
  farmland: '#eef2d8',
  water: '#aadaff',
  waterEdge: '#80c0f0',
  roadMinor: '#ffffff',
  roadMinorCase: '#d8d5ce',
  roadMid: '#fff6d6',
  roadMidCase: '#d8c59a',
  roadMajor: '#ffe0a3',
  roadMajorCase: '#cfa261',
  roadMotor: '#ffc299',
  roadMotorCase: '#c47b50',
  path: '#d6cfc2',
  cycle: '#34d399',
  cycleCase: '#059669',
  rail: '#b0b5be',
  label: '#334155',
  labelHalo: '#ffffff',
  place: '#1e293b',
  waterLabel: '#2b6cb0',
  buildingOutline: '#dcd8cf',
  buildings: ['#eae6de', '#e5e1d8', '#ece8e0', '#e8e4db', '#e2ded5', '#eeeae2', '#e6e2da'],
  skyColor: '#dbeafe',
  horizonColor: '#f8fafc',
  fogColor: '#e2e8f0',
  lightColor: '#ffffff',
};

const PIXEL_RPG_PALETTE: VectorPalette = {
  name: 'Rotas Pixel RPG Toytown',
  land: '#ece4c6',
  residential: '#f2e8ca',
  commercial: '#f5e0c8',
  industrial: '#e4dccd',
  school: '#f6e4cf',
  hospital: '#f7dcd8',
  cemetery: '#cfe0b4',
  pitch: '#9fd67a',
  grass: '#a8dc7a',
  park: '#8cd47e',
  forest: '#67b35c',
  sand: '#f5e1a4',
  wetland: '#a9d8bf',
  farmland: '#e5e7a9',
  water: '#62bdf5',
  waterEdge: '#2f86cc',
  roadMinor: '#fffaf0',
  roadMinorCase: '#cdb08a',
  roadMid: '#fff0c2',
  roadMidCase: '#c29a62',
  roadMajor: '#ffd98a',
  roadMajorCase: '#b47c3c',
  roadMotor: '#ffb48a',
  roadMotorCase: '#a8603f',
  path: '#e6cc9c',
  cycle: '#3fd3a0',
  cycleCase: '#1d8a68',
  rail: '#9c93b2',
  label: '#5a4330',
  labelHalo: '#fffaf0',
  place: '#4b3f72',
  waterLabel: '#1f6fa8',
  buildingOutline: '#c9b48f',
  buildings: ['#f7c9a8', '#f3e2b3', '#c9daf2', '#eac4dc', '#d5e8b6', '#e6d4f5', '#fbe7c6'],
  skyColor: '#79c3ff',
  horizonColor: '#ffe6cc',
  fogColor: '#cbbcff',
  lightColor: '#fff1d6',
};

const POKEMON_PALETTE: VectorPalette = {
  name: 'Rotas Adventure',
  land: '#d9f2cc',
  residential: '#e7f5d8',
  commercial: '#fef0c7',
  industrial: '#e2e8f0',
  school: '#fde68a',
  hospital: '#fecdd3',
  cemetery: '#bbf7d0',
  pitch: '#4ade80',
  grass: '#6ee787',
  park: '#4ade80',
  forest: '#22c55e',
  sand: '#fde68a',
  wetland: '#5eead4',
  farmland: '#d9f99d',
  water: '#38bdf8',
  waterEdge: '#0284c7',
  roadMinor: '#ffffff',
  roadMinorCase: '#94a3b8',
  roadMid: '#fef08a',
  roadMidCase: '#ca8a04',
  roadMajor: '#fdba74',
  roadMajorCase: '#c2410c',
  roadMotor: '#fb7185',
  roadMotorCase: '#be123c',
  path: '#fde68a',
  cycle: '#10b981',
  cycleCase: '#047857',
  rail: '#64748b',
  label: '#1e293b',
  labelHalo: '#ffffff',
  place: '#1d4ed8',
  waterLabel: '#0369a1',
  buildingOutline: '#94a3b8',
  buildings: ['#fca5a5', '#93c5fd', '#fde047', '#c4b5fd', '#86efac', '#fdba74', '#f9a8d4'],
  skyColor: '#60a5fa',
  horizonColor: '#dbeafe',
  fogColor: '#bfdbfe',
  lightColor: '#ffffff',
};

const PARCHMENT_PALETTE: VectorPalette = {
  name: 'Rotas RPG Atlas',
  land: '#e3d3b0',
  residential: '#eadcc0',
  commercial: '#e6d1ad',
  industrial: '#d8c9ac',
  school: '#ebd8b4',
  hospital: '#e8cbc0',
  cemetery: '#cfd0a7',
  pitch: '#b3c48a',
  grass: '#bcc993',
  park: '#a9bc7f',
  forest: '#8ba364',
  sand: '#edd9a3',
  wetland: '#a6beab',
  farmland: '#dfd59e',
  water: '#89b0b5',
  waterEdge: '#547c82',
  roadMinor: '#f8eed6',
  roadMinorCase: '#a88d65',
  roadMid: '#f2dea8',
  roadMidCase: '#8c6a3e',
  roadMajor: '#e5bf7a',
  roadMajorCase: '#784f23',
  roadMotor: '#d9a46c',
  roadMotorCase: '#6e3d19',
  path: '#cbb489',
  cycle: '#6da384',
  cycleCase: '#3f6e53',
  rail: '#7d6f5d',
  label: '#4a3520',
  labelHalo: '#f8eed6',
  place: '#3b2412',
  waterLabel: '#2f555c',
  buildingOutline: '#9c835c',
  buildings: ['#d9c098', '#e3cca4', '#cfb388', '#dcc49e', '#c9ae85', '#e6d2ae', '#d4b88e'],
  skyColor: '#d9c5a0',
  horizonColor: '#f5e7cb',
  fogColor: '#e8d7b7',
  lightColor: '#fff0d1',
};

const nameExpr: ExpressionSpecification = [
  'coalesce',
  ['get', 'name'],
  ['get', 'name:latin'],
  ['get', 'name:en'],
];

function w(stops: [number, number][]): ExpressionSpecification {
  return [
    'interpolate',
    ['exponential', 1.6],
    ['zoom'],
    ...stops.flat(),
  ] as ExpressionSpecification;
}

const isCycle: ExpressionSpecification = [
  'any',
  ['==', ['get', 'subclass'], 'cycleway'],
  ['all', ['==', ['get', 'class'], 'path'], ['==', ['get', 'bicycle'], 'designated']],
];
const notTunnel: ExpressionSpecification = ['!=', ['get', 'brunnel'], 'tunnel'];

function roadPair(
  id: string,
  classes: string[],
  fill: string,
  casing: string,
  widths: [number, number][],
  minzoom: number,
) {
  const filter: ExpressionSpecification = [
    'all',
    ['in', ['get', 'class'], ['literal', classes]],
    notTunnel,
  ];
  return [
    {
      id: `${id}-case`,
      type: 'line' as const,
      source: OFM_SOURCE,
      'source-layer': 'transportation',
      minzoom,
      filter,
      layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
      paint: {
        'line-color': casing,
        'line-width': w(widths.map(([z, v]) => [z, v * 1.35 + 1.2])),
      },
    },
    {
      id: `${id}-fill`,
      type: 'line' as const,
      source: OFM_SOURCE,
      'source-layer': 'transportation',
      minzoom,
      filter,
      layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
      paint: { 'line-color': fill, 'line-width': w(widths) },
    },
  ];
}

function buildOpenFreeMapVectorStyle(
  p: VectorPalette,
  options: { extrudeBuildings?: boolean } = {},
): StyleSpecification {
  const extrudeBuildings = options.extrudeBuildings ?? true;
  const b = p.buildings;
  const buildingColor: ExpressionSpecification = [
    'match',
    ['%', ['to-number', ['id'], 0], 7],
    0,
    b[0],
    1,
    b[1],
    2,
    b[2],
    3,
    b[3],
    4,
    b[4],
    5,
    b[5],
    b[6],
  ];

  return {
    version: 8,
    name: p.name,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      [OFM_SOURCE]: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
        attribution:
          '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> ' +
          '<a href="https://www.openmaptiles.org/" target="_blank">&copy; OpenMapTiles</a> ' +
          '<a href="https://www.openstreetmap.org/copyright" target="_blank">&copy; OpenStreetMap</a>',
      },
    },
    sky: {
      'sky-color': p.skyColor,
      'horizon-color': p.horizonColor,
      'fog-color': p.fogColor,
      'fog-ground-blend': 0.65,
      'horizon-fog-blend': 0.7,
      'sky-horizon-blend': 0.75,
      'atmosphere-blend': 0,
    },
    light: { anchor: 'viewport', color: p.lightColor, intensity: 0.38, position: [1.3, 200, 35] },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': p.land } },
      {
        id: 'landuse',
        type: 'fill',
        source: OFM_SOURCE,
        'source-layer': 'landuse',
        paint: {
          'fill-color': [
            'match',
            ['get', 'class'],
            'residential',
            p.residential,
            ['commercial', 'retail'],
            p.commercial,
            ['industrial', 'railway', 'garages'],
            p.industrial,
            ['school', 'college', 'university', 'kindergarten'],
            p.school,
            'hospital',
            p.hospital,
            'cemetery',
            p.cemetery,
            'pitch',
            p.pitch,
            ['playground', 'theme_park', 'zoo'],
            p.grass,
            'stadium',
            p.commercial,
            p.residential,
          ],
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 14, 1],
        },
      },
      {
        id: 'park-lowzoom',
        type: 'fill',
        source: OFM_SOURCE,
        'source-layer': 'park',
        paint: { 'fill-color': p.park, 'fill-opacity': 0.85 },
      },
      {
        id: 'landcover',
        type: 'fill',
        source: OFM_SOURCE,
        'source-layer': 'landcover',
        paint: {
          'fill-color': [
            'match',
            ['get', 'class'],
            'grass',
            p.grass,
            'wood',
            p.forest,
            'sand',
            p.sand,
            'wetland',
            p.wetland,
            'farmland',
            p.farmland,
            p.land,
          ],
          'fill-opacity': 0.9,
        },
      },
      {
        id: 'waterway',
        type: 'line',
        source: OFM_SOURCE,
        'source-layer': 'waterway',
        filter: notTunnel,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': p.water,
          'line-width': [
            'interpolate',
            ['exponential', 1.6],
            ['zoom'],
            10,
            ['match', ['get', 'class'], 'river', 1.5, 0.4],
            14,
            ['match', ['get', 'class'], 'river', 5, 1.5],
            18,
            ['match', ['get', 'class'], 'river', 22, 6],
          ],
        },
      },
      {
        id: 'water',
        type: 'fill',
        source: OFM_SOURCE,
        'source-layer': 'water',
        filter: ['!=', ['get', 'brunnel'], 'tunnel'],
        paint: { 'fill-color': p.water },
      },
      {
        id: 'water-edge',
        type: 'line',
        source: OFM_SOURCE,
        'source-layer': 'water',
        minzoom: 12,
        paint: {
          'line-color': p.waterEdge,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 18, 2.4],
        },
      },
      {
        id: 'path',
        type: 'line',
        source: OFM_SOURCE,
        'source-layer': 'transportation',
        minzoom: 14,
        filter: ['all', ['==', ['get', 'class'], 'path'], ['!', isCycle], notTunnel],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': p.path,
          'line-width': w([
            [14, 1],
            [18, 4.5],
          ]),
          'line-dasharray': [1.2, 0.8],
        },
      },
      ...roadPair(
        'road-service',
        ['service', 'track'],
        p.roadMinor,
        p.roadMinorCase,
        [
          [14, 0.8],
          [18, 7],
        ],
        14,
      ),
      ...roadPair(
        'road-minor',
        ['minor'],
        p.roadMinor,
        p.roadMinorCase,
        [
          [12, 0.6],
          [14, 2.4],
          [18, 13],
        ],
        12,
      ),
      ...roadPair(
        'road-mid',
        ['tertiary', 'secondary'],
        p.roadMid,
        p.roadMidCase,
        [
          [9, 0.6],
          [14, 4],
          [18, 17],
        ],
        9,
      ),
      ...roadPair(
        'road-major',
        ['primary', 'trunk'],
        p.roadMajor,
        p.roadMajorCase,
        [
          [7, 0.6],
          [14, 5],
          [18, 20],
        ],
        7,
      ),
      ...roadPair(
        'road-motorway',
        ['motorway'],
        p.roadMotor,
        p.roadMotorCase,
        [
          [5, 0.6],
          [14, 5.5],
          [18, 22],
        ],
        5,
      ),
      {
        id: 'cycleway-case',
        type: 'line',
        source: OFM_SOURCE,
        'source-layer': 'transportation',
        minzoom: 13,
        filter: ['all', isCycle, notTunnel],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': p.cycleCase,
          'line-width': w([
            [13, 1.6],
            [18, 8],
          ]),
        },
      },
      {
        id: 'cycleway',
        type: 'line',
        source: OFM_SOURCE,
        'source-layer': 'transportation',
        minzoom: 13,
        filter: ['all', isCycle, notTunnel],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': p.cycle,
          'line-width': w([
            [13, 0.8],
            [18, 5],
          ]),
        },
      },
      {
        id: 'rail',
        type: 'line',
        source: OFM_SOURCE,
        'source-layer': 'transportation',
        minzoom: 12,
        filter: ['all', ['in', ['get', 'class'], ['literal', ['rail', 'transit']]], notTunnel],
        paint: {
          'line-color': p.rail,
          'line-width': w([
            [12, 0.8],
            [18, 4],
          ]),
          'line-dasharray': [2, 1.5],
        },
      },
      {
        id: 'building-flat',
        type: 'fill',
        source: OFM_SOURCE,
        'source-layer': 'building',
        minzoom: 13,
        ...(extrudeBuildings ? { maxzoom: 15 } : {}),
        paint: { 'fill-color': buildingColor, 'fill-outline-color': p.buildingOutline },
      },
      ...(extrudeBuildings
        ? [
            {
              id: 'building-3d',
              type: 'fill-extrusion' as const,
              source: OFM_SOURCE,
              'source-layer': 'building',
              minzoom: 14.5,
              filter: ['!=', ['get', 'hide_3d'], true] as ExpressionSpecification,
              paint: {
                'fill-extrusion-color': buildingColor,
                'fill-extrusion-height': [
                  'interpolate',
                  ['linear'],
                  ['zoom'],
                  14.5,
                  0,
                  15.5,
                  ['max', 3, ['min', 40, ['*', 0.8, ['coalesce', ['get', 'render_height'], 6]]]],
                ] as ExpressionSpecification,
                'fill-extrusion-base': [
                  'min',
                  30,
                  ['*', 0.8, ['coalesce', ['get', 'render_min_height'], 0]],
                ] as ExpressionSpecification,
                'fill-extrusion-opacity': 1,
                'fill-extrusion-vertical-gradient': true,
              },
            },
          ]
        : []),
      {
        id: 'water-name',
        type: 'symbol',
        source: OFM_SOURCE,
        'source-layer': 'water_name',
        layout: {
          'text-field': nameExpr,
          'text-font': ['Noto Sans Italic'],
          'text-size': 13,
          'text-letter-spacing': 0.1,
        },
        paint: { 'text-color': p.waterLabel, 'text-halo-color': '#e6f6ff', 'text-halo-width': 1.6 },
      },
      {
        id: 'road-name',
        type: 'symbol',
        source: OFM_SOURCE,
        'source-layer': 'transportation_name',
        minzoom: 14,
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['minor', 'tertiary', 'secondary', 'primary', 'trunk', 'service', 'path']],
        ],
        layout: {
          'symbol-placement': 'line',
          'text-field': nameExpr,
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 14, 10, 18, 14],
          'text-max-angle': 30,
          'symbol-spacing': 280,
          'text-pitch-alignment': 'viewport',
        },
        paint: { 'text-color': p.label, 'text-halo-color': p.labelHalo, 'text-halo-width': 1.8 },
      },
      {
        id: 'place-name',
        type: 'symbol',
        source: OFM_SOURCE,
        'source-layer': 'place',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['city', 'town', 'village', 'suburb', 'neighbourhood', 'quarter']],
        ],
        layout: {
          'text-field': nameExpr,
          'text-font': ['Noto Sans Bold'],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.16,
          'text-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            6,
            ['match', ['get', 'class'], ['city', 'town'], 12, 9],
            11,
            ['match', ['get', 'class'], ['city', 'town'], 17, 10],
            16,
            ['match', ['get', 'class'], ['city', 'town'], 22, 13],
          ],
          'text-max-width': 8,
        },
        paint: { 'text-color': p.place, 'text-halo-color': p.labelHalo, 'text-halo-width': 2 },
      },
    ],
  };
}

function buildCartoRasterStyle(variant: 'voyager' | 'dark'): StyleSpecification {
  const cartoApiKey =
    import.meta.env.VITE_CARTO_API_KEY ||
    import.meta.env.VITE_PUBLIC_CARTO_API_KEY ||
    'cb1_31fh_1_c6e72b990e4cfdf7146f4a12';
  const suffix = cartoApiKey ? `?key=${cartoApiKey}` : '';
  const path = variant === 'dark' ? 'dark_all' : 'rastertiles/voyager';

  return {
    version: 8,
    name: variant === 'dark' ? 'Rotas Night' : 'Rotas Classic',
    sources: {
      carto: {
        type: 'raster',
        tiles: [
          `https://a.basemaps.cartocdn.com/${path}/{z}/{x}/{y}@2x.png${suffix}`,
          `https://b.basemaps.cartocdn.com/${path}/{z}/{x}/{y}@2x.png${suffix}`,
          `https://c.basemaps.cartocdn.com/${path}/{z}/{x}/{y}@2x.png${suffix}`,
          `https://d.basemaps.cartocdn.com/${path}/{z}/{x}/{y}@2x.png${suffix}`,
        ],
        tileSize: 256,
        minzoom: 0,
        maxzoom: 19,
        attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': variant === 'dark' ? '#161b22' : '#eef1ee' },
      },
      {
        id: 'carto-tiles',
        type: 'raster',
        source: 'carto',
      },
    ],
  };
}

export function getMapLibreStyle(theme: MapTheme): StyleSpecification {
  switch (theme) {
    case 'pixel':
      return buildOpenFreeMapVectorStyle(PIXEL_RPG_PALETTE);
    case 'pokemon':
      return buildOpenFreeMapVectorStyle(POKEMON_PALETTE);
    case 'parchment':
      return buildOpenFreeMapVectorStyle(PARCHMENT_PALETTE);
    case 'dark':
      return buildCartoRasterStyle('dark');
    case 'classic':
    default:
      return buildOpenFreeMapVectorStyle(CLASSIC_PALETTE, { extrudeBuildings: false });
  }
}

export function is3DVectorTheme(theme: MapTheme): boolean {
  return theme === 'pixel' || theme === 'pokemon' || theme === 'parchment';
}
