-- Covering composite indexes for fast activity manifest & incremental delta sync.
-- Allows GET /api/activities?ids_only=1 (and ?since=) to be satisfied via index-only scans
-- without reading coordinates_json pages or running a temp B-tree sort.

CREATE INDEX IF NOT EXISTS idx_activities_user_started
  ON activities(user_id, started_at DESC, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_activities_user_created
  ON activities(user_id, created_at DESC, id);
