-- Additive upgrade. Existing users, reports, recordings and achievements are preserved.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS practice_mode text NOT NULL DEFAULT 'general';
ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS rubric_version text;
ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS client_request_id text;
CREATE UNIQUE INDEX IF NOT EXISTS practice_sessions_request_idx ON practice_sessions(user_id, client_request_id);
CREATE TABLE IF NOT EXISTS account_actions (
  id varchar PRIMARY KEY, user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash varchar(64) NOT NULL UNIQUE, kind varchar NOT NULL,
  expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE INDEX IF NOT EXISTS account_actions_user_idx ON account_actions(user_id);
CREATE TABLE IF NOT EXISTS learning_preferences (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  weekly_goal integer NOT NULL DEFAULT 3
);
CREATE TABLE IF NOT EXISTS coaching_completions (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, exercise_key text NOT NULL,
  reflection text NOT NULL, elapsed_seconds integer NOT NULL,
  completed_at timestamp NOT NULL DEFAULT now(), PRIMARY KEY(user_id, exercise_key)
);
