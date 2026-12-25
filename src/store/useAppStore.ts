import { create } from 'zustand';
import { z } from 'zod';
import type { AuthUser } from '../api/auth';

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

interface AppStore extends AppState {
  user: AuthUser | null;
  liveExplore: boolean;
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
  setActiveLiveRoute: (route: ActiveLiveRoute | null) => void;
  setStravaOpacity: (opacity: number) => void;
  setStravaColor: (color: string) => void;
}

export const useAppStore = create<AppStore>((set) => {
  // Try to load initial preferences from localStorage
  let initialBuffer = 20;
  let initialSafety: AppState['safetyPreference'] = 'any';
  let initialAvoidCompleted = false;
  let initialCloseLoop = true;
  let initialFogMode = false;
  let initialMapTheme: AppState['mapTheme'] = 'classic';
  let initialStravaOpacity = 0.6;
  let initialStravaColor = '#fc4c02';
  
  try {
    const savedBuffer = localStorage.getItem('rotas_bufferMeters');
    const savedSafety = localStorage.getItem('rotas_safety');
    const savedAvoid = localStorage.getItem('rotas_avoidCompleted');
    const savedCloseLoop = localStorage.getItem('rotas_closeLoop');
    const savedFog = localStorage.getItem('rotas_fogMode');
    const savedTheme = localStorage.getItem('rotas_mapTheme');
    const savedOpacity = localStorage.getItem('rotas_stravaOpacity');
    const savedColor = localStorage.getItem('rotas_stravaColor');

    if (savedBuffer !== null) initialBuffer = parseInt(savedBuffer, 10);
    if (savedSafety !== null && ['any', 'safe', 'strict'].includes(savedSafety)) {
      initialSafety = savedSafety as AppState['safetyPreference'];
    }
    if (savedAvoid !== null) initialAvoidCompleted = savedAvoid === 'true';
    if (savedCloseLoop !== null) initialCloseLoop = savedCloseLoop !== 'false';
    if (savedFog !== null) initialFogMode = savedFog === 'true';
    if (savedTheme !== null && ['classic', 'pokemon', 'pixel', 'parchment', 'dark'].includes(savedTheme)) {
      initialMapTheme = savedTheme as AppState['mapTheme'];
    }
    if (savedOpacity !== null) initialStravaOpacity = parseFloat(savedOpacity);
    if (savedColor !== null) initialStravaColor = savedColor;
  } catch (e) {
    console.warn("Failed to read preferences from localStorage", e);
  }

  return {
    user: null,
    liveExplore: false,
    activeLiveRoute: null,
    sportMode: 'bike',
    bufferMeters: initialBuffer,
    safetyPreference: initialSafety,
    avoidCompleted: initialAvoidCompleted,
    closeLoop: initialCloseLoop,
    fogMode: initialFogMode,
    mapTheme: initialMapTheme,
    stravaOpacity: initialStravaOpacity,
    stravaColor: initialStravaColor,

    setUser: (user) => set({ user }),
    setSportMode: (mode) => set({ sportMode: mode }),
    
    setBufferMeters: (meters) => {
      set({ bufferMeters: meters });
      try { localStorage.setItem('rotas_bufferMeters', meters.toString()); } catch(e) {}
    },
    
    setSafetyPreference: (pref) => {
      set({ safetyPreference: pref });
      try { localStorage.setItem('rotas_safety', pref); } catch(e) {}
    },

    setAvoidCompleted: (avoid) => {
      set({ avoidCompleted: avoid });
      try { localStorage.setItem('rotas_avoidCompleted', String(avoid)); } catch(e) {}
    },

    setCloseLoop: (closeLoop) => {
      set({ closeLoop });
      try { localStorage.setItem('rotas_closeLoop', String(closeLoop)); } catch(e) {}
    },

    setFogMode: (fog) => {
      set({ fogMode: fog });
      try { localStorage.setItem('rotas_fogMode', String(fog)); } catch(e) {}
    },

    setMapTheme: (theme) => {
      set({ mapTheme: theme });
      try { localStorage.setItem('rotas_mapTheme', theme); } catch(e) {}
    },

    setLiveExplore: (live) => set({ liveExplore: live }),
    setActiveLiveRoute: (activeLiveRoute) => set({ activeLiveRoute }),

    setStravaOpacity: (opacity) => {
      set({ stravaOpacity: opacity });
      try { localStorage.setItem('rotas_stravaOpacity', opacity.toString()); } catch(e) {}
    },

    setStravaColor: (color) => {
      set({ stravaColor: color });
      try { localStorage.setItem('rotas_stravaColor', color); } catch(e) {}
    },

  };
});
