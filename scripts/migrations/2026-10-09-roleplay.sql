ALTER TABLE learning_preferences ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT '';
ALTER TABLE learning_preferences ADD COLUMN IF NOT EXISTS job_role text NOT NULL DEFAULT '';
ALTER TABLE learning_preferences ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT '';
ALTER TABLE learning_preferences ADD COLUMN IF NOT EXISTS time_limit_seconds integer CHECK (time_limit_seconds IN (30,60,90,120,180,300));
CREATE TABLE IF NOT EXISTS learning_progress (
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, mode text NOT NULL, rubric_version text NOT NULL,
 target_skill text, recommended_level text NOT NULL DEFAULT 'medium' CHECK(recommended_level IN ('easy','medium','hard')),
 override_level text CHECK(override_level IN ('easy','medium','hard')), successful_steps integer NOT NULL DEFAULT 0, updated_at timestamp NOT NULL DEFAULT now(), PRIMARY KEY(user_id,mode,rubric_version)
);
CREATE TABLE IF NOT EXISTS roleplay_conversations (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, mode text NOT NULL CHECK(mode IN ('interview','conversation')), scenario text NOT NULL, max_turns integer NOT NULL CHECK(max_turns BETWEEN 3 AND 5), status text NOT NULL DEFAULT 'active', opening_prompt text NOT NULL, context jsonb NOT NULL, summary jsonb, created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS roleplay_owner_idx ON roleplay_conversations(user_id,updated_at);
CREATE TABLE IF NOT EXISTS roleplay_turns (
 id text PRIMARY KEY, conversation_id text NOT NULL REFERENCES roleplay_conversations(id) ON DELETE CASCADE, turn_number integer NOT NULL, client_key text NOT NULL, generation_key text, prompt text NOT NULL, answer text NOT NULL, source text NOT NULL DEFAULT 'typed', status text NOT NULL DEFAULT 'pending', followup text, provider text, created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS roleplay_turn_key_idx ON roleplay_turns(conversation_id,client_key);
CREATE UNIQUE INDEX IF NOT EXISTS roleplay_turn_number_idx ON roleplay_turns(conversation_id,turn_number);
