-- Ephemeral, cryptographically unguessable live-tracking sessions.
-- Only the SHA-256 hash of the 256-bit bearer capability token is stored.
CREATE TABLE IF NOT EXISTS live_tracking_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  sport TEXT NOT NULL DEFAULT 'walk',
  route_name TEXT,
  lat REAL,
  lng REAL,
  distance_km REAL NOT NULL DEFAULT 0,
  elapsed_sec INTEGER NOT NULL DEFAULT 0,
  is_paused INTEGER NOT NULL DEFAULT 0,
  trail_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_live_tracking_user ON live_tracking_sessions(user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_live_tracking_expires ON live_tracking_sessions(expires_at);
