export interface WebGamificationState {
  questXp: number;
  claimedQuests: Record<string, string[]>;
  streakFreezes: number;
  updatedAt?: string;
}

const LOCAL_STORAGE_KEY = 'rotas_web_gamification_v1';

export function loadLocalGamificationState(): WebGamificationState {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return { questXp: 0, claimedQuests: {}, streakFreezes: 0 };
    const parsed = JSON.parse(raw) as Partial<WebGamificationState>;
    return {
      questXp:
        typeof parsed.questXp === 'number' && Number.isFinite(parsed.questXp)
          ? Math.max(0, Math.floor(parsed.questXp))
          : 0,
      claimedQuests:
        parsed.claimedQuests && typeof parsed.claimedQuests === 'object'
          ? parsed.claimedQuests
          : {},
      streakFreezes:
        typeof parsed.streakFreezes === 'number' && Number.isFinite(parsed.streakFreezes)
          ? Math.max(0, Math.min(2, Math.floor(parsed.streakFreezes)))
          : 0,
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return { questXp: 0, claimedQuests: {}, streakFreezes: 0 };
  }
}

export function saveLocalGamificationState(state: WebGamificationState): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchCloudGamificationState(): Promise<WebGamificationState | null> {
  try {
    const res = await fetch('/api/gamification', { credentials: 'include' });
    if (!res.ok) return null;
    const data = (await res.json()) as { state?: WebGamificationState };
    return data.state ?? null;
  } catch {
    return null;
  }
}

export async function saveCloudGamificationState(
  state: WebGamificationState,
): Promise<WebGamificationState | null> {
  try {
    const res = await fetch('/api/gamification', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { state?: WebGamificationState };
    return data.state ?? null;
  } catch {
    return null;
  }
}
