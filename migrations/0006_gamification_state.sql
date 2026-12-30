-- Cloud-synced gamification state (quest XP, claimed quest periods, streak freezes)

CREATE TABLE IF NOT EXISTS user_gamification_state (
  user_id TEXT PRIMARY KEY,
  quest_xp INTEGER NOT NULL DEFAULT 0,
  claimed_quests_json TEXT NOT NULL DEFAULT '{}',
  streak_freezes INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
