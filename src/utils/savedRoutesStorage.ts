export interface SavedPlannedRoute {
  id: string;
  name: string;
  sport: 'walk' | 'bike';
  distanceKm: number;
  newDistanceKm?: number;
  path: { lat: number; lng: number }[];
  createdAt: string;
}

const STORAGE_KEY = 'rotas_web_saved_routes_v1';

export function loadSavedPlannedRoutes(): SavedPlannedRoute[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is SavedPlannedRoute =>
        Boolean(r) &&
        typeof r.id === 'string' &&
        typeof r.name === 'string' &&
        Array.isArray(r.path) &&
        r.path.length >= 2,
    );
  } catch {
    return [];
  }
}

function persist(routes: SavedPlannedRoute[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(routes));
  } catch {
    // ignore storage quota errors
  }
}

export function savePlannedRoute(
  input: Omit<SavedPlannedRoute, 'id' | 'createdAt'>,
): SavedPlannedRoute {
  const routes = loadSavedPlannedRoutes();
  const entry: SavedPlannedRoute = {
    ...input,
    id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  };
  persist([entry, ...routes]);
  return entry;
}

export function deleteSavedPlannedRoute(id: string): SavedPlannedRoute[] {
  const next = loadSavedPlannedRoutes().filter((r) => r.id !== id);
  persist(next);
  return next;
}
