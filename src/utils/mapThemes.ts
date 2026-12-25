import L from 'leaflet';

export type MapTheme = 'classic' | 'pokemon' | 'pixel' | 'parchment' | 'dark';

/**
 * Feature flag for experimental fantasy / vector map themes.
 * Kept in codebase for future rework; when false, UI uses Classic only.
 */
export const ENABLE_EXPERIMENTAL_MAP_THEMES = false;

export function getEffectiveMapTheme(theme: MapTheme): MapTheme {
  return ENABLE_EXPERIMENTAL_MAP_THEMES ? theme : 'classic';
}

export interface MapThemeOption {
  id: MapTheme;
  labelKey: string;
  /** 3 swatch colors [primary, secondary, accent] for the visual theme pill */
  swatches: [string, string, string];
}

export const MAP_THEME_OPTIONS: MapThemeOption[] = [
  {
    id: 'classic',
    labelKey: 'mapTheme.classic',
    swatches: ['#e8f0e4', '#aadaff', '#ffffff'],
  },
  {
    id: 'pixel',
    labelKey: 'mapTheme.pixel',
    swatches: ['#362856', '#f4e8c8', '#22c58b'],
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

/**
 * Returns crisp 16x16 retro pixel-art SVG markup for the Pixel RPG map theme.
 */
export function getPixelExplorerSvg(sport: 'bike' | 'walk'): string {
  const bikeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="38" height="38" shape-rendering="crispEdges" style="filter:drop-shadow(0 3px 2px rgba(24,18,43,0.45))">
    <ellipse cx="8" cy="15" rx="4.5" ry="1.2" fill="rgba(24,18,43,0.35)"/>
    <!-- Yellow helmet -->
    <rect x="5" y="1" width="6" height="1" fill="#1e1b2e"/>
    <rect x="4" y="2" width="1" height="3" fill="#1e1b2e"/>
    <rect x="11" y="2" width="1" height="3" fill="#1e1b2e"/>
    <rect x="5" y="2" width="6" height="3" fill="#facc15"/>
    <rect x="6" y="2" width="4" height="1" fill="#fef08a"/>
    <rect x="5" y="4" width="6" height="1" fill="#eab308"/>
    <!-- Cyan jersey / torso -->
    <rect x="4" y="5" width="8" height="1" fill="#1e1b2e"/>
    <rect x="4" y="6" width="1" height="3" fill="#1e1b2e"/>
    <rect x="11" y="6" width="1" height="3" fill="#1e1b2e"/>
    <rect x="5" y="6" width="6" height="3" fill="#38bdf8"/>
    <rect x="6" y="6" width="4" height="2" fill="#7dd3fc"/>
    <!-- Arms / handlebars -->
    <rect x="2" y="7" width="2" height="1" fill="#1e1b2e"/>
    <rect x="12" y="7" width="2" height="1" fill="#1e1b2e"/>
    <rect x="3" y="8" width="2" height="1" fill="#f5d0a9"/>
    <rect x="11" y="8" width="2" height="1" fill="#f5d0a9"/>
    <!-- Purple shorts & bike frame -->
    <rect x="5" y="9" width="6" height="2" fill="#6d28d9"/>
    <rect x="4" y="9" width="1" height="2" fill="#1e1b2e"/>
    <rect x="11" y="9" width="1" height="2" fill="#1e1b2e"/>
    <rect x="7" y="10" width="2" height="4" fill="#1e1b2e"/>
    <rect x="7" y="11" width="2" height="2" fill="#ef4444"/>
    <!-- Pedals / feet -->
    <rect x="5" y="11" width="2" height="2" fill="#4c1d95"/>
    <rect x="9" y="11" width="2" height="2" fill="#4c1d95"/>
    <rect x="7" y="13" width="2" height="2" fill="#312e81"/>
  </svg>`;

  const walkSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="38" height="38" shape-rendering="crispEdges" style="filter:drop-shadow(0 3px 2px rgba(24,18,43,0.45))">
    <ellipse cx="8" cy="15" rx="4.5" ry="1.2" fill="rgba(24,18,43,0.35)"/>
    <!-- Red adventure cap -->
    <rect x="5" y="1" width="6" height="1" fill="#1e1b2e"/>
    <rect x="4" y="2" width="1" height="2" fill="#1e1b2e"/>
    <rect x="11" y="2" width="1" height="2" fill="#1e1b2e"/>
    <rect x="5" y="2" width="6" height="2" fill="#ef4444"/>
    <rect x="6" y="2" width="4" height="1" fill="#ffffff"/>
    <!-- Face -->
    <rect x="5" y="4" width="6" height="2" fill="#f5d0a9"/>
    <rect x="4" y="4" width="1" height="2" fill="#1e1b2e"/>
    <rect x="11" y="4" width="1" height="2" fill="#1e1b2e"/>
    <rect x="6" y="4" width="1" height="1" fill="#1e1b2e"/>
    <rect x="9" y="4" width="1" height="1" fill="#1e1b2e"/>
    <!-- Emerald adventure jacket -->
    <rect x="4" y="6" width="8" height="1" fill="#1e1b2e"/>
    <rect x="5" y="7" width="6" height="3" fill="#10b981"/>
    <rect x="4" y="7" width="1" height="3" fill="#1e1b2e"/>
    <rect x="11" y="7" width="1" height="3" fill="#1e1b2e"/>
    <rect x="7" y="7" width="2" height="3" fill="#fef08a"/>
    <!-- Indigo pants & boots -->
    <rect x="5" y="10" width="6" height="2" fill="#3b82f6"/>
    <rect x="5" y="12" width="2" height="2" fill="#1e1b2e"/>
    <rect x="9" y="12" width="2" height="2" fill="#1e1b2e"/>
  </svg>`;

  return sport === 'bike' ? bikeSvg : walkSvg;
}

/**
 * Creates a crisp 16x16 retro pixel-art SVG sprite icon for Leaflet markers.
 */
export function createPixelExplorerIcon(sport: 'bike' | 'walk'): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [38, 38],
    iconAnchor: [19, 32],
    html: getPixelExplorerSvg(sport),
  });
}
