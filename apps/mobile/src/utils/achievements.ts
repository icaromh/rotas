import { filterValidCities, haversineMeters, type LocalActivity } from '@rotas/core';
import type { CachedCityAnalyticsRow } from '../storage/db';

const EARTH_CIRCUMFERENCE_KM = 40_075;
const UN_COUNTRIES_TOTAL = 195;

export interface AchievementBadge {
  id:
    | 'first_steps'
    | 'streak_3'
    | 'streak_7'
    | 'streak_30'
    | 'dist_50'
    | 'dist_250'
    | 'dist_1000'
    | 'world_circumference'
    | 'city_25'
    | 'city_50'
    | 'globetrotter'
    | 'countries_5'
    | 'countries_15'
    | 'countries_50'
    | 'world_195'
    | 'multisport';
  icon:
    | 'footsteps-outline'
    | 'flame-outline'
    | 'flame'
    | 'trophy-outline'
    | 'map-outline'
    | 'compass-outline'
    | 'earth-outline'
    | 'globe-outline'
    | 'flag-outline'
    | 'ribbon-outline'
    | 'medal-outline'
    | 'airplane-outline'
    | 'bicycle-outline';
  color: string;
  unlocked: boolean;
  progress: number; // 0..1
  currentText: string;
  targetText: string;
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
  badges: AchievementBadge[];
  unlockedCount: number;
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
  // Subsample very dense tracks for <5ms total calculation across 2,000+ routes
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
): ProgressStats {
  const now = new Date();
  const weekCutoffMs = now.getTime() - 7 * 86_400_000;
  const todayKey = toLocalDayKey(now);
  const todayEpoch = todayKey ? dayKeyToEpochDay(todayKey) : Math.floor(Date.now() / 86_400_000);

  const activeEpochDays = new Set<number>();
  const sportsUsed = new Set<string>();
  let totalKm = 0;
  let weeklyKm = 0;
  let weeklyActivities = 0;

  for (const act of activities) {
    const km = activityDistanceKm(act.coordinates);
    totalKm += km;
    if (act.sport) {
      const s = act.sport.toLowerCase();
      if (s.includes('bike') || s.includes('ride') || s.includes('cycl')) sportsUsed.add('bike');
      else if (s.includes('run')) sportsUsed.add('run');
      else if (s.includes('walk') || s.includes('hike')) sportsUsed.add('walk');
    }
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

  // Compute current & longest daily streaks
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
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

  const badges: AchievementBadge[] = [
    {
      id: 'first_steps',
      icon: 'footsteps-outline',
      color: '#4a6b46',
      unlocked: activities.length >= 1,
      progress: clamp01(activities.length / 1),
      currentText: `${Math.min(activities.length, 1)}`,
      targetText: '1',
    },
    {
      id: 'streak_3',
      icon: 'flame-outline',
      color: '#ea580c',
      unlocked: effectiveStreak >= 3,
      progress: clamp01(effectiveStreak / 3),
      currentText: `${Math.min(effectiveStreak, 3)}d`,
      targetText: '3d',
    },
    {
      id: 'streak_7',
      icon: 'flame',
      color: '#dc2626',
      unlocked: effectiveStreak >= 7,
      progress: clamp01(effectiveStreak / 7),
      currentText: `${Math.min(effectiveStreak, 7)}d`,
      targetText: '7d',
    },
    {
      id: 'streak_30',
      icon: 'trophy-outline',
      color: '#d97706',
      unlocked: effectiveStreak >= 30,
      progress: clamp01(effectiveStreak / 30),
      currentText: `${Math.min(effectiveStreak, 30)}d`,
      targetText: '30d',
    },
    {
      id: 'dist_50',
      icon: 'map-outline',
      color: '#2563eb',
      unlocked: totalKm >= 50,
      progress: clamp01(totalKm / 50),
      currentText: `${Math.min(Math.round(totalKm), 50)} km`,
      targetText: '50 km',
    },
    {
      id: 'dist_250',
      icon: 'compass-outline',
      color: '#0284c7',
      unlocked: totalKm >= 250,
      progress: clamp01(totalKm / 250),
      currentText: `${Math.min(Math.round(totalKm), 250)} km`,
      targetText: '250 km',
    },
    {
      id: 'dist_1000',
      icon: 'earth-outline',
      color: '#7c3aed',
      unlocked: totalKm >= 1000,
      progress: clamp01(totalKm / 1000),
      currentText: `${Math.min(Math.round(totalKm), 1000)} km`,
      targetText: '1000 km',
    },
    {
      id: 'world_circumference',
      icon: 'globe-outline',
      color: '#0f766e',
      unlocked: totalKm >= EARTH_CIRCUMFERENCE_KM,
      progress: clamp01(totalKm / EARTH_CIRCUMFERENCE_KM),
      currentText: `${Math.min(Math.round(totalKm), EARTH_CIRCUMFERENCE_KM)} km`,
      targetText: '40,075 km',
    },
    {
      id: 'city_25',
      icon: 'ribbon-outline',
      color: '#16a34a',
      unlocked: maxCityPct >= 25,
      progress: clamp01(maxCityPct / 25),
      currentText: `${Math.min(maxCityPct, 25).toFixed(0)}%`,
      targetText: '25%',
    },
    {
      id: 'city_50',
      icon: 'medal-outline',
      color: '#15803d',
      unlocked: maxCityPct >= 50,
      progress: clamp01(maxCityPct / 50),
      currentText: `${Math.min(maxCityPct, 50).toFixed(0)}%`,
      targetText: '50%',
    },
    {
      id: 'globetrotter',
      icon: 'airplane-outline',
      color: '#0d9488',
      unlocked: validCities.length >= 3,
      progress: clamp01(validCities.length / 3),
      currentText: `${Math.min(validCities.length, 3)}`,
      targetText: '3',
    },
    {
      id: 'countries_5',
      icon: 'flag-outline',
      color: '#0284c7',
      unlocked: countriesCount >= 5,
      progress: clamp01(countriesCount / 5),
      currentText: `${Math.min(countriesCount, 5)}`,
      targetText: '5',
    },
    {
      id: 'countries_15',
      icon: 'flag-outline',
      color: '#2563eb',
      unlocked: countriesCount >= 15,
      progress: clamp01(countriesCount / 15),
      currentText: `${Math.min(countriesCount, 15)}`,
      targetText: '15',
    },
    {
      id: 'countries_50',
      icon: 'flag-outline',
      color: '#7c3aed',
      unlocked: countriesCount >= 50,
      progress: clamp01(countriesCount / 50),
      currentText: `${Math.min(countriesCount, 50)}`,
      targetText: '50',
    },
    {
      id: 'world_195',
      icon: 'globe-outline',
      color: '#b45309',
      unlocked: countriesCount >= UN_COUNTRIES_TOTAL,
      progress: clamp01(countriesCount / UN_COUNTRIES_TOTAL),
      currentText: `${Math.min(countriesCount, UN_COUNTRIES_TOTAL)}`,
      targetText: `${UN_COUNTRIES_TOTAL}`,
    },
    {
      id: 'multisport',
      icon: 'bicycle-outline',
      color: '#4f46e5',
      unlocked: sportsUsed.size >= 3,
      progress: clamp01(sportsUsed.size / 3),
      currentText: `${sportsUsed.size}`,
      targetText: '3',
    },
  ];

  return {
    currentStreakDays,
    longestStreakDays,
    weeklyKm,
    weeklyActivities,
    totalKm,
    totalActivities: activities.length,
    citiesCount: validCities.length,
    countriesCount,
    badges,
    unlockedCount: badges.filter((b) => b.unlocked).length,
  };
}
