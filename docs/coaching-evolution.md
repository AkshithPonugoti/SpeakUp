# Coaching and analysis

The app uses PostgreSQL through `DATABASE_URL`. Run
`node scripts/migrate-evolution.mjs --check` to check connectivity and
`node scripts/migrate-evolution.mjs` to apply additive upgrades. Existing account
and report counts are checked before and after the migration. The runner discovers
every dated `scripts/migrations/*.sql` file, orders them lexically, and records each
filename and SHA-256 checksum in `schema_migrations`. It refuses changed applied
files. Root `.env` is optional when `DATABASE_URL` is already in the environment.
Compose uses the guarded `--initialize` option: only a database with an empty public
schema is initialized from the current Drizzle schema before additive migrations.

The recording studio uploads a private input and follows its database-backed
analysis job over authenticated server-sent events. Owner-scoped polling remains a
fallback when EventSource is unavailable or disconnected. Closing the page does not
stop accepted work while the server remains online.
Retries use a stable recording request key. Worker leases, deadlines, unique keys,
and bounded retry rules prevent duplicate saved reports. A provider request may
need to be repeated after a process crash; external billing cannot be made atomic
with a SQL transaction. Keep the API running for analysis and hourly retention.

New audio reports record transcription provenance. Valid Whisper word timestamps
enable word-level seeking and active-sentence highlighting; historical segment
timestamps remain passage-approximate, and other reports use untimed playback. The waveform,
pause markers, bounded YIN-style pitch samples, and adjacent-frame vocal-stability
observations are derived from decoded audio. Live WPM uses a bounded 15-second
rolling window of optional browser speech recognition and decays during pauses.
These values are descriptive estimates outside the six scored skills;
they do not assess emotion, health, psychological confidence, or pronunciation.

The optional three-second Sound Check discards a one-second warm-up and samples two
seconds of ambient RMS locally. It retains only a quantized pause-detection method
and threshold with the private take; raw samples, audio, and device identifiers are
discarded. Skipped or unsupported checks use the standard threshold. Saved pause
totals and waveform pause markers use the same threshold.

Optional visual-presence coaching uses MediaPipe in the browser. Camera frames,
images, video, and landmarks are never uploaded or retained. Reports may store only
bounded aggregate face-presence, estimated camera-gaze, framing, and head-stability
metrics with sample counts. A local live cue waits for five continuous seconds of
poor framing or eligible gaze away before prompting the learner, and clears when
corrected. Camera gaze is not proof of eye contact.

Gemini calls use an explicit model chain. The default is `gemini-2.0-flash` followed
by `gemini-1.5-flash`; `GEMINI_MODEL_CHAIN` can override it with one to four bounded,
explicit comma-separated model IDs. Floating aliases and empty/unsafe values fail
configuration validation. A Gemini operation tries models in order before the app
falls back to the other provider. New transcription and grading provenance stores
the model that succeeded; adaptive baselines continue to accept older explicitly
versioned Gemini transcription sources.

The Transcript tab offers corrected text evaluation and issue reporting. The
original report and audio stay unchanged. Revisions assess grammar, vocabulary,
structure, and relevance, and can be exported as clearly labeled edited-text PDFs.
They never earn speaking progression, streaks, or achievements.

Practice and Coaching include saved audience/job/purpose/time preferences. Adaptive
practice uses three original-audio samples of at least 30 words in the same mode
and rubric as a baseline. After baseline, three consecutive target-skill scores
at least 75 recommend harder practice; three below 50 recommend easier practice.
Learners can override the difficulty. These rules are coaching heuristics, not
validated proficiency cutoffs.

Roleplay supports three to five interview or conversation replies, contextual
follow-ups, saved resume, and a final language/response review. Browser speech is
the free, private default. An account may select OpenAI `tts-1` or ElevenLabs when
configured by the operator. Cloud speech is generated only after an explicit play
action, never changes vendors silently, and is cached only for the active prompt in
the browser. Auto-speak remains browser-only; replay and mute controls cancel
playback before microphone capture. Recorded replies are transcribed without retaining their
audio; editing one changes its label to typed. A bounded interaction-timing estimate
can measure prompt display or speech end to the first input, but it is not a score.
Roleplay cannot assess interruptions, acoustic listening, or speaking mastery. If
providers fail, follow-ups use an explicitly labeled local fallback and a summary
without invented scores. Finished conversations can export owner-scoped PDF and
inert Markdown briefs with the actual prompt/reply sequence, interaction timing,
and saved recommendations. Exports contain text only because SpeakUp does not retain
Roleplay learner audio; recorded replies may have been transiently processed by the
configured transcription providers under their own terms.

Guided Programs stores versioned snapshots for three ordered five-day sprints and
keeps one active sprint per account. Completion is intentionally self-reported;
assignments can open in the recording studio, but a recording does not automatically
verify completion. Expiring report links are revocable capabilities whose secrets
remain in URL fragments and are stored only as hashes. Public report projections
exclude account IDs, audio, request IDs, and provider/job internals.

## Grading evaluation

`node scripts/evaluate-grading.mjs` lists the synthetic fixtures without API calls.
Use `--live --repeats=3 --provider=gemini` to measure repeated model output.
`--samples=clear-general,clear-interview` limits cost, and
`--output=.local/grading-results.json` saves scores, actual provider/model,
score ranges, standard deviation, and expected-band results. Live runs make paid
provider requests using only the selected repository fixtures.

Import optional human reference scores with `--reviews=path.json`:

```json
[
  {
    "sampleId": "clear-general",
    "overall": 82,
    "reviewer": "Your reviewer name",
    "reviewedAt": "2026-10-09",
    "rubricVersion": "2026-10-v1"
  }
]
```

The file must name real reviewers and their actual scores. Synthetic ranges are
starter regression expectations; they are not human-validated standards. Review
metadata must match each fixture's rubric version. Agreement statistics show mean
absolute error only when a human score is supplied.

Profile provides private JSON account export and recording-retention previews.
Retention defaults to keeping audio until manually deleted. A confirmed 30/90-day
policy deletes expired audio while preserving transcripts and reports. Backups and
optional SMTP setup are documented in `operations.md`; development keeps local
email previews. Never put credentials into source control or chat.
