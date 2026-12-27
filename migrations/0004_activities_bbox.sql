-- Spatial bounding-box columns on activities so route planning only loads tracks
-- intersecting the planning area instead of scanning all 2,000+ user activities (prevents 503 CPU/RAM limits).

ALTER TABLE activities ADD COLUMN min_lat REAL;
ALTER TABLE activities ADD COLUMN max_lat REAL;
ALTER TABLE activities ADD COLUMN min_lng REAL;
ALTER TABLE activities ADD COLUMN max_lng REAL;

CREATE INDEX IF NOT EXISTS idx_activities_user_bbox
  ON activities(user_id, min_lat, max_lat, min_lng, max_lng);
