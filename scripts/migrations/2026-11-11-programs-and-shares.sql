-- Guided sprint history and revocable capability links. Existing data is unchanged.
CREATE TABLE IF NOT EXISTS learning_sprint_enrollments (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id text NOT NULL,
  catalog_version text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'abandoned')),
  catalog_snapshot jsonb NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  abandoned_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS learning_sprint_enrollments_id_user_idx
  ON learning_sprint_enrollments(id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS learning_sprint_one_active_per_user_idx
  ON learning_sprint_enrollments(user_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS learning_sprint_owner_history_idx
  ON learning_sprint_enrollments(user_id, started_at);

CREATE TABLE IF NOT EXISTS learning_sprint_completions (
  sprint_id text NOT NULL,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id text NOT NULL,
  item_snapshot jsonb NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sprint_id, item_id),
  CONSTRAINT learning_sprint_completions_owner_fk
    FOREIGN KEY (sprint_id, user_id)
    REFERENCES learning_sprint_enrollments(id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS learning_sprint_completions_owner_idx
  ON learning_sprint_completions(user_id, completed_at);

-- This composite key lets the share foreign key enforce report ownership in the database.
CREATE UNIQUE INDEX IF NOT EXISTS practice_sessions_id_user_idx
  ON practice_sessions(id, user_id);
CREATE TABLE IF NOT EXISTS report_shares (
  share_id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id integer NOT NULL,
  token_hash varchar(64) NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_shares_owned_session_fk
    FOREIGN KEY (session_id, user_id)
    REFERENCES practice_sessions(id, user_id) ON DELETE CASCADE,
  CONSTRAINT report_shares_expiry_check CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS report_shares_token_hash_idx
  ON report_shares(token_hash);
CREATE INDEX IF NOT EXISTS report_shares_owner_session_idx
  ON report_shares(user_id, session_id, created_at);
CREATE INDEX IF NOT EXISTS report_shares_expiry_idx
  ON report_shares(expires_at);
