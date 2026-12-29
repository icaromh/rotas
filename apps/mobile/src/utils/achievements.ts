import { filterValidCities, haversineMeters, type LocalActivity } from '@rotas/core';
import type { CachedCityAnalyticsRow } from '../storage/db';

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
  weeklyKm: number;
  weeklyActivities: number;
  totalKm: number;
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
}

export function getTierVisuals(tier: MasteryTier): TierVisuals {
  switch (tier) {
    case 'bronze':
      return {
        bg: '#8c4a27',
        bgInner: '#b86b3a',
        border: '#e0a070',
        glow: 'rgba(217, 119, 6, 0.45)',
        accent: '#f59e0b',
        text: '#fef3c7',
      };
    case 'silver':
      return {
        bg: '#475569',
        bgInner: '#94a3b8',
        border: '#e2e8f0',
        glow: 'rgba(148, 163, 184, 0.45)',
        accent: '#cbd5e1',
        text: '#f8fafc',
      };
    case 'gold':
      return {
        bg: '#b45309',
        bgInner: '#eab308',
        border: '#fef08a',
        glow: 'rgba(250, 204, 21, 0.5)',
        accent: '#facc15',
        text: '#fefce8',
      };
    case 'platinum':
      return {
        bg: '#0369a1',
        bgInner: '#38bdf8',
        border: '#bae6fd',
        glow: 'rgba(56, 189, 248, 0.5)',
        accent: '#38bdf8',
        text: '#f0f9ff',
      };
    case 'legend':
      return {
        bg: '#1c1917',
        bgInner: '#292524',
        border: '#fbbf24',
        glow: 'rgba(251, 191, 36, 0.55)',
        accent: '#fbbf24',
        text: '#fef3c7',
      };
    default:
      return {
        bg: '#292524',
        bgInner: '#44403c',
        border: '#57534e',
        glow: 'rgba(120, 113, 108, 0.25)',
        accent: '#a8a29e',
        text: '#d6d3d1',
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
    thresholds: [5, 10, 15, 25, 35, 50, 60, 70, 80, 90, 95, 100],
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
  if (level <= 0) return 'locked';
  if (level >= maxLevel) return 'legend';
  const ratio = level / maxLevel;
  if (ratio <= 0.25) return 'bronze';
  if (ratio <= 0.5) return 'silver';
  if (ratio <= 0.75) return 'gold';
  return 'platinum';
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
  cities: CachedCityAnalyticsRow[],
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
  const maxCityPct = validCities.reduce((best, c) => {
    const pct = c.totalMeters > 0 ? (c.coveredMeters / c.totalMeters) * 100 : 0;
    return Math.max(best, pct);
  }, 0);
  const effectiveStreak = Math.max(currentStreakDays, longestStreakDays);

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
    weeklyKm,
    weeklyActivities,
    totalKm,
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
