-- Drop redundant single-column index on activities(user_id).
-- Both PRIMARY KEY (user_id, id) and idx_activities_user_started(user_id, started_at DESC, created_at DESC, id)
-- already have user_id as their leftmost prefix; keeping idx_activities_user_id only adds write amplification.

DROP INDEX IF EXISTS idx_activities_user_id;
