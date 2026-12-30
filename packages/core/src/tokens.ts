/**
 * Rotas — "Cartógrafo de Bolso" (Pocket Cartographer) Design Tokens
 * Shared across Web PWA (`src/`) and iOS/Android (`apps/mobile/`).
 * Cohesive field-atlas / exploration RPG palette with strict semantic color roles.
 */
export const COLORS = {
  // Surfaces & Neutrals (Paper & Ink)
  bgCanvas: '#F7F4EE',
  bgSurface: '#FFFFFF',
  bgSurfaceMuted: '#EFEAE0',
  bgIconNeutral: '#F2EDE4',
  bgInk: '#1C1B18',
  bgOverlayPaper: 'rgba(247, 244, 238, 0.94)',

  // Text
  textPrimary: '#1C1B18',
  textSecondary: '#66625A',
  textTertiary: '#9A948A',
  textInverse: '#FFFFFF',

  // Borders
  borderSubtle: '#E6E0D6',

  // Functional Accents (Restricted Usage)
  brandPrimary: '#3F5E45',
  brandPrimarySoft: '#E7EFE8',
  rewardGold: '#D99B26',
  rewardGoldSoft: '#FAF0DA',
  rewardGoldText: '#8C6212',
  mapRoute: '#E05A47',
  danger: '#B84A39',
  dangerSoft: '#FBF0EE',

  // Tier Metals (Badges & Encounter Coins only)
  metalBronze: '#A97142',
  metalSilver: '#7E8B99',
  metalGold: '#D99B26',
  metalPlatinum: '#4B8FB3',
  metalLegendBg: '#1C1B18',
  metalLockedBg: '#EFEAE0',
} as const;

export const RADIUS = {
  sheet: 24,
  card: 16,
  row: 14,
  input: 12,
  pill: 999,
} as const;

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;
