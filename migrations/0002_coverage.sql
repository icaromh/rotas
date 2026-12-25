-- Cached per-user division (neighborhood/borough/city) street completion progress

CREATE TABLE IF NOT EXISTS user_division_progress (
  user_id TEXT NOT NULL,
  division_id TEXT NOT NULL,
  division_name TEXT NOT NULL,
  subtype TEXT NOT NULL DEFAULT 'neighborhood',
  sport TEXT NOT NULL DEFAULT 'all',
  total_meters REAL NOT NULL,
  covered_meters REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, division_id, sport),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_division_progress_user ON user_division_progress(user_id);
