import type { LocalActivity } from '../utils/activityParser';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore
  }
  return fallback;
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const res = await fetch('/api/auth/me', { credentials: 'include' });
  if (!res.ok) return null;
  const data = (await res.json()) as { user: AuthUser | null };
  return data.user ?? null;
}

export async function loginUser(email: string, password: string): Promise<AuthUser> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Login failed.'));
  }
  const data = (await res.json()) as { user: AuthUser };
  return data.user;
}

export async function registerUser(
  email: string,
  password: string,
  name?: string,
): Promise<AuthUser> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Registration failed.'));
  }
  const data = (await res.json()) as { user: AuthUser };
  return data.user;
}

export async function logoutUser(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
  });
}

export async function fetchCloudActivities(): Promise<LocalActivity[]> {
  const res = await fetch('/api/activities', { credentials: 'include' });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Failed to load activities.'));
  }
  const data = (await res.json()) as { activities: LocalActivity[] };
  return data.activities || [];
}

const UPLOAD_CHUNK_SIZE = 50;

export async function uploadCloudActivities(activities: LocalActivity[]): Promise<number> {
  if (activities.length === 0) return 0;
  let totalSaved = 0;
  for (let i = 0; i < activities.length; i += UPLOAD_CHUNK_SIZE) {
    const chunk = activities.slice(i, i + UPLOAD_CHUNK_SIZE);
    const res = await fetch('/api/activities', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activities: chunk }),
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Failed to upload activities.'));
    }
    const data = (await res.json()) as { savedCount?: number };
    totalSaved += data.savedCount ?? chunk.length;
  }
  return totalSaved;
}

export async function clearCloudActivities(): Promise<void> {
  const res = await fetch('/api/activities', {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Failed to clear cloud activities.'));
  }
}

export interface DivisionProgress {
  divisionId: string;
  divisionName: string;
  subtype: string;
  sport: string;
  country?: string;
  totalMeters: number;
  coveredMeters: number;
  updatedAt?: string;
}

export async function fetchCloudCoverage(): Promise<DivisionProgress[]> {
  const res = await fetch('/api/coverage', { credentials: 'include' });
  if (!res.ok) return [];
  const data = (await res.json()) as { progress?: DivisionProgress[] };
  return data.progress || [];
}

export async function saveCloudCoverage(items: DivisionProgress[]): Promise<void> {
  if (items.length === 0) return;
  await fetch('/api/coverage', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
}
