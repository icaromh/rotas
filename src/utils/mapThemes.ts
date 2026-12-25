export type MapTheme = 'classic' | 'pokemon' | 'parchment' | 'dark';

export interface MapThemeOption {
  id: MapTheme;
  labelKey: string;
  /** 3 swatch colors [land/grass, water/accent, road/highlight] for the visual theme pill */
  swatches: [string, string, string];
}

export const MAP_THEME_OPTIONS: MapThemeOption[] = [
  {
    id: 'classic',
    labelKey: 'mapTheme.classic',
    swatches: ['#e8f0e4', '#aadaff', '#ffffff'],
  },
  {
    id: 'pokemon',
    labelKey: 'mapTheme.pokemon',
    swatches: ['#34d399', '#38bdf8', '#fde68a'],
  },
  {
    id: 'parchment',
    labelKey: 'mapTheme.parchment',
    swatches: ['#d6be96', '#7ba3a8', '#f5e6c8'],
  },
  {
    id: 'dark',
    labelKey: 'mapTheme.dark',
    swatches: ['#1e293b', '#0f172a', '#475569'],
  },
];

export function getMapTileUrl(theme: MapTheme): string {
  const cartoApiKey =
    import.meta.env.VITE_CARTO_API_KEY ||
    import.meta.env.VITE_PUBLIC_CARTO_API_KEY ||
    'cb1_31fh_1_c6e72b990e4cfdf7146f4a12';
  const stylePath = theme === 'dark' ? 'dark_all' : 'rastertiles/voyager';
  return `https://{s}.basemaps.cartocdn.com/${stylePath}/{z}/{x}/{y}{r}.png${
    cartoApiKey ? `?key=${cartoApiKey}` : ''
  }`;
}
