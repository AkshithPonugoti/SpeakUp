-- Additive upgrade: add formality_level and tone to learning_preferences,
-- and create the organizations, organization_members, assignments, and session_reviews tables.

-- 1. New columns on learning_preferences
ALTER TABLE learning_preferences
  ADD COLUMN IF NOT EXISTS formality_level text NOT NULL DEFAULT 'professional';

ALTER TABLE learning_preferences
  ADD COLUMN IF NOT EXISTS tone text NOT NULL DEFAULT 'confident';

-- 2. Organizations
CREATE TABLE IF NOT EXISTS organizations (
  id          text PRIMARY KEY,
  name        varchar(200) NOT NULL,
  slug        varchar(100) NOT NULL UNIQUE,
  plan        text NOT NULL DEFAULT 'free',
  created_at  timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS organizations_slug_idx ON organizations(slug);

-- 3. Organization members
CREATE TABLE IF NOT EXISTS organization_members (
  id          text PRIMARY KEY,
  org_id      text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        text NOT NULL DEFAULT 'member',
  joined_at   timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS org_members_org_idx  ON organization_members(org_id);
CREATE INDEX IF NOT EXISTS org_members_user_idx ON organization_members(user_id);

-- 4. Assignments
CREATE TABLE IF NOT EXISTS assignments (
  id            text PRIMARY KEY,
  org_id        text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title         text NOT NULL,
  topic         text NOT NULL,
  category      text NOT NULL DEFAULT 'General',
  difficulty    text NOT NULL DEFAULT 'medium',
  practice_mode text NOT NULL DEFAULT 'general',
  assignee_id   text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigner_id   text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  due_date      timestamp,
  status        text NOT NULL DEFAULT 'open',
  created_at    timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assignments_org_idx      ON assignments(org_id);
CREATE INDEX IF NOT EXISTS assignments_assignee_idx ON assignments(assignee_id);

-- 5. Session reviews
CREATE TABLE IF NOT EXISTS session_reviews (
  id                 serial PRIMARY KEY,
  session_id         integer NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
  reviewer_id        text    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewee_id        text    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  timestamp_seconds  integer NOT NULL DEFAULT 0,
  type               text    NOT NULL DEFAULT 'text',
  content            text    NOT NULL,
  created_at         timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS session_reviews_session_idx  ON session_reviews(session_id);
CREATE INDEX IF NOT EXISTS session_reviews_reviewer_idx ON session_reviews(reviewer_id);

