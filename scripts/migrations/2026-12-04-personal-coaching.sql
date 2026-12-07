-- Additive upgrade: personal communication coach assessments and exercise-to-skill improvement tracking.

-- 1. Personal coaching assessments table
CREATE TABLE IF NOT EXISTS personal_coaching_assessments (
  id                 serial PRIMARY KEY,
  user_id            text    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assessment_date    timestamp NOT NULL DEFAULT now(),
  focus_skill        text    NOT NULL,
  previous_score     integer NOT NULL,
  current_score      integer NOT NULL,
  improved           boolean NOT NULL DEFAULT false,
  coaching_feedback  text    NOT NULL,
  suggested_exercise_key text NOT NULL,
  sessions_analyzed  integer NOT NULL,
  communication_goal text,
  created_at         timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS personal_coaching_user_idx ON personal_coaching_assessments(user_id, created_at);

-- 2. Link coaching completions to personal coaching assessments and skill
ALTER TABLE coaching_completions
  ADD COLUMN IF NOT EXISTS skill text;
ALTER TABLE coaching_completions
  ADD COLUMN IF NOT EXISTS personal_coaching_assessment_id integer
    REFERENCES personal_coaching_assessments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS coaching_completions_skill_idx ON coaching_completions(skill);
CREATE INDEX IF NOT EXISTS coaching_completions_assessment_idx ON coaching_completions(personal_coaching_assessment_id);
