ALTER TABLE roleplay_turns
  ADD COLUMN IF NOT EXISTS response_latency_ms integer,
  ADD COLUMN IF NOT EXISTS latency_origin text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'roleplay_turns_response_latency_check') THEN
    ALTER TABLE roleplay_turns ADD CONSTRAINT roleplay_turns_response_latency_check
      CHECK (response_latency_ms IS NULL OR response_latency_ms BETWEEN 0 AND 1800000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'roleplay_turns_latency_origin_check') THEN
    ALTER TABLE roleplay_turns ADD CONSTRAINT roleplay_turns_latency_origin_check
      CHECK (latency_origin IS NULL OR latency_origin IN ('prompt_display', 'speech_end'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'roleplay_turns_timing_pair_check') THEN
    ALTER TABLE roleplay_turns ADD CONSTRAINT roleplay_turns_timing_pair_check
      CHECK ((response_latency_ms IS NULL) = (latency_origin IS NULL));
  END IF;
END $$;
