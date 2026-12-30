import type { LocalActivity } from './activityParser';
import { haversineMeters } from './routeTimeline';

export type ProgressionTier = 'locked' | 'bronze' | 'silver' | 'gold' | 'platinum' | 'legend';

export type ExplorerRankId =
  | 'street_wanderer'
  | 'fog_seeker'
  | 'trail_scout'
  | 'quarter_mapper'
  | 'city_pathfinder'
  | 'horizon_voyager'
  | 'grand_cartographer'
  | 'world_chronicler';

export interface ExplorerRank {
  id: ExplorerRankId;
  minLevel: number;
  maxLevel: number | null;
  accentColor: string;
  tier: Exclude<ProgressionTier, 'locked'>;
}

export const EXPLORER_RANKS: ExplorerRank[] = [
  {
    id: 'street_wanderer',
    minLevel: 1,
    maxLevel: 4,
    accentColor: '#A97142',
    tier: 'bronze',
  },
  {
    id: 'fog_seeker',
    minLevel: 5,
    maxLevel: 9,
    accentColor: '#B87D4B',
    tier: 'bronze',
  },
  {
    id: 'trail_scout',
    minLevel: 10,
    maxLevel: 14,
    accentColor: '#7E8B99',
    tier: 'silver',
  },
  {
    id: 'quarter_mapper',
    minLevel: 15,
    maxLevel: 19,
    accentColor: '#94A3B8',
    tier: 'silver',
  },
  {
    id: 'city_pathfinder',
    minLevel: 20,
    maxLevel: 29,
    accentColor: '#D99B26',
    tier: 'gold',
  },
  {
    id: 'horizon_voyager',
    minLevel: 30,
    maxLevel: 39,
    accentColor: '#4B8FB3',
    tier: 'platinum',
  },
  {
    id: 'grand_cartographer',
    minLevel: 40,
    maxLevel: 49,
    accentColor: '#38BDF8',
    tier: 'platinum',
  },
  {
    id: 'world_chronicler',
    minLevel: 50,
    maxLevel: null,
    accentColor: '#F5B841',
    tier: 'legend',
  },
];

export const XP_RATES = {
  newStreetPerKm: 120,
  distancePerKm: 15,
  bikeNewStreetMultiplier: 0.5,
  bikeDistanceMultiplier: 0.4,
  catCappuccino: 75,
  catLimoncello: 150,
  masteryTierBonus: {
    locked: 0,
    bronze: 150,
    silver: 300,
    gold: 600,
    platinum: 1200,
    legend: 2500,
  } as Record<ProgressionTier, number>,
} as const;

export const MAX_STREAK_FREEZES = 2;
export const WEEKS_PER_STREAK_FREEZE = 4;

/**
 * Polynomial RPG XP curve:
 *   deltaXP(L) = round_to_50(150 * L^1.35)
 * Fast early hooks (Lv.1->2 = 150 XP), smooth mid-game, prestigious multi-year late game.
 */
export function xpRequiredForNextLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(level));
  return Math.max(50, Math.round((150 * Math.pow(safeLevel, 1.35)) / 50) * 50);
}

/**
 * Cumulative total XP required to reach `targetLevel` (Lv.1 = 0 XP).
 */
export function cumulativeXpForLevel(targetLevel: number): number {
  const safeLevel = Math.max(1, Math.floor(targetLevel));
  let total = 0;
  for (let lv = 1; lv < safeLevel; lv++) {
    total += xpRequiredForNextLevel(lv);
  }
  return total;
}

export function getExplorerRank(level: number): ExplorerRank {
  const safe = Math.max(1, Math.floor(level));
  for (let i = EXPLORER_RANKS.length - 1; i >= 0; i--) {
    if (safe >= EXPLORER_RANKS[i].minLevel) {
      return EXPLORER_RANKS[i];
    }
  }
  return EXPLORER_RANKS[0];
}

export function getNextExplorerRank(level: number): ExplorerRank | null {
  const current = getExplorerRank(level);
  const idx = EXPLORER_RANKS.findIndex((r) => r.id === current.id);
  if (idx < 0 || idx >= EXPLORER_RANKS.length - 1) return null;
  return EXPLORER_RANKS[idx + 1];
}

export interface ExplorerLevelState {
  level: number;
  totalXp: number;
  xpInCurrentLevel: number;
  xpForNextLevel: number;
  progress: number; // 0..1
  rank: ExplorerRank;
  nextRank: ExplorerRank | null;
}

export function resolveLevelFromXp(totalXp: number): ExplorerLevelState {
  const safeXp = Math.max(0, Math.floor(Number.isFinite(totalXp) ? totalXp : 0));
  let level = 1;
  let remaining = safeXp;

  // Hard safety cap at level 500 to prevent any pathological loop
  while (level < 500) {
    const needed = xpRequiredForNextLevel(level);
    if (remaining < needed) {
      const progress = needed > 0 ? Math.max(0, Math.min(1, remaining / needed)) : 0;
      return {
        level,
        totalXp: safeXp,
        xpInCurrentLevel: remaining,
        xpForNextLevel: needed,
        progress,
        rank: getExplorerRank(level),
        nextRank: getNextExplorerRank(level),
      };
    }
    remaining -= needed;
    level += 1;
  }

  const finalNeeded = xpRequiredForNextLevel(level);
  return {
    level,
    totalXp: safeXp,
    xpInCurrentLevel: Math.min(remaining, finalNeeded),
    xpForNextLevel: finalNeeded,
    progress: 1,
    rank: getExplorerRank(level),
    nextRank: null,
  };
}

export function tierForMasteryLevel(level: number, maxLevel: number): ProgressionTier {
  if (level <= 0) return 'locked';
  if (level >= maxLevel) return 'legend';
  const ratio = level / maxLevel;
  if (ratio <= 0.25) return 'bronze';
  if (ratio <= 0.5) return 'silver';
  if (ratio <= 0.75) return 'gold';
  return 'platinum';
}

export function xpBonusForMasteryLevel(level: number, maxLevel: number): number {
  const tier = tierForMasteryLevel(level, maxLevel);
  return XP_RATES.masteryTierBonus[tier];
}

export function computeMasteryBonusXp(
  badges: ReadonlyArray<{ level: number; maxLevel: number }>,
): number {
  let sum = 0;
  for (const b of badges) {
    const lv = Math.max(0, Math.min(b.maxLevel, Math.floor(b.level)));
    for (let i = 1; i <= lv; i++) {
      sum += xpBonusForMasteryLevel(i, b.maxLevel);
    }
  }
  return sum;
}

export function sportEffortMultiplier(
  sport: string | undefined,
  kind: 'distance' | 'new_streets',
): number {
  const normalized = (sport || '').toLowerCase();
  const isBike =
    normalized.includes('bike') ||
    normalized.includes('ride') ||
    normalized.includes('cycl') ||
    normalized.includes('velo');
  if (!isBike) return 1;
  return kind === 'new_streets'
    ? XP_RATES.bikeNewStreetMultiplier
    : XP_RATES.bikeDistanceMultiplier;
}

function fastActivityKm(coords: [number, number][]): number {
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

export interface XpBreakdown {
  newStreetsXp: number;
  distanceXp: number;
  masteryXp: number;
  encountersXp: number;
  questsXp: number;
  totalXp: number;
}

export interface ComputeUnifiedXpInput {
  activities: ReadonlyArray<Pick<LocalActivity, 'coordinates' | 'sport'>>;
  coveredCityMeters: number;
  recentNewKm?: number;
  badges: ReadonlyArray<{ level: number; maxLevel: number }>;
  catCounts: { cappuccino: number; limoncello: number };
  questXp: number;
}

/**
 * Computes the complete, transparent unified XP pool from all exploration sources.
 * Every source feeds into one deterministic total so users can inspect exact contributions.
 */
export function computeUnifiedXp(input: ComputeUnifiedXpInput): XpBreakdown {
  let distanceXpRaw = 0;
  let bikeShareMeters = 0;
  let totalActivityMeters = 0;

  for (const act of input.activities) {
    const km = fastActivityKm(act.coordinates);
    totalActivityMeters += km * 1000;
    const mult = sportEffortMultiplier(act.sport, 'distance');
    if (mult < 1) bikeShareMeters += km * 1000;
    distanceXpRaw += km * XP_RATES.distancePerKm * mult;
  }

  // Blend new-street multiplier by the user's bike share so cyclists don't trivially 5x walkers
  const bikeRatio = totalActivityMeters > 0 ? bikeShareMeters / totalActivityMeters : 0;
  const effectiveNewStreetMult = 1 - bikeRatio * (1 - XP_RATES.bikeNewStreetMultiplier);

  const uniqueNewKm = Math.max(
    Math.max(0, input.coveredCityMeters) / 1000,
    Math.max(0, input.recentNewKm ?? 0),
  );
  const newStreetsXp = Math.round(uniqueNewKm * XP_RATES.newStreetPerKm * effectiveNewStreetMult);
  const distanceXp = Math.round(distanceXpRaw);
  const masteryXp = computeMasteryBonusXp(input.badges);
  const encountersXp =
    Math.max(0, input.catCounts.cappuccino) * XP_RATES.catCappuccino +
    Math.max(0, input.catCounts.limoncello) * XP_RATES.catLimoncello;
  const questsXp = Math.max(0, Math.floor(input.questXp || 0));

  const totalXp = newStreetsXp + distanceXp + masteryXp + encountersXp + questsXp;
  return {
    newStreetsXp,
    distanceXp,
    masteryXp,
    encountersXp,
    questsXp,
    totalXp,
  };
}

export interface WeeklyStreakStats {
  currentWeeks: number;
  longestWeeks: number;
  activeThisWeek: boolean;
  freezesAvailable: number;
  freezesUsed: number;
  nextFreezeInWeeks: number;
}

function toMondayEpochWeek(date: Date): number {
  const localMidnight = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = localMidnight.getDay(); // 0 = Sun, 1 = Mon
  const diffToMonday = day === 0 ? -6 : 1 - day;
  localMidnight.setDate(localMidnight.getDate() + diffToMonday);
  const utcDay = Math.floor(
    Date.UTC(localMidnight.getFullYear(), localMidnight.getMonth(), localMidnight.getDate()) /
      86_400_000,
  );
  return Math.floor((utcDay + 3) / 7);
}

/**
 * Computes Strava-style Weekly Streaks (Mon-Sun) with earnable Streak Freezes
 * (1 freeze earned every 4 consecutive active weeks, capped at 2 stored).
 */
export function computeWeeklyStreak(
  activityDatesIso: ReadonlyArray<string>,
  now: Date = new Date(),
  bonusFreezes = 0,
): WeeklyStreakStats {
  const activeWeeks = new Set<number>();
  for (const iso of activityDatesIso) {
    if (!iso) continue;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) continue;
    activeWeeks.add(toMondayEpochWeek(d));
  }

  const currentWeek = toMondayEpochWeek(now);
  const activeThisWeek = activeWeeks.has(currentWeek);

  if (activeWeeks.size === 0) {
    return {
      currentWeeks: 0,
      longestWeeks: 0,
      activeThisWeek: false,
      freezesAvailable: Math.min(MAX_STREAK_FREEZES, Math.max(0, bonusFreezes)),
      freezesUsed: 0,
      nextFreezeInWeeks: WEEKS_PER_STREAK_FREEZE,
    };
  }

  const sorted = Array.from(activeWeeks).sort((a, b) => a - b);
  let freezes = Math.min(MAX_STREAK_FREEZES, Math.max(0, bonusFreezes));
  let freezesUsed = 0;
  let run = 0;
  let longestWeeks = 0;
  let consecutiveActiveSinceFreeze = 0;
  let lastStreakEndWeek = sorted[0];

  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i];
    if (i === 0) {
      run = 1;
      consecutiveActiveSinceFreeze = 1;
      lastStreakEndWeek = w;
    } else {
      const gap = w - sorted[i - 1] - 1;
      if (gap === 0) {
        run += 1;
        consecutiveActiveSinceFreeze += 1;
        if (consecutiveActiveSinceFreeze >= WEEKS_PER_STREAK_FREEZE) {
          if (freezes < MAX_STREAK_FREEZES) freezes += 1;
          consecutiveActiveSinceFreeze = 0;
        }
        lastStreakEndWeek = w;
      } else if (gap > 0 && gap <= freezes) {
        // Consume stored streak freezes to bridge rest/travel weeks
        freezes -= gap;
        freezesUsed += gap;
        run += 1;
        consecutiveActiveSinceFreeze = 1;
        lastStreakEndWeek = w;
      } else {
        run = 1;
        consecutiveActiveSinceFreeze = 1;
        lastStreakEndWeek = w;
      }
    }
    if (run > longestWeeks) longestWeeks = run;
  }

  // Check if the current streak is still alive (active this week, last week, or bridged by freeze)
  const gapToNow = currentWeek - lastStreakEndWeek;
  let currentWeeks = 0;
  if (gapToNow <= 1) {
    currentWeeks = run;
  } else if (gapToNow - 1 <= freezes) {
    // Still bridgeable by available freeze if user is active this week
    currentWeeks = run;
  }

  const nextFreezeInWeeks =
    freezes >= MAX_STREAK_FREEZES
      ? 0
      : Math.max(1, WEEKS_PER_STREAK_FREEZE - consecutiveActiveSinceFreeze);

  return {
    currentWeeks,
    longestWeeks,
    activeThisWeek,
    freezesAvailable: freezes,
    freezesUsed,
    nextFreezeInWeeks,
  };
}
