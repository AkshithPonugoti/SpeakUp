CREATE TABLE IF NOT EXISTS transcript_revisions (
 id serial PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id integer NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
 transcript text NOT NULL, reason text NOT NULL DEFAULT '', scores jsonb NOT NULL,
 feedback jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS transcript_revisions_owner_session_idx ON transcript_revisions(user_id,session_id);
CREATE TABLE IF NOT EXISTS feedback_events (
 id serial PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id integer NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('recognition','unhelpful')), comment text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS feedback_events_owner_session_idx ON feedback_events(user_id,session_id);
