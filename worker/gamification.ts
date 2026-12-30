import { getAuthenticatedUser } from './auth';

export interface GamificationStatePayload {
  questXp: number;
  claimedQuests: Record<string, string[]>;
  streakFreezes: number;
  updatedAt?: string;
}

function sanitizeClaimedQuests(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = Object.entries(raw as Record<string, unknown>);
  const out: Record<string, string[]> = {};
  for (const [k, v] of entries.slice(-12)) {
    if (typeof k !== 'string' || !k || k.length > 40) continue;
    if (!Array.isArray(v)) continue;
    const ids = v
      .filter(
        (item): item is string => typeof item === 'string' && item.length > 0 && item.length <= 60,
      )
      .slice(0, 20);
    if (ids.length > 0) {
      out[k] = Array.from(new Set(ids));
    }
  }
  return out;
}

function mergeClaimedQuests(
  a: Record<string, string[]>,
  b: Record<string, string[]>,
): Record<string, string[]> {
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort();
  const recentKeys = keys.slice(-12);
  const merged: Record<string, string[]> = {};
  for (const k of recentKeys) {
    merged[k] = Array.from(new Set([...(a[k] ?? []), ...(b[k] ?? [])]));
  }
  return merged;
}

export async function handleGamificationRequest(
  request: Request,
  db: D1Database,
): Promise<Response> {
  const user = await getAuthenticatedUser(request, db);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (request.method === 'GET') {
    const row = await db
      .prepare(
        `SELECT quest_xp, claimed_quests_json, streak_freezes, updated_at
         FROM user_gamification_state
         WHERE user_id = ?`,
      )
      .bind(user.id)
      .first<{
        quest_xp: number;
        claimed_quests_json: string;
        streak_freezes: number;
        updated_at: string;
      }>();

    if (!row) {
      return Response.json({
        state: {
          questXp: 0,
          claimedQuests: {},
          streakFreezes: 0,
        },
      });
    }

    let claimedQuests: Record<string, string[]> = {};
    try {
      claimedQuests = sanitizeClaimedQuests(JSON.parse(row.claimed_quests_json));
    } catch {
      claimedQuests = {};
    }

    return Response.json({
      state: {
        questXp: Math.max(0, Math.floor(row.quest_xp || 0)),
        claimedQuests,
        streakFreezes: Math.max(0, Math.min(2, Math.floor(row.streak_freezes || 0))),
        updatedAt: row.updated_at,
      },
    });
  }

  if (request.method === 'POST') {
    let body: Partial<GamificationStatePayload>;
    try {
      body = (await request.json()) as Partial<GamificationStatePayload>;
    } catch {
      return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }

    const incomingXp =
      typeof body.questXp === 'number' && Number.isFinite(body.questXp)
        ? Math.max(0, Math.floor(body.questXp))
        : 0;
    const incomingClaimed = sanitizeClaimedQuests(body.claimedQuests);
    const incomingFreezes =
      typeof body.streakFreezes === 'number' && Number.isFinite(body.streakFreezes)
        ? Math.max(0, Math.min(2, Math.floor(body.streakFreezes)))
        : 0;

    // Merge with existing cloud row so multi-device sync never regresses XP
    const existing = await db
      .prepare(
        `SELECT quest_xp, claimed_quests_json, streak_freezes
         FROM user_gamification_state
         WHERE user_id = ?`,
      )
      .bind(user.id)
      .first<{
        quest_xp: number;
        claimed_quests_json: string;
        streak_freezes: number;
      }>();

    let existingClaimed: Record<string, string[]> = {};
    if (existing?.claimed_quests_json) {
      try {
        existingClaimed = sanitizeClaimedQuests(JSON.parse(existing.claimed_quests_json));
      } catch {
        existingClaimed = {};
      }
    }

    const mergedXp = Math.max(incomingXp, existing?.quest_xp ?? 0);
    const mergedClaimed = mergeClaimedQuests(existingClaimed, incomingClaimed);
    const mergedFreezes = Math.max(incomingFreezes, existing?.streak_freezes ?? 0);

    await db
      .prepare(
        `INSERT INTO user_gamification_state (user_id, quest_xp, claimed_quests_json, streak_freezes, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET
           quest_xp = excluded.quest_xp,
           claimed_quests_json = excluded.claimed_quests_json,
           streak_freezes = excluded.streak_freezes,
           updated_at = datetime('now')`,
      )
      .bind(user.id, mergedXp, JSON.stringify(mergedClaimed), mergedFreezes)
      .run();

    return Response.json({
      state: {
        questXp: mergedXp,
        claimedQuests: mergedClaimed,
        streakFreezes: mergedFreezes,
      },
    });
  }

  return Response.json({ error: 'Method not allowed' }, { status: 405 });
}
