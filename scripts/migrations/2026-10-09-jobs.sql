ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS transcription_source text;
ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS transcription_provider text;
ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS timing_quality text;
ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS transcript_segments jsonb;
CREATE TABLE IF NOT EXISTS analysis_jobs (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 client_request_id text NOT NULL, status text NOT NULL DEFAULT 'queued', stage text NOT NULL DEFAULT 'queued',
 input_path text, payload jsonb NOT NULL, attempts integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 lease_token text, lease_until timestamptz, session_id integer, error text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT analysis_jobs_status CHECK(status IN ('queued','running','succeeded','failed')),
 CONSTRAINT analysis_jobs_attempts CHECK(attempts BETWEEN 0 AND 3)
);
ALTER TABLE analysis_jobs ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE analysis_jobs ADD COLUMN IF NOT EXISTS expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours';
CREATE UNIQUE INDEX IF NOT EXISTS analysis_jobs_request_idx ON analysis_jobs(user_id,client_request_id);
CREATE INDEX IF NOT EXISTS analysis_jobs_queue_idx ON analysis_jobs(status,lease_until);
CREATE TABLE IF NOT EXISTS deleted_analysis_requests (
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 client_request_id text NOT NULL,
 deleted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,client_request_id)
);
