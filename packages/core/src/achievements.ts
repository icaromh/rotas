import { filterValidCities } from './cityProgress';
import { haversineMeters } from './routeTimeline';
import {
  computeWeeklyStreak,
  tierForMasteryLevel,
  xpBonusForMasteryLevel,
  type WeeklyStreakStats,
} from './progression';
import type { LocalActivity } from './activityParser';

export interface CityProgressInput {
  country?: string | null;
  coveredMeters: number;
  totalMeters: number;
}

export type MasteryTrackId =
  | 'distance'
  | 'streak'
  | 'city_mastery'
  | 'cities'
  | 'countries'
  | 'activities'
  | 'encounters';

export type MasteryTier = 'locked' | 'bronze' | 'silver' | 'gold' | 'platinum' | 'legend';

export type MasteryIconName =
  | 'footsteps-outline'
  | 'flame'
  | 'ribbon-outline'
  | 'map-outline'
  | 'globe-outline'
  | 'trophy-outline'
  | 'paw-outline';

export interface MasteryTierMilestone {
  tier: Exclude<MasteryTier, 'locked'>;
  minLevel: number;
  maxLevel: number;
  targetThreshold: number;
  thresholdText: string;
  reached: boolean;
  xpBonus: number;
}

export interface MasteryBadge {
  id: MasteryTrackId;
  icon: MasteryIconName;
  level: number;
  maxLevel: number;
  tier: MasteryTier;
  color: string;
  unlocked: boolean;
  progress: number; // 0..1 toward next level (1 when maxed)
  currentValue: number;
  currentThreshold: number;
  nextThreshold: number | null;
  currentText: string;
  targetText: string;
  milestoneText: string; // human-readable threshold for current level (e.g. "100 km")
  nextLevelXpBonus: number;
  tierMilestones: MasteryTierMilestone[];
}

export interface MasteryLevelUp {
  id: MasteryTrackId;
  icon: MasteryIconName;
  level: number;
  previousLevel: number;
  tier: MasteryTier;
  milestoneText: string;
  unlockedAtLabel: string;
}

export interface ProgressStats {
  currentStreakDays: number;
  longestStreakDays: number;
  weeklyStreak: WeeklyStreakStats;
  weeklyKm: number;
  weeklyActivities: number;
  totalKm: number;
  coveredCityMeters: number;
  totalActivities: number;
  citiesCount: number;
  countriesCount: number;
  explorerLevel: number;
  maxExplorerLevel: number;
  badges: MasteryBadge[];
  unlockedCount: number;
}

export interface TierVisuals {
  bg: string;
  bgInner: string;
  border: string;
  glow: string;
  accent: string;
  text: string;
  metalLight: string;
  metalMid: string;
  metalDark: string;
  rimLight: string;
  rimDark: string;
  softBg: string;
  softBorder: string;
  inkText: string;
}

export function getTierVisuals(tier: MasteryTier): TierVisuals {
  switch (tier) {
    case 'bronze':
      return {
        bg: '#A97142',
        bgInner: '#8E5A31',
        border: '#D6B08E',
        glow: 'rgba(169, 113, 66, 0.35)',
        accent: '#A97142',
        text: '#FFFFFF',
        metalLight: '#D4A173',
        metalMid: '#A97142',
        metalDark: '#734723',
        rimLight: '#EAD0B5',
        rimDark: '#693F1E',
        softBg: '#F7EFE7',
        softBorder: '#E5CEB8',
        inkText: '#7C4F29',
      };
    case 'silver':
      return {
        bg: '#7E8B99',
        bgInner: '#687583',
        border: '#CBD4DE',
        glow: 'rgba(126, 139, 153, 0.35)',
        accent: '#7E8B99',
        text: '#FFFFFF',
        metalLight: '#C5CFD9',
        metalMid: '#8693A1',
        metalDark: '#566270',
        rimLight: '#E4EAF0',
        rimDark: '#4D5865',
        softBg: '#EFF2F5',
        softBorder: '#D4DCE4',
        inkText: '#495461',
      };
    case 'gold':
      return {
        bg: '#D99B26',
        bgInner: '#BE8318',
        border: '#F0D28A',
        glow: 'rgba(217, 155, 38, 0.42)',
        accent: '#D99B26',
        text: '#FFFFFF',
        metalLight: '#F6D377',
        metalMid: '#D99B26',
        metalDark: '#9A680E',
        rimLight: '#FCE8B2',
        rimDark: '#8B5D0C',
        softBg: '#FAF0DA',
        softBorder: '#ECD49A',
        inkText: '#8C6212',
      };
    case 'platinum':
      return {
        bg: '#4B8FB3',
        bgInner: '#3A799B',
        border: '#A7D0E6',
        glow: 'rgba(75, 143, 179, 0.42)',
        accent: '#4B8FB3',
        text: '#FFFFFF',
        metalLight: '#9AD0EA',
        metalMid: '#4B8FB3',
        metalDark: '#2A5E7C',
        rimLight: '#D4ECF8',
        rimDark: '#24526D',
        softBg: '#EBF4F9',
        softBorder: '#BFDCEC',
        inkText: '#2A5E7C',
      };
    case 'legend':
      return {
        bg: '#1C1B18',
        bgInner: '#141311',
        border: '#D99B26',
        glow: 'rgba(217, 155, 38, 0.5)',
        accent: '#D99B26',
        text: '#FAF0DA',
        metalLight: '#36332E',
        metalMid: '#1C1B18',
        metalDark: '#0D0C0B',
        rimLight: '#F6D377',
        rimDark: '#9A680E',
        softBg: '#F4EEE1',
        softBorder: '#DFC58A',
        inkText: '#1C1B18',
      };
    default:
      return {
        bg: '#EFEAE0',
        bgInner: '#E4DDD0',
        border: '#D6CFC2',
        glow: 'rgba(154, 148, 138, 0.18)',
        accent: '#9A948A',
        text: '#7A746B',
        metalLight: '#F4F0E7',
        metalMid: '#EAE4D8',
        metalDark: '#DDD6C8',
        rimLight: '#D8D1C4',
        rimDark: '#C8C0B2',
        softBg: '#F2EDE4',
        softBorder: '#E6E0D6',
        inkText: '#66625A',
      };
  }
}

interface MasteryTrackConfig {
  id: MasteryTrackId;
  icon: MasteryIconName;
  thresholds: number[];
  formatValue: (v: number) => string;
}

const MASTERY_TRACKS: MasteryTrackConfig[] = [
  {
    id: 'distance',
    icon: 'footsteps-outline',
    // Bronze (1-5): 10..200 km | Silver (6-10): 350..1.5k | Gold (11-15): 2.5k..15k | Platinum (16-19): 20k..35k | Legend (20): 40,075 km Around the World
    thresholds: [
      10, 25, 50, 100, 200, 350, 500, 750, 1000, 1500, 2500, 4000, 6000, 10000, 15000, 20000, 25000,
      30000, 35000, 40075,
    ],
    formatValue: (v) => `${Math.round(v).toLocaleString()} km`,
  },
  {
    id: 'streak',
    icon: 'flame',
    thresholds: [1, 3, 7, 14, 30, 60, 100, 150, 200, 275, 365, 500],
    formatValue: (v) => `${Math.round(v)}d`,
  },
  {
    id: 'city_mastery',
    icon: 'ribbon-outline',
    // Early 1% and 2% hooks so large cities (Barcelona, Lisboa, Sao Paulo) reward early exploration
    thresholds: [1, 2, 5, 10, 15, 25, 35, 50, 65, 80, 90, 100],
    formatValue: (v) => `${Math.round(v)}%`,
  },
  {
    id: 'cities',
    icon: 'map-outline',
    thresholds: [1, 3, 5, 10, 15, 25, 40, 60, 100, 150, 250, 500],
    formatValue: (v) => `${Math.round(v)}`,
  },
  {
    id: 'countries',
    icon: 'globe-outline',
    thresholds: [1, 2, 5, 10, 15, 25, 40, 60, 100, 140, 175, 195],
    formatValue: (v) => `${Math.round(v)}`,
  },
  {
    id: 'activities',
    icon: 'trophy-outline',
    thresholds: [1, 5, 15, 30, 50, 100, 250, 500, 1000, 2000, 3500, 5000],
    formatValue: (v) => `${Math.round(v).toLocaleString()}`,
  },
  {
    id: 'encounters',
    icon: 'paw-outline',
    thresholds: [1, 3, 5, 10, 15, 25, 40, 60, 100, 150],
    formatValue: (v) => `${Math.round(v)}`,
  },
];

export function tierForLevel(level: number, maxLevel: number): MasteryTier {
  return tierForMasteryLevel(level, maxLevel);
}

function buildTierMilestones(
  cfg: MasteryTrackConfig,
  currentLevel: number,
): MasteryTierMilestone[] {
  const { thresholds, formatValue } = cfg;
  const maxLevel = thresholds.length;
  const tierOrder: Exclude<MasteryTier, 'locked'>[] = [
    'bronze',
    'silver',
    'gold',
    'platinum',
    'legend',
  ];
  const groups = new Map<Exclude<MasteryTier, 'locked'>, number[]>();
  for (let lv = 1; lv <= maxLevel; lv++) {
    const t = tierForLevel(lv, maxLevel);
    if (t === 'locked') continue;
    const arr = groups.get(t) ?? [];
    arr.push(lv);
    groups.set(t, arr);
  }
  const milestones: MasteryTierMilestone[] = [];
  for (const tier of tierOrder) {
    const levels = groups.get(tier);
    if (!levels || levels.length === 0) continue;
    const minLevel = levels[0];
    const maxLv = levels[levels.length - 1];
    const targetThreshold = thresholds[minLevel - 1];
    milestones.push({
      tier,
      minLevel,
      maxLevel: maxLv,
      targetThreshold,
      thresholdText: formatValue(targetThreshold),
      reached: currentLevel >= minLevel,
      xpBonus: xpBonusForMasteryLevel(minLevel, maxLevel),
    });
  }
  return milestones;
}

function evaluateTrack(cfg: MasteryTrackConfig, value: number): MasteryBadge {
  const { thresholds } = cfg;
  let level = 0;
  for (let i = 0; i < thresholds.length; i++) {
    if (value >= thresholds[i]) {
      level = i + 1;
    } else {
      break;
    }
  }
  const maxLevel = thresholds.length;
  const tier = tierForLevel(level, maxLevel);
  const currentThreshold = level > 0 ? thresholds[level - 1] : 0;
  const nextThreshold = level < maxLevel ? thresholds[level] : null;

  let progress = 1;
  if (nextThreshold !== null) {
    const span = Math.max(1e-6, nextThreshold - currentThreshold);
    progress = Math.max(0, Math.min(1, (value - currentThreshold) / span));
  }

  const visuals = getTierVisuals(tier);
  const nextLevelXpBonus = nextThreshold !== null ? xpBonusForMasteryLevel(level + 1, maxLevel) : 0;

  return {
    id: cfg.id,
    icon: cfg.icon,
    level,
    maxLevel,
    tier,
    color: visuals.accent,
    unlocked: level >= 1,
    progress,
    currentValue: value,
    currentThreshold,
    nextThreshold,
    currentText: cfg.formatValue(value),
    targetText: cfg.formatValue(nextThreshold ?? thresholds[maxLevel - 1]),
    milestoneText: cfg.formatValue(level > 0 ? currentThreshold : thresholds[0]),
    nextLevelXpBonus,
    tierMilestones: buildTierMilestones(cfg, level),
  };
}

function toLocalDayKey(isoOrDate: string | Date): string | null {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dayKeyToEpochDay(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
}

function activityDistanceKm(coords: [number, number][]): number {
  if (!coords || coords.length < 2) return 0;
  const step = coords.length > 400 ? Math.ceil(coords.length / 400) : 1;
  let meters = 0;
  let prev = coords[0];
  for (let i = step; i < coords.length; i += step) {
    const cur = coords[i];
    const seg = haversineMeters({ lat: prev[1], lng: prev[0] }, { lat: cur[1], lng: cur[0] });
    if (seg < 5000) meters += seg;
    prev = cur;
  }
  const last = coords[coords.length - 1];
  if (prev !== last) {
    const seg = haversineMeters({ lat: prev[1], lng: prev[0] }, { lat: last[1], lng: last[0] });
    if (seg < 5000) meters += seg;
  }
  return meters / 1000;
}

export function computeProgressStats(
  activities: LocalActivity[],
  cities: CityProgressInput[],
  encountersCount = 0,
): ProgressStats {
  const now = new Date();
  const weekCutoffMs = now.getTime() - 7 * 86_400_000;
  const todayKey = toLocalDayKey(now);
  const todayEpoch = todayKey ? dayKeyToEpochDay(todayKey) : Math.floor(Date.now() / 86_400_000);

  const activeEpochDays = new Set<number>();
  let totalKm = 0;
  let weeklyKm = 0;
  let weeklyActivities = 0;

  for (const act of activities) {
    const km = activityDistanceKm(act.coordinates);
    totalKm += km;
    const dayKey = toLocalDayKey(act.importedAt);
    if (dayKey) {
      activeEpochDays.add(dayKeyToEpochDay(dayKey));
    }
    const ts = Date.parse(act.importedAt);
    if (Number.isFinite(ts) && ts >= weekCutoffMs) {
      weeklyKm += km;
      weeklyActivities += 1;
    }
  }

  const sortedDays = Array.from(activeEpochDays).sort((a, b) => a - b);
  let longestStreakDays = 0;
  let run = 0;
  for (let i = 0; i < sortedDays.length; i++) {
    if (i === 0 || sortedDays[i] === sortedDays[i - 1] + 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreakDays) longestStreakDays = run;
  }

  let currentStreakDays = 0;
  let cursor = activeEpochDays.has(todayEpoch)
    ? todayEpoch
    : activeEpochDays.has(todayEpoch - 1)
      ? todayEpoch - 1
      : -1;
  while (cursor >= 0 && activeEpochDays.has(cursor)) {
    currentStreakDays += 1;
    cursor -= 1;
  }

  const validCities = filterValidCities(cities);
  const countriesCount = new Set(validCities.map((c) => c.country!.trim().toUpperCase())).size;
  const coveredCityMeters = validCities.reduce(
    (sum, c) => sum + Math.max(0, c.coveredMeters || 0),
    0,
  );
  const maxCityPct = validCities.reduce((best, c) => {
    const pct = c.totalMeters > 0 ? (c.coveredMeters / c.totalMeters) * 100 : 0;
    return Math.max(best, pct);
  }, 0);
  const effectiveStreak = Math.max(currentStreakDays, longestStreakDays);
  const weeklyStreak = computeWeeklyStreak(
    activities.map((a) => a.importedAt),
    now,
  );

  const valuesById: Record<MasteryTrackId, number> = {
    distance: totalKm,
    streak: effectiveStreak,
    city_mastery: maxCityPct,
    cities: validCities.length,
    countries: countriesCount,
    activities: activities.length,
    encounters: encountersCount,
  };

  const badges = MASTERY_TRACKS.map((cfg) => evaluateTrack(cfg, valuesById[cfg.id]));
  const explorerLevel = badges.reduce((sum, b) => sum + b.level, 0);
  const maxExplorerLevel = badges.reduce((sum, b) => sum + b.maxLevel, 0);

  return {
    currentStreakDays,
    longestStreakDays,
    weeklyStreak,
    weeklyKm,
    weeklyActivities,
    totalKm,
    coveredCityMeters,
    totalActivities: activities.length,
    citiesCount: validCities.length,
    countriesCount,
    explorerLevel,
    maxExplorerLevel,
    badges,
    unlockedCount: badges.filter((b) => b.unlocked).length,
  };
}

/**
 * Compares before/after ProgressStats and returns every mastery track that gained at least 1 level.
 */
export function diffMasteryLevelUps(
  before: ProgressStats,
  after: ProgressStats,
  dateLabel?: string,
): MasteryLevelUp[] {
  const beforeById = new Map(before.badges.map((b) => [b.id, b.level]));
  const unlockedAtLabel =
    dateLabel || new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const ups: MasteryLevelUp[] = [];
  for (const b of after.badges) {
    const prev = beforeById.get(b.id) ?? 0;
    if (b.level > prev) {
      ups.push({
        id: b.id,
        icon: b.icon,
        level: b.level,
        previousLevel: prev,
        tier: b.tier,
        milestoneText: b.milestoneText,
        unlockedAtLabel,
      });
    }
  }
  return ups;
}
