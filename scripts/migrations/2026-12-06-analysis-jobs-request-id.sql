-- Additive upgrade: add request_id to analysis_jobs for request correlation.
ALTER TABLE analysis_jobs ADD COLUMN IF NOT EXISTS request_id text;
