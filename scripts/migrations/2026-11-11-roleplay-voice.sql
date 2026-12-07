ALTER TABLE learning_preferences
  ADD COLUMN IF NOT EXISTS roleplay_voice_provider text NOT NULL DEFAULT 'browser';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'learning_preferences_roleplay_voice_provider_check'
  ) THEN
    ALTER TABLE learning_preferences
      ADD CONSTRAINT learning_preferences_roleplay_voice_provider_check
      CHECK (roleplay_voice_provider IN ('browser', 'openai', 'elevenlabs'));
  END IF;
END $$;
