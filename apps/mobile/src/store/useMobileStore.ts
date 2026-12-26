import { create } from 'zustand';
import { haversineMeters, type LocalActivity } from '@rotas/core';
import type { AuthUser } from '../api/client';

export interface ActiveLiveRoute {
  path: { lat: number; lng: number }[];
  name: string | null;
  distanceKm: number;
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

interface MobileStore {
  user: AuthUser | null;
  sportMode: 'bike' | 'walk';
  fogMode: boolean;
  voiceGuidance: boolean;
  bufferMeters: number;
  safetyPreference: 'any' | 'safe' | 'strict';
  avoidCompleted: boolean;
  closeLoop: boolean;
  stravaColor: string;
  stravaOpacity: number;
  activities: LocalActivity[];
  pendingSyncCount: number;
  liveExplore: boolean;
  livePaused: boolean;
  livePosition: LivePosition | null;
  liveTrail: LiveTrailPoint[];
  liveStartedAt: string | null;
  liveDistanceKm: number;
  activeLiveRoute: ActiveLiveRoute | null;

  setUser: (user: AuthUser | null) => void;
  setSportMode: (mode: 'bike' | 'walk') => void;
  setFogMode: (fog: boolean) => void;
  setVoiceGuidance: (enabled: boolean) => void;
  setBufferMeters: (meters: number) => void;
  setSafetyPreference: (pref: 'any' | 'safe' | 'strict') => void;
  setAvoidCompleted: (avoid: boolean) => void;
  setCloseLoop: (loop: boolean) => void;
  setStravaColor: (color: string) => void;
  setStravaOpacity: (opacity: number) => void;
  setActivities: (activities: LocalActivity[]) => void;
  prependActivity: (activity: LocalActivity) => void;
  setPendingSyncCount: (count: number) => void;
  setLiveExplore: (live: boolean) => void;
  setLivePaused: (paused: boolean) => void;
  setLivePosition: (pos: LivePosition | null) => void;
  appendLivePoint: (pt: LiveTrailPoint) => void;
  restoreLiveSession: (startedAt: string, points: LiveTrailPoint[]) => void;
  clearLiveSession: () => void;
  setActiveLiveRoute: (route: ActiveLiveRoute | null) => void;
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
  sportMode: 'walk',
  fogMode: true,
  voiceGuidance: true,
  bufferMeters: 20,
  safetyPreference: 'safe',
  avoidCompleted: true,
  closeLoop: true,
  stravaColor: '#f97316',
  stravaOpacity: 0.8,
  activities: [],
  pendingSyncCount: 0,
  liveExplore: false,
  livePaused: false,
  livePosition: null,
  liveTrail: [],
  liveStartedAt: null,
  liveDistanceKm: 0,
  activeLiveRoute: null,

  setUser: (user) => set({ user }),
  setSportMode: (sportMode) => set({ sportMode }),
  setFogMode: (fogMode) => set({ fogMode }),
  setVoiceGuidance: (voiceGuidance) => set({ voiceGuidance }),
  setBufferMeters: (bufferMeters) => set({ bufferMeters }),
  setSafetyPreference: (safetyPreference) => set({ safetyPreference }),
  setAvoidCompleted: (avoidCompleted) => set({ avoidCompleted }),
  setCloseLoop: (closeLoop) => set({ closeLoop }),
  setStravaColor: (stravaColor) => set({ stravaColor }),
  setStravaOpacity: (stravaOpacity) => set({ stravaOpacity }),
  setActivities: (activities) => set({ activities }),
  prependActivity: (activity) =>
    set((s) => ({ activities: [activity, ...s.activities] })),
  setPendingSyncCount: (pendingSyncCount) => set({ pendingSyncCount }),
  setLiveExplore: (liveExplore) =>
    set((s) => ({
      liveExplore,
      livePaused: liveExplore ? false : s.livePaused,
      liveStartedAt: liveExplore && !s.liveStartedAt ? new Date().toISOString() : s.liveStartedAt,
    })),
  setLivePaused: (livePaused) => set({ livePaused }),
  setLivePosition: (livePosition) => set({ livePosition }),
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
}));
