-- Strava OAuth connections for automatic webhook activity ingestion
CREATE TABLE IF NOT EXISTS strava_connections (
  user_id TEXT PRIMARY KEY NOT NULL,
  athlete_id INTEGER UNIQUE NOT NULL,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  scope TEXT,
  connected_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_strava_connections_athlete
  ON strava_connections(athlete_id);
