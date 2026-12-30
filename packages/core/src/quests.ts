import type { LocalActivity } from './activityParser';
import { haversineMeters } from './routeTimeline';
import type { MasteryBadge } from './achievements';

export interface QuestImpactInput {
  dateIso: string;
  newKm: number;
}

export interface QuestEncounterInput {
  discoveredAt?: string | null;
}

export type QuestScope = 'daily' | 'weekly';
export type QuestStatus = 'in_progress' | 'claimable' | 'claimed';
export type BadgeFilter = 'all' | 'near_unlock' | 'maxed';

export type QuestIconName =
  | 'footsteps-outline'
  | 'compass-outline'
  | 'navigate-outline'
  | 'flame'
  | 'bicycle-outline'
  | 'calendar-outline'
  | 'map-outline'
  | 'paw-outline';

export interface QuestItem {
  id: string;
  scope: QuestScope;
  titleKey: string;
  descKey: string;
  current: number;
  target: number;
  unit?: 'km' | 'm' | 'days' | 'sessions' | 'cats';
  rewardXp: number;
  status: QuestStatus;
  icon: QuestIconName;
  tintBg: string;
  tintColor: string;
}

export const QUEST_XP_PER_LEVEL = 100;

export function getLocalDayKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns the local Monday-anchored week key (e.g. "2026-12-28") so weekly quests
 * reset cleanly every Monday at 00:00 local time.
 */
export function getLocalWeekKey(date: Date = new Date()): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMonday);
  return getLocalDayKey(d);
}

export function getQuestPeriodKey(scope: QuestScope, now: Date = new Date()): string {
  return scope === 'daily' ? `daily:${getLocalDayKey(now)}` : `weekly:${getLocalWeekKey(now)}`;
}

export function getMsUntilReset(scope: QuestScope, now: Date = new Date()): number {
  if (scope === 'daily') {
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    return Math.max(0, nextMidnight.getTime() - now.getTime());
  }
  const day = now.getDay();
  const daysUntilMonday = day === 0 ? 1 : 8 - day;
  const nextMonday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + daysUntilMonday,
    0,
    0,
    0,
    0,
  );
  return Math.max(0, nextMonday.getTime() - now.getTime());
}

export function formatResetCountdown(scope: QuestScope, now: Date = new Date()): string {
  const totalMinutes = Math.max(1, Math.ceil(getMsUntilReset(scope, now) / 60_000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) {
    return `${days}d ${String(hours).padStart(2, '0')}h`;
  }
  return `${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`;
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

function isSameLocalDay(iso: string, dayKey: string): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return getLocalDayKey(d) === dayKey;
}

function isInCurrentLocalWeek(iso: string, weekStartMs: number): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return d.getTime() >= weekStartMs;
}

function resolveStatus(current: number, target: number, isClaimed: boolean): QuestStatus {
  if (isClaimed) return 'claimed';
  if (current >= target) return 'claimable';
  return 'in_progress';
}

export function sortQuests(quests: QuestItem[]): QuestItem[] {
  const rank = (status: QuestStatus): number => {
    if (status === 'claimable') return 0;
    if (status === 'in_progress') return 1;
    return 2;
  };
  return [...quests].sort((a, b) => {
    const rDiff = rank(a.status) - rank(b.status);
    if (rDiff !== 0) return rDiff;
    const pctA = a.target > 0 ? Math.min(1, a.current / a.target) : 0;
    const pctB = b.target > 0 ? Math.min(1, b.current / b.target) : 0;
    if (pctB !== pctA) return pctB - pctA;
    return b.rewardXp - a.rewardXp;
  });
}

export function sortAndFilterBadges(badges: MasteryBadge[], filter: BadgeFilter): MasteryBadge[] {
  const filtered = badges.filter((b) => {
    if (filter === 'maxed') return b.nextThreshold === null;
    if (filter === 'near_unlock') return b.nextThreshold !== null && b.progress >= 0.5;
    return true;
  });
  return [...filtered].sort((a, b) => {
    const aMaxed = a.nextThreshold === null ? 1 : 0;
    const bMaxed = b.nextThreshold === null ? 1 : 0;
    if (aMaxed !== bMaxed) return aMaxed - bMaxed;
    if (b.progress !== a.progress) return b.progress - a.progress;
    return b.level - a.level;
  });
}

export function formatQuestProgress(quest: QuestItem): string {
  const cur = Math.min(quest.current, quest.target);
  if (quest.unit === 'km') {
    const curStr = cur >= 10 ? cur.toFixed(1) : cur.toFixed(1);
    const tgtStr = Number.isInteger(quest.target)
      ? quest.target.toFixed(0)
      : quest.target.toFixed(1);
    return `${curStr} / ${tgtStr} km`;
  }
  if (quest.unit === 'm') {
    return `${Math.round(cur)} / ${Math.round(quest.target)} m`;
  }
  return `${Math.floor(cur)} / ${Math.round(quest.target)}`;
}

export interface ComputeQuestsInput {
  activities: LocalActivity[];
  recentImpacts: QuestImpactInput[];
  catEncounters: QuestEncounterInput[];
  currentStreakDays: number;
  claimedQuests: Record<string, string[]>;
  now?: Date;
}

export function computeQuests(input: ComputeQuestsInput): {
  daily: QuestItem[];
  weekly: QuestItem[];
} {
  const now = input.now ?? new Date();
  const todayKey = getLocalDayKey(now);
  const dailyPeriod = getQuestPeriodKey('daily', now);
  const weeklyPeriod = getQuestPeriodKey('weekly', now);

  const weekStartDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = weekStartDate.getDay();
  weekStartDate.setDate(weekStartDate.getDate() + (day === 0 ? -6 : 1 - day));
  weekStartDate.setHours(0, 0, 0, 0);
  const weekStartMs = weekStartDate.getTime();

  let sessionsToday = 0;
  let kmToday = 0;
  let kmThisWeek = 0;
  const activeWeekDays = new Set<string>();

  for (const act of input.activities) {
    if (!act.importedAt) continue;
    const isToday = isSameLocalDay(act.importedAt, todayKey);
    const isThisWeek = isInCurrentLocalWeek(act.importedAt, weekStartMs);
    if (!isToday && !isThisWeek) continue;

    const km = activityDistanceKm(act.coordinates);
    if (isToday) {
      sessionsToday += 1;
      kmToday += km;
    }
    if (isThisWeek) {
      kmThisWeek += km;
      const d = new Date(act.importedAt);
      if (!Number.isNaN(d.getTime())) {
        activeWeekDays.add(getLocalDayKey(d));
      }
    }
  }

  let newKmToday = 0;
  let newKmThisWeek = 0;
  for (const impact of input.recentImpacts) {
    if (!impact.dateIso || impact.newKm <= 0) continue;
    if (isSameLocalDay(impact.dateIso, todayKey)) {
      newKmToday += impact.newKm;
    }
    if (isInCurrentLocalWeek(impact.dateIso, weekStartMs)) {
      newKmThisWeek += impact.newKm;
    }
  }

  let catsFoundThisWeek = 0;
  for (const enc of input.catEncounters) {
    if (enc.discoveredAt && isInCurrentLocalWeek(enc.discoveredAt, weekStartMs)) {
      catsFoundThisWeek += 1;
    }
  }

  const claimedDaily = new Set(input.claimedQuests[dailyPeriod] ?? []);
  const claimedWeekly = new Set(input.claimedQuests[weeklyPeriod] ?? []);

  const streakAliveToday = sessionsToday > 0 && input.currentStreakDays > 0 ? 1 : 0;

  const dailyRaw: QuestItem[] = [
    {
      id: 'daily_session',
      scope: 'daily',
      titleKey: 'quests.items.daily_session',
      descKey: 'quests.itemDescs.daily_session',
      current: sessionsToday,
      target: 1,
      unit: 'sessions',
      rewardXp: 25,
      status: resolveStatus(sessionsToday, 1, claimedDaily.has('daily_session')),
      icon: 'footsteps-outline',
      tintBg: '#e7f5e5',
      tintColor: '#2f5d32',
    },
    {
      id: 'daily_new_streets',
      scope: 'daily',
      titleKey: 'quests.items.daily_new_streets',
      descKey: 'quests.itemDescs.daily_new_streets',
      current: Math.round(newKmToday * 1000),
      target: 500,
      unit: 'm',
      rewardXp: 60,
      status: resolveStatus(
        Math.round(newKmToday * 1000),
        500,
        claimedDaily.has('daily_new_streets'),
      ),
      icon: 'compass-outline',
      tintBg: '#e0f2fe',
      tintColor: '#0369a1',
    },
    {
      id: 'daily_distance',
      scope: 'daily',
      titleKey: 'quests.items.daily_distance',
      descKey: 'quests.itemDescs.daily_distance',
      current: Number(kmToday.toFixed(2)),
      target: 3,
      unit: 'km',
      rewardXp: 35,
      status: resolveStatus(kmToday, 3, claimedDaily.has('daily_distance')),
      icon: 'navigate-outline',
      tintBg: '#ede9fe',
      tintColor: '#6d28d9',
    },
    {
      id: 'daily_streak',
      scope: 'daily',
      titleKey: 'quests.items.daily_streak',
      descKey: 'quests.itemDescs.daily_streak',
      current: streakAliveToday,
      target: 1,
      unit: 'days',
      rewardXp: 25,
      status: resolveStatus(streakAliveToday, 1, claimedDaily.has('daily_streak')),
      icon: 'flame',
      tintBg: '#ffedd5',
      tintColor: '#ea580c',
    },
  ];

  const weeklyRaw: QuestItem[] = [
    {
      id: 'weekly_distance',
      scope: 'weekly',
      titleKey: 'quests.items.weekly_distance',
      descKey: 'quests.itemDescs.weekly_distance',
      current: Number(kmThisWeek.toFixed(2)),
      target: 25,
      unit: 'km',
      rewardXp: 150,
      status: resolveStatus(kmThisWeek, 25, claimedWeekly.has('weekly_distance')),
      icon: 'bicycle-outline',
      tintBg: '#e7f5e5',
      tintColor: '#2f5d32',
    },
    {
      id: 'weekly_active_days',
      scope: 'weekly',
      titleKey: 'quests.items.weekly_active_days',
      descKey: 'quests.itemDescs.weekly_active_days',
      current: activeWeekDays.size,
      target: 5,
      unit: 'days',
      rewardXp: 120,
      status: resolveStatus(activeWeekDays.size, 5, claimedWeekly.has('weekly_active_days')),
      icon: 'calendar-outline',
      tintBg: '#fef3c7',
      tintColor: '#b45309',
    },
    {
      id: 'weekly_new_streets',
      scope: 'weekly',
      titleKey: 'quests.items.weekly_new_streets',
      descKey: 'quests.itemDescs.weekly_new_streets',
      current: Number(newKmThisWeek.toFixed(2)),
      target: 2,
      unit: 'km',
      rewardXp: 200,
      status: resolveStatus(newKmThisWeek, 2, claimedWeekly.has('weekly_new_streets')),
      icon: 'map-outline',
      tintBg: '#e0f2fe',
      tintColor: '#0369a1',
    },
    {
      id: 'weekly_cat',
      scope: 'weekly',
      titleKey: 'quests.items.weekly_cat',
      descKey: 'quests.itemDescs.weekly_cat',
      current: catsFoundThisWeek,
      target: 1,
      unit: 'cats',
      rewardXp: 100,
      status: resolveStatus(catsFoundThisWeek, 1, claimedWeekly.has('weekly_cat')),
      icon: 'paw-outline',
      tintBg: '#fce7f3',
      tintColor: '#be185d',
    },
  ];

  return {
    daily: sortQuests(dailyRaw),
    weekly: sortQuests(weeklyRaw),
  };
}
