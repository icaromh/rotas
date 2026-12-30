import { create } from 'zustand';
import { haversineMeters, type LocalActivity } from '@rotas/core';
import type { AuthUser, CloudGamificationState } from '../api/client';
import { saveCloudGamificationState } from '../api/client';
import { savePref, type StoredCatEncounterRow } from '../storage/db';

export interface ActiveLiveRoute {
  path: { lat: number; lng: number }[];
  name: string | null;
  distanceKm: number;
  destination?: { lat: number; lng: number } | null;
  sport?: SportMode;
}

export interface LivePosition {
  lat: number;
  lng: number;
  accuracy?: number;
  heading?: number | null;
}

export interface LiveTrailPoint {
  lat: number;
  lng: number;
  ts: number;
}

export interface SavedPlace {
  label: string;
  subtitle?: string;
  lat: number;
  lng: number;
}

export interface LiveTrackActive {
  token: string;
  shareUrl: string;
}

export interface PendingPreviewRoute {
  id: string;
  name: string;
  sport: SportMode;
  distanceKm: number;
  estimatedMinutes: number;
  path: { lat: number; lng: number }[];
  isSavedPlan?: boolean;
}

export interface ToastMessage {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

export interface SharedMapCamera {
  center: [number, number]; // [lng, lat]
  zoom: number;
  bearing: number;
  sourceId: string;
  seq: number;
}

export interface CurrentCityBoundary {
  name: string;
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: any };
}

export interface StravaBackfillState {
  running: boolean;
  page: number;
  importedCount: number;
  fetchedCount: number;
  done: boolean;
  error: string | null;
}

export interface CityCoverageSyncState {
  running: boolean;
  currentCity: string | null;
  completedCount: number;
}

export type SportMode = 'walk' | 'run' | 'bike';

interface MobileStore {
  user: AuthUser | null;
  toast: ToastMessage | null;
  sportMode: SportMode;
  plannerSport: SportMode;
  appendAppNameToStrava: boolean;
  fogMode: boolean;
  voiceGuidance: boolean;
  bufferMeters: number;
  safetyPreference: 'any' | 'safe' | 'strict';
  avoidCompleted: boolean;
  closeLoop: boolean;
  includeFootways: boolean;
  stravaColor: string;
  stravaOpacity: number;
  mapTheme: 'classic' | 'minimal' | 'dark' | 'fantasy';
  showActivityTracks: boolean;
  clearCompletedBlocks: boolean;
  noveltyPenalty: 2 | 5 | 10;
  language: string | null;
  activities: LocalActivity[];
  catEncounters: StoredCatEncounterRow[];
  questXp: number;
  claimedQuests: Record<string, string[]>;
  pendingSyncCount: number;
  lastCloudSyncAt: string | null;
  stravaBackfilledAthleteId: string | null;
  stravaBackfill: StravaBackfillState;
  cityCoverageSync: CityCoverageSyncState;
  citySyncVersion: number;
  liveExplore: boolean;
  livePaused: boolean;
  livePosition: LivePosition | null;
  lastKnownCenter: [number, number] | null; // [lng, lat] persisted across launches
  sharedMapCamera: SharedMapCamera | null;
  currentCityBoundary: CurrentCityBoundary | null;
  liveTrail: LiveTrailPoint[];
  liveStartedAt: string | null;
  liveDistanceKm: number;
  activeLiveRoute: ActiveLiveRoute | null;
  pendingPreviewRoute: PendingPreviewRoute | null;
  pendingSharedFileUrl: string | null;
  liveTrack: LiveTrackActive | null;
  homePlace: SavedPlace | null;
  recentSearches: SavedPlace[];

  setUser: (user: AuthUser | null) => void;
  showToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  clearToast: () => void;
  setSportMode: (mode: SportMode) => void;
  setPlannerSport: (mode: SportMode) => void;
  setAppendAppNameToStrava: (enabled: boolean) => void;
  setFogMode: (fog: boolean) => void;
  setVoiceGuidance: (enabled: boolean) => void;
  setBufferMeters: (meters: number) => void;
  setSafetyPreference: (pref: 'any' | 'safe' | 'strict') => void;
  setAvoidCompleted: (avoid: boolean) => void;
  setCloseLoop: (loop: boolean) => void;
  setIncludeFootways: (include: boolean) => void;
  setStravaColor: (color: string) => void;
  setStravaOpacity: (opacity: number) => void;
  setMapTheme: (theme: 'classic' | 'minimal' | 'dark' | 'fantasy') => void;
  setShowActivityTracks: (show: boolean) => void;
  setClearCompletedBlocks: (clear: boolean) => void;
  setNoveltyPenalty: (penalty: 2 | 5 | 10) => void;
  setLanguage: (lang: string) => void;
  hydratePrefs: (prefs: Record<string, string>) => void;
  setActivities: (activities: LocalActivity[]) => void;
  prependActivity: (activity: LocalActivity) => void;
  removeActivity: (id: string) => void;
  setCatEncounters: (encounters: StoredCatEncounterRow[]) => void;
  addCatEncounter: (encounter: StoredCatEncounterRow) => void;
  claimQuests: (periodKey: string, items: Array<{ id: string; rewardXp: number }>) => void;
  mergeCloudGamification: (cloud: CloudGamificationState) => void;
  setPendingSyncCount: (count: number) => void;
  setLastCloudSyncAt: (iso: string | null) => void;
  setStravaBackfilledAthleteId: (athleteId: string | null) => void;
  setStravaBackfill: (patch: Partial<StravaBackfillState>) => void;
  setCityCoverageSync: (patch: Partial<CityCoverageSyncState>) => void;
  bumpCitySyncVersion: () => void;
  setLiveExplore: (live: boolean) => void;
  setLivePaused: (paused: boolean) => void;
  setLivePosition: (pos: LivePosition | null) => void;
  setSharedMapCamera: (cam: Omit<SharedMapCamera, 'seq'>) => void;
  setCurrentCityBoundary: (boundary: CurrentCityBoundary | null) => void;
  appendLivePoint: (pt: LiveTrailPoint) => void;
  restoreLiveSession: (startedAt: string, points: LiveTrailPoint[]) => void;
  clearLiveSession: () => void;
  setActiveLiveRoute: (route: ActiveLiveRoute | null) => void;
  setPendingPreviewRoute: (route: PendingPreviewRoute | null) => void;
  setPendingSharedFileUrl: (url: string | null) => void;
  setLiveTrack: (track: LiveTrackActive | null) => void;
  setHomePlace: (place: SavedPlace | null) => void;
  addRecentSearch: (place: SavedPlace) => void;
  clearRecentSearches: () => void;
}

function computeTrailKm(points: LiveTrailPoint[]): number {
  let meters = 0;
  for (let i = 1; i < points.length; i++) {
    const seg = haversineMeters(points[i - 1], points[i]);
    if (seg <= 150) meters += seg;
  }
  return meters / 1000;
}

export const useMobileStore = create<MobileStore>((set) => ({
  user: null,
  toast: null,
  sportMode: 'walk',
  plannerSport: 'walk',
  appendAppNameToStrava: true,
  fogMode: true,
  voiceGuidance: true,
  bufferMeters: 20,
  safetyPreference: 'safe',
  avoidCompleted: true,
  closeLoop: true,
  includeFootways: false,
  stravaColor: '#f97316',
  stravaOpacity: 0.8,
  mapTheme: 'classic',
  showActivityTracks: false,
  clearCompletedBlocks: true,
  noveltyPenalty: 5,
  language: null,
  activities: [],
  catEncounters: [],
  questXp: 0,
  claimedQuests: {},
  pendingSyncCount: 0,
  lastCloudSyncAt: null,
  stravaBackfilledAthleteId: null,
  stravaBackfill: {
    running: false,
    page: 0,
    importedCount: 0,
    fetchedCount: 0,
    done: false,
    error: null,
  },
  cityCoverageSync: {
    running: false,
    currentCity: null,
    completedCount: 0,
  },
  citySyncVersion: 0,
  liveExplore: false,
  livePaused: false,
  livePosition: null,
  lastKnownCenter: null,
  sharedMapCamera: null,
  currentCityBoundary: null,
  liveTrail: [],
  liveStartedAt: null,
  liveDistanceKm: 0,
  activeLiveRoute: null,
  pendingPreviewRoute: null,
  pendingSharedFileUrl: null,
  liveTrack: null,
  homePlace: null,
  recentSearches: [],

  setUser: (user) => set({ user }),
  showToast: (message, tone = 'info') => set({ toast: { id: Date.now(), message, tone } }),
  clearToast: () => set({ toast: null }),
  setSportMode: (sportMode) => {
    set({ sportMode });
    void savePref('sportMode', sportMode).catch(() => {});
  },
  setPlannerSport: (plannerSport) => {
    set({ plannerSport });
    void savePref('plannerSport', plannerSport).catch(() => {});
  },
  setAppendAppNameToStrava: (appendAppNameToStrava) => {
    set({ appendAppNameToStrava });
    void savePref('appendAppNameToStrava', String(appendAppNameToStrava)).catch(() => {});
  },
  setFogMode: (fogMode) => {
    set({ fogMode });
    void savePref('fogMode', String(fogMode)).catch(() => {});
  },
  setVoiceGuidance: (voiceGuidance) => {
    set({ voiceGuidance });
    void savePref('voiceGuidance', String(voiceGuidance)).catch(() => {});
  },
  setBufferMeters: (bufferMeters) => {
    set({ bufferMeters });
    void savePref('bufferMeters', String(bufferMeters)).catch(() => {});
  },
  setSafetyPreference: (safetyPreference) => {
    set({ safetyPreference });
    void savePref('safetyPreference', safetyPreference).catch(() => {});
  },
  setAvoidCompleted: (avoidCompleted) => {
    set({ avoidCompleted });
    void savePref('avoidCompleted', String(avoidCompleted)).catch(() => {});
  },
  setCloseLoop: (closeLoop) => {
    set({ closeLoop });
    void savePref('closeLoop', String(closeLoop)).catch(() => {});
  },
  setIncludeFootways: (includeFootways) => {
    set({ includeFootways });
    void savePref('includeFootways', String(includeFootways)).catch(() => {});
  },
  setStravaColor: (stravaColor) => {
    set({ stravaColor });
    void savePref('stravaColor', stravaColor).catch(() => {});
  },
  setStravaOpacity: (stravaOpacity) => {
    set({ stravaOpacity });
    void savePref('stravaOpacity', String(stravaOpacity)).catch(() => {});
  },
  setMapTheme: (mapTheme) => {
    set({ mapTheme });
    void savePref('mapTheme', mapTheme).catch(() => {});
  },
  setShowActivityTracks: (showActivityTracks) => {
    set({ showActivityTracks });
    void savePref('showActivityTracks', String(showActivityTracks)).catch(() => {});
  },
  setClearCompletedBlocks: (clearCompletedBlocks) => {
    set({ clearCompletedBlocks });
    void savePref('clearCompletedBlocks', String(clearCompletedBlocks)).catch(() => {});
  },
  setNoveltyPenalty: (noveltyPenalty) => {
    set({ noveltyPenalty });
    void savePref('noveltyPenalty', String(noveltyPenalty)).catch(() => {});
  },
  setLanguage: (language) => {
    set({ language });
    void savePref('language', language).catch(() => {});
  },
  hydratePrefs: (prefs) =>
    set((s) => ({
      sportMode:
        prefs.sportMode === 'bike' || prefs.sportMode === 'walk' || prefs.sportMode === 'run'
          ? prefs.sportMode
          : s.sportMode,
      plannerSport:
        prefs.plannerSport === 'bike' ||
        prefs.plannerSport === 'walk' ||
        prefs.plannerSport === 'run'
          ? prefs.plannerSport
          : s.plannerSport,
      appendAppNameToStrava:
        prefs.appendAppNameToStrava !== undefined
          ? prefs.appendAppNameToStrava === 'true'
          : s.appendAppNameToStrava,
      fogMode: prefs.fogMode !== undefined ? prefs.fogMode === 'true' : s.fogMode,
      voiceGuidance:
        prefs.voiceGuidance !== undefined ? prefs.voiceGuidance === 'true' : s.voiceGuidance,
      bufferMeters:
        prefs.bufferMeters !== undefined && Number.isFinite(Number(prefs.bufferMeters))
          ? Number(prefs.bufferMeters)
          : s.bufferMeters,
      safetyPreference:
        prefs.safetyPreference === 'any' ||
        prefs.safetyPreference === 'safe' ||
        prefs.safetyPreference === 'strict'
          ? prefs.safetyPreference
          : s.safetyPreference,
      avoidCompleted:
        prefs.avoidCompleted !== undefined ? prefs.avoidCompleted === 'true' : s.avoidCompleted,
      closeLoop: prefs.closeLoop !== undefined ? prefs.closeLoop === 'true' : s.closeLoop,
      includeFootways:
        prefs.includeFootways !== undefined ? prefs.includeFootways === 'true' : s.includeFootways,
      stravaColor: prefs.stravaColor || s.stravaColor,
      stravaOpacity:
        prefs.stravaOpacity !== undefined && Number.isFinite(Number(prefs.stravaOpacity))
          ? Number(prefs.stravaOpacity)
          : s.stravaOpacity,
      mapTheme:
        prefs.mapTheme === 'classic' ||
        prefs.mapTheme === 'minimal' ||
        prefs.mapTheme === 'dark' ||
        prefs.mapTheme === 'fantasy'
          ? prefs.mapTheme
          : s.mapTheme,
      lastKnownCenter:
        prefs.lastLat &&
        prefs.lastLng &&
        Number.isFinite(Number(prefs.lastLat)) &&
        Number.isFinite(Number(prefs.lastLng))
          ? ([Number(prefs.lastLng), Number(prefs.lastLat)] as [number, number])
          : s.lastKnownCenter,
      showActivityTracks:
        prefs.showActivityTracks !== undefined
          ? prefs.showActivityTracks === 'true'
          : s.showActivityTracks,
      clearCompletedBlocks:
        prefs.clearCompletedBlocks !== undefined
          ? prefs.clearCompletedBlocks === 'true'
          : s.clearCompletedBlocks,
      noveltyPenalty:
        prefs.noveltyPenalty === '2' ||
        prefs.noveltyPenalty === '5' ||
        prefs.noveltyPenalty === '10'
          ? (Number(prefs.noveltyPenalty) as 2 | 5 | 10)
          : s.noveltyPenalty,
      language: prefs.language || s.language,
      lastCloudSyncAt: prefs.lastCloudSyncAt || s.lastCloudSyncAt,
      stravaBackfilledAthleteId: prefs.stravaBackfilledAthleteId || s.stravaBackfilledAthleteId,
      questXp:
        prefs.questXp !== undefined && Number.isFinite(Number(prefs.questXp))
          ? Math.max(0, Math.floor(Number(prefs.questXp)))
          : s.questXp,
      claimedQuests: (() => {
        if (!prefs.claimedQuests) return s.claimedQuests;
        try {
          const parsed = JSON.parse(prefs.claimedQuests) as Record<string, string[]>;
          return parsed && typeof parsed === 'object' ? parsed : s.claimedQuests;
        } catch {
          return s.claimedQuests;
        }
      })(),
      homePlace: (() => {
        if (!prefs.homePlace) return s.homePlace;
        try {
          const parsed = JSON.parse(prefs.homePlace) as SavedPlace;
          return parsed && typeof parsed.lat === 'number' && typeof parsed.lng === 'number'
            ? parsed
            : s.homePlace;
        } catch {
          return s.homePlace;
        }
      })(),
      recentSearches: (() => {
        if (!prefs.recentSearches) return s.recentSearches;
        try {
          const parsed = JSON.parse(prefs.recentSearches) as SavedPlace[];
          return Array.isArray(parsed) ? parsed.slice(0, 8) : s.recentSearches;
        } catch {
          return s.recentSearches;
        }
      })(),
    })),
  setActivities: (activities) => set({ activities }),
  prependActivity: (activity) => set((s) => ({ activities: [activity, ...s.activities] })),
  removeActivity: (id) => set((s) => ({ activities: s.activities.filter((a) => a.id !== id) })),
  setCatEncounters: (catEncounters) => set({ catEncounters }),
  addCatEncounter: (encounter) =>
    set((s) =>
      s.catEncounters.some((e) => e.id === encounter.id)
        ? s
        : { catEncounters: [encounter, ...s.catEncounters] },
    ),
  claimQuests: (periodKey, items) =>
    set((s) => {
      if (items.length === 0) return s;
      const existing = new Set(s.claimedQuests[periodKey] ?? []);
      let gainedXp = 0;
      for (const item of items) {
        if (!existing.has(item.id)) {
          existing.add(item.id);
          gainedXp += Math.max(0, item.rewardXp);
        }
      }
      if (gainedXp === 0) return s;
      // Keep only the most recent 8 period keys so kv_prefs never grows unbounded
      const nextMap: Record<string, string[]> = {};
      const keys = Object.keys(s.claimedQuests).filter((k) => k !== periodKey);
      for (const k of keys.slice(-7)) {
        nextMap[k] = s.claimedQuests[k];
      }
      nextMap[periodKey] = Array.from(existing);
      const nextXp = s.questXp + gainedXp;
      void savePref('questXp', String(nextXp)).catch(() => {});
      void savePref('claimedQuests', JSON.stringify(nextMap)).catch(() => {});
      if (s.user) {
        void saveCloudGamificationState({
          questXp: nextXp,
          claimedQuests: nextMap,
          streakFreezes: 0,
        }).catch(() => {});
      }
      return { questXp: nextXp, claimedQuests: nextMap };
    }),
  mergeCloudGamification: (cloud) =>
    set((s) => {
      const mergedXp = Math.max(s.questXp, Math.max(0, Math.floor(cloud.questXp || 0)));
      const keys = Array.from(
        new Set([...Object.keys(s.claimedQuests), ...Object.keys(cloud.claimedQuests || {})]),
      ).sort();
      const mergedClaimed: Record<string, string[]> = {};
      for (const k of keys.slice(-8)) {
        mergedClaimed[k] = Array.from(
          new Set([...(s.claimedQuests[k] ?? []), ...(cloud.claimedQuests?.[k] ?? [])]),
        );
      }
      void savePref('questXp', String(mergedXp)).catch(() => {});
      void savePref('claimedQuests', JSON.stringify(mergedClaimed)).catch(() => {});
      return { questXp: mergedXp, claimedQuests: mergedClaimed };
    }),
  setPendingSyncCount: (pendingSyncCount) => set({ pendingSyncCount }),
  setLastCloudSyncAt: (lastCloudSyncAt) => {
    set({ lastCloudSyncAt });
    void savePref('lastCloudSyncAt', lastCloudSyncAt ?? '').catch(() => {});
  },
  setStravaBackfilledAthleteId: (stravaBackfilledAthleteId) => {
    set({ stravaBackfilledAthleteId });
    void savePref('stravaBackfilledAthleteId', stravaBackfilledAthleteId ?? '').catch(() => {});
  },
  setStravaBackfill: (patch) => set((s) => ({ stravaBackfill: { ...s.stravaBackfill, ...patch } })),
  setCityCoverageSync: (patch) =>
    set((s) => ({ cityCoverageSync: { ...s.cityCoverageSync, ...patch } })),
  bumpCitySyncVersion: () => set((s) => ({ citySyncVersion: s.citySyncVersion + 1 })),
  setLiveExplore: (liveExplore) =>
    set((s) => ({
      liveExplore,
      livePaused: liveExplore ? false : s.livePaused,
      liveStartedAt: liveExplore && !s.liveStartedAt ? new Date().toISOString() : s.liveStartedAt,
    })),
  setLivePaused: (livePaused) => set({ livePaused }),
  setSharedMapCamera: (cam) =>
    set((state) => ({
      sharedMapCamera: {
        ...cam,
        seq: (state.sharedMapCamera?.seq ?? 0) + 1,
      },
    })),
  setCurrentCityBoundary: (currentCityBoundary) => set({ currentCityBoundary }),
  setLivePosition: (livePosition) => {
    if (livePosition) {
      set({ livePosition, lastKnownCenter: [livePosition.lng, livePosition.lat] });
      void savePref('lastLat', String(livePosition.lat)).catch(() => {});
      void savePref('lastLng', String(livePosition.lng)).catch(() => {});
    } else {
      set({ livePosition });
    }
  },
  appendLivePoint: (pt) =>
    set((s) => {
      if (s.liveTrail.length === 0) {
        return {
          liveTrail: [pt],
          liveStartedAt: s.liveStartedAt || new Date(pt.ts).toISOString(),
        };
      }
      const last = s.liveTrail[s.liveTrail.length - 1];
      const stepM = haversineMeters(last, pt);
      if (stepM < 4) return s;
      const addedKm = stepM <= 150 ? stepM / 1000 : 0;
      return {
        liveTrail: [...s.liveTrail, pt],
        liveDistanceKm: s.liveDistanceKm + addedKm,
      };
    }),
  restoreLiveSession: (startedAt, points) =>
    set({
      liveStartedAt: startedAt,
      liveTrail: points,
      liveDistanceKm: computeTrailKm(points),
    }),
  clearLiveSession: () =>
    set({
      liveExplore: false,
      livePaused: false,
      liveTrail: [],
      liveStartedAt: null,
      liveDistanceKm: 0,
    }),
  setActiveLiveRoute: (activeLiveRoute) => set({ activeLiveRoute }),
  setPendingPreviewRoute: (pendingPreviewRoute) => set({ pendingPreviewRoute }),
  setPendingSharedFileUrl: (pendingSharedFileUrl) => set({ pendingSharedFileUrl }),
  setLiveTrack: (liveTrack) => set({ liveTrack }),
  setHomePlace: (homePlace) => {
    set({ homePlace });
    void savePref('homePlace', homePlace ? JSON.stringify(homePlace) : '').catch(() => {});
  },
  addRecentSearch: (place) =>
    set((s) => {
      const deduped = s.recentSearches.filter(
        (p) =>
          p.label.toLowerCase() !== place.label.toLowerCase() &&
          (Math.abs(p.lat - place.lat) > 0.0005 || Math.abs(p.lng - place.lng) > 0.0005),
      );
      const next = [place, ...deduped].slice(0, 8);
      void savePref('recentSearches', JSON.stringify(next)).catch(() => {});
      return { recentSearches: next };
    }),
  clearRecentSearches: () => {
    set({ recentSearches: [] });
    void savePref('recentSearches', '[]').catch(() => {});
  },
}));
