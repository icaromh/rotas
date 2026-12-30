import { create } from 'zustand';
import { z } from 'zod';
import type { AuthUser } from '../api/auth';
import { haversineMeters } from '../utils/routeTimeline';

const AppStateSchema = z.object({
  sportMode: z.enum(['bike', 'walk']),
  bufferMeters: z.number().min(0).max(100),
  safetyPreference: z.enum(['any', 'safe', 'strict']),
  avoidCompleted: z.boolean(),
  closeLoop: z.boolean(),
  fogMode: z.boolean(),
  mapTheme: z.enum(['classic', 'pokemon', 'pixel', 'parchment', 'dark']),
  stravaOpacity: z.number().min(0).max(1),
  stravaColor: z.string(),
});

type AppState = z.infer<typeof AppStateSchema>;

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

interface AppStore extends AppState {
  user: AuthUser | null;
  liveExplore: boolean;
  livePaused: boolean;
  livePosition: LivePosition | null;
  liveTrail: LiveTrailPoint[];
  liveStartedAt: string | null;
  liveDistanceKm: number;
  voiceGuidance: boolean;
  pendingSyncCount: number;
  activeLiveRoute: ActiveLiveRoute | null;
  setUser: (user: AuthUser | null) => void;
  setSportMode: (mode: AppState['sportMode']) => void;
  setBufferMeters: (meters: number) => void;
  setSafetyPreference: (pref: AppState['safetyPreference']) => void;
  setAvoidCompleted: (avoid: boolean) => void;
  setCloseLoop: (closeLoop: boolean) => void;
  setFogMode: (fog: boolean) => void;
  setMapTheme: (theme: AppState['mapTheme']) => void;
  setLiveExplore: (live: boolean) => void;
  setLivePaused: (paused: boolean) => void;
  setLivePosition: (pos: LivePosition | null) => void;
  appendLivePoint: (pt: LiveTrailPoint) => void;
  restoreLiveSession: (startedAt: string, points: LiveTrailPoint[]) => void;
  clearLiveSession: () => void;
  setVoiceGuidance: (enabled: boolean) => void;
  setPendingSyncCount: (count: number) => void;
  setActiveLiveRoute: (route: ActiveLiveRoute | null) => void;
  setStravaOpacity: (opacity: number) => void;
  setStravaColor: (color: string) => void;
}

const ACTIVE_ROUTE_STORAGE_KEY = 'rotas_activeLiveRoute';

function computeTrailDistanceKm(points: LiveTrailPoint[]): number {
  let meters = 0;
  for (let i = 1; i < points.length; i++) {
    const seg = haversineMeters(points[i - 1], points[i]);
    if (seg <= 150) meters += seg;
  }
  return meters / 1000;
}

export const useAppStore = create<AppStore>((set) => {
  // Try to load initial preferences from localStorage
  let initialSportMode: AppState['sportMode'] = 'bike';
  let initialBuffer = 20;
  let initialSafety: AppState['safetyPreference'] = 'any';
  let initialAvoidCompleted = false;
  let initialCloseLoop = true;
  let initialFogMode = false;
  let initialMapTheme: AppState['mapTheme'] = 'classic';
  let initialStravaOpacity = 0.6;
  let initialStravaColor = '#fc4c02';
  let initialVoiceGuidance = true;
  let initialActiveLiveRoute: ActiveLiveRoute | null = null;

  try {
    const savedSport = localStorage.getItem('rotas_sportMode');
    const savedBuffer = localStorage.getItem('rotas_bufferMeters');
    const savedSafety = localStorage.getItem('rotas_safety');
    const savedAvoid = localStorage.getItem('rotas_avoidCompleted');
    const savedCloseLoop = localStorage.getItem('rotas_closeLoop');
    const savedFog = localStorage.getItem('rotas_fogMode');
    const savedTheme = localStorage.getItem('rotas_mapTheme');
    const savedOpacity = localStorage.getItem('rotas_stravaOpacity');
    const savedColor = localStorage.getItem('rotas_stravaColor');
    const savedVoice = localStorage.getItem('rotas_voiceGuidance');
    const savedRouteRaw = localStorage.getItem(ACTIVE_ROUTE_STORAGE_KEY);

    if (savedSport === 'bike' || savedSport === 'walk') {
      initialSportMode = savedSport;
    }
    if (savedBuffer !== null) initialBuffer = parseInt(savedBuffer, 10);
    if (savedSafety !== null && ['any', 'safe', 'strict'].includes(savedSafety)) {
      initialSafety = savedSafety as AppState['safetyPreference'];
    }
    if (savedAvoid !== null) initialAvoidCompleted = savedAvoid === 'true';
    if (savedCloseLoop !== null) initialCloseLoop = savedCloseLoop !== 'false';
    if (savedFog !== null) initialFogMode = savedFog === 'true';
    if (
      savedTheme !== null &&
      ['classic', 'pokemon', 'pixel', 'parchment', 'dark'].includes(savedTheme)
    ) {
      initialMapTheme = savedTheme as AppState['mapTheme'];
    }
    if (savedOpacity !== null) initialStravaOpacity = parseFloat(savedOpacity);
    if (savedColor !== null) initialStravaColor = savedColor;
    if (savedVoice !== null) initialVoiceGuidance = savedVoice !== 'false';
    if (savedRouteRaw) {
      const parsed = JSON.parse(savedRouteRaw) as ActiveLiveRoute;
      if (parsed && Array.isArray(parsed.path) && parsed.path.length >= 2) {
        initialActiveLiveRoute = parsed;
      }
    }
  } catch (e) {
    console.warn('Failed to read preferences from localStorage', e);
  }

  return {
    user: null,
    liveExplore: false,
    livePaused: false,
    livePosition: null,
    liveTrail: [],
    liveStartedAt: null,
    liveDistanceKm: 0,
    voiceGuidance: initialVoiceGuidance,
    pendingSyncCount: 0,
    activeLiveRoute: initialActiveLiveRoute,
    sportMode: initialSportMode,
    bufferMeters: initialBuffer,
    safetyPreference: initialSafety,
    avoidCompleted: initialAvoidCompleted,
    closeLoop: initialCloseLoop,
    fogMode: initialFogMode,
    mapTheme: initialMapTheme,
    stravaOpacity: initialStravaOpacity,
    stravaColor: initialStravaColor,

    setUser: (user) => set({ user }),
    setSportMode: (mode) => {
      set({ sportMode: mode });
      try {
        localStorage.setItem('rotas_sportMode', mode);
      } catch {}
    },

    setBufferMeters: (meters) => {
      set({ bufferMeters: meters });
      try {
        localStorage.setItem('rotas_bufferMeters', meters.toString());
      } catch {}
    },

    setSafetyPreference: (pref) => {
      set({ safetyPreference: pref });
      try {
        localStorage.setItem('rotas_safety', pref);
      } catch {}
    },

    setAvoidCompleted: (avoid) => {
      set({ avoidCompleted: avoid });
      try {
        localStorage.setItem('rotas_avoidCompleted', String(avoid));
      } catch {}
    },

    setCloseLoop: (closeLoop) => {
      set({ closeLoop });
      try {
        localStorage.setItem('rotas_closeLoop', String(closeLoop));
      } catch {}
    },

    setFogMode: (fog) => {
      set({ fogMode: fog });
      try {
        localStorage.setItem('rotas_fogMode', String(fog));
      } catch {}
    },

    setMapTheme: (theme) => {
      set({ mapTheme: theme });
      try {
        localStorage.setItem('rotas_mapTheme', theme);
      } catch {}
    },

    setLiveExplore: (live) =>
      set((state) => ({
        liveExplore: live,
        livePaused: live ? false : state.livePaused,
        liveStartedAt:
          live && !state.liveStartedAt ? new Date().toISOString() : state.liveStartedAt,
      })),

    setLivePaused: (livePaused) => set({ livePaused }),
    setLivePosition: (livePosition) => set({ livePosition }),

    appendLivePoint: (pt) =>
      set((state) => {
        const prev = state.liveTrail;
        if (prev.length === 0) {
          return {
            liveTrail: [pt],
            liveStartedAt: state.liveStartedAt || new Date(pt.ts).toISOString(),
          };
        }
        const last = prev[prev.length - 1];
        const stepM = haversineMeters(last, pt);
        if (stepM < 4) return state;
        const addedKm = stepM <= 150 ? stepM / 1000 : 0;
        return {
          liveTrail: [...prev, pt],
          liveDistanceKm: state.liveDistanceKm + addedKm,
        };
      }),

    restoreLiveSession: (startedAt, points) =>
      set({
        liveStartedAt: startedAt,
        liveTrail: points,
        liveDistanceKm: computeTrailDistanceKm(points),
      }),

    clearLiveSession: () =>
      set({
        liveExplore: false,
        livePaused: false,
        liveTrail: [],
        liveStartedAt: null,
        liveDistanceKm: 0,
      }),

    setVoiceGuidance: (voiceGuidance) => {
      set({ voiceGuidance });
      try {
        localStorage.setItem('rotas_voiceGuidance', String(voiceGuidance));
      } catch {}
    },

    setPendingSyncCount: (pendingSyncCount) => set({ pendingSyncCount }),

    setActiveLiveRoute: (activeLiveRoute) => {
      set({ activeLiveRoute });
      try {
        if (activeLiveRoute) {
          localStorage.setItem(ACTIVE_ROUTE_STORAGE_KEY, JSON.stringify(activeLiveRoute));
        } else {
          localStorage.removeItem(ACTIVE_ROUTE_STORAGE_KEY);
        }
      } catch {}
    },

    setStravaOpacity: (opacity) => {
      set({ stravaOpacity: opacity });
      try {
        localStorage.setItem('rotas_stravaOpacity', opacity.toString());
      } catch {}
    },

    setStravaColor: (color) => {
      set({ stravaColor: color });
      try {
        localStorage.setItem('rotas_stravaColor', color);
      } catch {}
    },
  };
});
