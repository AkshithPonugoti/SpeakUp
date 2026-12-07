# SpeakUp Coach: audio feedback, adaptive practice, and reliable processing

Status: proposed design for user review; implementation has not started.

## Purpose and constraints

Help a learner improve communication through recording, understandable evidence,
focused exercises, and realistic conversations. Implement the eight improvements
from the latest recommendation while keeping this a small, maintainable project.
Retain the current visual style and polish the new flows for desktop and mobile.
Preserve existing accounts, recordings, reports, verification/reset flows, and PDF exports.

The repository already connects to PostgreSQL using DATABASE_URL, pg, and Drizzle.
SQL is a query language; PostgreSQL is already a SQL database. The recommended
approach is to extend that database with additive migrations. SQLite would reduce
database-server setup for a fresh single-machine app, but requires converting the
existing PostgreSQL schema, transactions, session store, and data. MySQL also
requires a migration and adds no useful simplification here. Neither migration is
part of this proposal.

Use one Express process with a PostgreSQL-backed job worker. No Redis, separate
microservices, or always-connected realtime service is needed. Audio remains in
private server-owned files, with metadata and permissions stored in SQL.

## 1. Audio-linked evidence

Store original transcription and optional timed segments with their source and
timing quality. Providers must supply supported timestamps; validate ordered,
nonnegative timestamps bounded by the audio duration. Do not invent timestamps
from word count. When a provider returns plain text, show the transcript and
playback without claiming exact quote alignment.

Display an accessible waveform from the saved audio, a current-time indicator,
and segment buttons. Clicking evidence seeks to the segment containing the exact
quote only when alignment is available. Repeated matches expose the corresponding
segment choices instead of selecting an arbitrary occurrence. Pause markers use
audio activity estimates and are labeled estimates; they are not judgments about
emotion, pronunciation, or confidence. Old reports continue to work without timing.

## 2. Interactive roleplay

Add a private roleplay flow for interview and everyday conversation modes. The
learner selects a scenario; the coach presents a question, accepts a recorded or
typed reply, and generates a relevant follow-up. Offer three to five learner turns
and an explicit Finish action. Persist the conversation and each turn in SQL so
refreshing resumes it. One outstanding response per conversation prevents duplicate
turns. Retry failed generation without duplicating the submitted answer.

Grade relevance, answer structure, and responsiveness using the actual multi-turn
record. Typed turns receive language-only feedback. Listening comprehension can
only be inferred from responding to presented prompts; do not claim acoustic
listening or interruption detection from a text chat. Keep existing solo practice.

## 3. Adaptive progression

Give each practice mode a separate progression state. Establish a baseline from
three completed original-audio reports of the same mode and rubric version.
Choose one recurring weak skill and present a concrete exercise target.

Recommend the next difficulty when three consecutive eligible sessions meet the
target skill threshold of 75. Require a minimum 30-word sample. Recommend easier
practice after three consecutive eligible sessions below 50. Learners can override
the suggested level; explain the sample count and rule. Edited transcripts,
typed roleplay replies, and self-reviewed drills cannot unlock speaking mastery.
Persist targets, difficulty, and successful steps in SQL; no fabricated baseline.

## 4. Grading calibration

Expand synthetic fixtures across all six practice modes, including short,
irrelevant, borderline, strong, and filler-heavy samples. Version fixtures and
rubrics. Extend the evaluation command to repeat grading and report score ranges,
variance, expected-band failures, and the actual provider/model used.

Support importing human review scores and calculating model-to-human differences.
Mark samples unreviewed until a person supplies a review. Software cannot honestly
create an expert-validated benchmark by generating its own reference scores.
Retain existing sample-coverage labels and explain that length is not statistical
certainty. Language evidence must still quote the actual evaluated transcript.

## 5. Transcript correction and feedback reports

Keep the original speech report immutable. Add a transcript-edit panel with a
clear 'Evaluate edited text' action and optional reason for the correction.
Store each revision, parent report, edited transcript, separate language analysis,
and created time. Label revisions as edited-text evaluations; exclude them from
speaking trends, progression, streaks, and achievements. Preserve original audio
alignment; do not apply original timestamps to modified sentences.

Add 'Recognition mistake' and 'Feedback unhelpful' actions with optional comments.
Save owner-scoped feedback events in SQL. Reporting a problem does not silently
alter grades or send messages externally. Export identifies which version is used.

## 6. Fast loading and durable analysis

Lazy-load protected route pages with a visible accessible loading state, separating
large charts, recorder, and report code from the landing/login bundle.

Submit uploaded audio to a durable job endpoint. Save the private input before
returning HTTP 202 and a job ID. The worker claims a queued job transactionally,
tracks transcription and grading stages, and commits the report once. Job polling
is owner-scoped and resumes after refresh. Existing client request IDs retain
idempotency. Store deadlines, attempt counts, next retry time, worker lease, and
sanitized error categories. Reclaim expired leases on startup, with at most three
attempts for transient failures. Do not retry invalid input or permanently exhausted
quota automatically. SQL uniqueness prevents duplicate reports, but a crash after
an external AI call may require repeating that paid call; disclose this limitation.

Bound active jobs and per-user queued jobs. Deletion cancels queued work and prevents
in-flight results from recreating deleted data. Keep the existing synchronous
endpoint compatible during the frontend transition. Analysis continues while the
browser is closed only while the server is running.

## 7. Real-world practice goals

Extend learning preferences with optional audience, job role, purpose, and time
limit. Validate length and allowed time limits at the API boundary. Feed these
preferences into generated topics and roleplay prompts as learner data, not system
instructions. Show a compact context editor on Practice/Coaching and a saved summary.

Offer measurable targets such as 'state one main point and one example within
90 seconds'. Show observed duration separately from AI judgments about content.
Keep the existing weekly recording goal. Users can clear their context at any time.

## 8. Accessibility, email, backup, and retention

Add keyboard-operable audio controls, visible focus, form labels, descriptive errors,
polite status announcements, and reduced-motion support. Test mobile layouts,
tab order, dialogs, loading/error states, and contrast on the touched screens.

Keep local email previews as the development default, matching the user's existing
preference. Add opt-in production SMTP configuration, strict validation, bounded
timeouts, and a documented test command. Credentials belong only in .env. Do not
send real mail or claim production delivery works without a configured service.

Provide explicit recording-retention choices (keep until deleted, 30 days, 90 days)
with a preview of affected recordings. Default to keep until deleted. Retention
removes expired audio while retaining reports and marks playback as unavailable;
users can still delete complete reports through the existing flow. Cleanup is
idempotent and runs inside the existing process. Account deletion covers every new
table and associated file. Provide a private account data export.

Add a backup command for PostgreSQL plus private audio with restrictive local output
permissions, retention limits, and a restore procedure. Verify a restore in a
separate temporary database before calling backup support validated. Scheduling
can run in the app process while it is online; document that always-on scheduling
requires an always-on deployment. Backup archives are sensitive account data.

## SQL changes

Additive, versioned migration; no drops or owner reassignment:

- Extend learning_preferences with context, time limit, and recording retention.
- Extend practice_sessions with original timed segments and transcription source.
- Add analysis_jobs: owner, request key, input file, payload, stage, attempts,
  next attempt, lease expiration, result report, sanitized error, timestamps.
- Add roleplay_conversations and roleplay_turns with owner/parent relationships,
  stable turn keys, response status, optional audio, and report summaries.
- Add transcript_revisions and feedback_events linked to owned practice sessions.
- Add learning_progress with owner/mode/rubric key, target, and level.
- Add grading evaluation metadata only if needed for reviewed benchmark imports;
  synthetic fixture content remains versioned in the repository.

Use foreign keys, owner checks, bounded inputs, indexes, and unique request/turn keys.
Apply migrations transactionally and prove existing account/report counts remain
unchanged. Do not print DATABASE_URL or API credentials. Verify the configured
database connection with a read-only query before migrating. A failed database
connection is reported clearly rather than replaced with an empty database.

## Delivery and acceptance

Implement in order: database/job foundations; transcription provenance and timed
audio UI; corrections and context; adaptive progression and roleplay; calibration;
accessibility, email configuration, backup/export/retention; final UI verification.

Each slice needs focused tests for its new behavior. End-to-end acceptance covers:

- Existing users, reports, auth, audio permissions, and PDF exports still work.
- Jobs survive refresh and server restart without duplicate stored reports.
- Another account cannot inspect jobs, turns, revisions, or feedback events.
- Timed evidence seeks accurately when available and degrades honestly otherwise.
- Edited-text evaluations never raise speaking scores or achievements.
- Roleplay resumes after refresh and follows the user's prior response.
- Progression uses the documented mode-specific rules and allows overrides.
- Context and retention settings persist across signed-in devices.
- Retention/account deletion clean all corresponding private files and records.
- Expanded calibration reports distinguish synthetic from human-reviewed samples.
- Typechecks, relevant regression tests, production build, and desktop/mobile
  browser checks pass; initial route JavaScript size is compared before/after.

External limitations: human calibration requires human input; production SMTP
requires credentials; timestamp availability depends on the transcription provider.
These are reported accurately, with functional fallbacks, rather than faked.
