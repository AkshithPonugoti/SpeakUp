CREATE TABLE IF NOT EXISTS account_storage_preferences (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  retention_days integer NOT NULL DEFAULT 0 CHECK (retention_days IN (0, 30, 90)),
  updated_at timestamp NOT NULL DEFAULT now()
);
