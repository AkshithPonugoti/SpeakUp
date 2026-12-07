-- Persist only bounded local camera aggregates. No media or landmark data is stored.
ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS visual_presence_metrics jsonb;
