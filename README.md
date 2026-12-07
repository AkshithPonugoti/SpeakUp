# SpeakUp Coach

SpeakUp gives users a topic, records their speech, grades six communication skills, and provides a detailed report and coaching recommendations. Sessions, progress, XP, and achievements are stored in PostgreSQL.

## Local setup

Requirements: Node.js 24, pnpm, a PostgreSQL database, and at least one AI API key (`OPENAI_API_KEY` or `GEMINI_API_KEY`) with available credits or quota.

1. Run `pnpm install --frozen-lockfile`.
2. Copy `.env.example` to `.env` only if you do not already have `.env`. Fill in your database connection and API keys.
3. For a new, empty development database, run `pnpm --filter @workspace/db run push` to create its tables. Review any proposed schema changes before applying them to an existing database.
4. In one terminal, run `pnpm --filter @workspace/api-server run dev`.
5. In another terminal, run `pnpm --filter @workspace/speakup run dev`.
6. Open http://localhost:23998 in Chrome or Edge and allow microphone and speech recognition access. Camera access is optional and used only for local visual-presence estimates.

The API runs on port 8080. Development and production preview proxy `/api` and `/uploads` to it. Private recordings and pending analysis inputs default to `artifacts/api-server` independent of the launch directory; set `STORAGE_ROOT` to an absolute persistent path in production.

## Docker Compose

1. Copy `.env.example` to `.env` only if `.env` does not already exist, then add at least one AI API key. The included PostgreSQL credentials are local-only defaults.
2. Run `docker compose up --build`.
3. Open http://localhost:23998. If `WEB_PORT` changes, set `APP_ORIGIN` to the matching public origin.

Compose starts PostgreSQL, the API and its built-in analysis worker, and an nginx-served SPA. nginx keeps `/api` and `/uploads` on the frontend origin; the API remains internal on port 8080. PostgreSQL data and private `STORAGE_ROOT` files use separate named volumes. `docker compose down` preserves both; `docker compose down -v` permanently deletes them.

On startup, the API takes a database advisory lock. A truly empty database is initialized from the current Drizzle schema, then dated additive SQL migrations are applied in lexical order and recorded with SHA-256 checksums. A nonempty database missing the core schema is rejected rather than force-pushed or reset. Set `NODE_ENV=production` only behind HTTPS, and set `APP_ORIGIN` to that public HTTPS origin so Secure authentication cookies work.

Create an individual account from the sign-in page. Email addresses are unique, and passwords must be 10 to 128 characters. Saved reports and recordings are accessible only to their owner. Shared demo login is retired; existing demo data is preserved without being assigned to another account. Authentication uses standalone email/password accounts. See [authentication details](docs/authentication.md) for the additive database migration and account limitations.

## Speaking, grading, and AI failover

Select a topic, prepare, then speak for at least five seconds. Recorded audio is transcribed on the server before grading. OpenAI (`whisper-1` for transcription) is preferred by default. Gemini tries the explicitly pinned `gemini-2.0-flash`, then `gemini-1.5-flash`; set `AI_PROVIDER=gemini` to try that chain before OpenAI. The same preference applies to topic generation, grading, coaching recommendations, and roleplay. `GEMINI_MODEL_CHAIN` may contain one to four safe, explicit comma-separated Gemini model IDs. Empty entries, duplicates, floating `latest`, preview/experimental names, and unsafe characters are rejected. Each Gemini operation exhausts this chain before provider fallback, and transcription/grading provenance records the model that actually succeeded. Restart the API after changing `.env`.

The AI evaluates grammar, vocabulary, fluency, structure, relevance, and observable communication confidence. The server validates the scores and calculates the weighted overall grade. The report includes strengths, weaknesses, grammar errors, filler words, and suggested practice. These six scores remain transcript-based. Separate browser-computed delivery observations can describe pitch variation and visual presence, but they do not change the grade or infer emotion, health, personality, or psychological confidence.

Recordings must be smaller than 25 MB. The endpoint supports WebM, WAV, MP4, and Ogg, and saves audio for playback after grading succeeds. A browser transcript can still be submitted if no audio is supplied.

## Interactive practice flow

Choose a focus on the Practice page, generate a topic, and enter the recording studio. Stop to review your take, replay it, or record again. Recordings checkpoint into account-scoped IndexedDB on this device every three seconds. After refresh or a browser crash, choose to resume or discard the saved take. Interrupted takes are labelled and may lose the newest three seconds. Upload progress is separate from AI analysis; failures retain the draft, and a stable request ID prevents duplicate reports on retry. Job stages arrive over an authenticated server-sent event stream, with owner-scoped polling retained as a browser/network fallback.

Reports have Overview, Transcript, Improve it, Compare, and Grading guide tabs. New speeches include an improved version with explanations of wording and structure changes; the prompt requires preserving the speaker's ideas and facts. PDF downloads include every saved report section. Expand any of the six scores to inspect transcript evidence and suggested improvements. Grammar corrections, fillers, and repeated phrases are highlighted without rendering AI output as HTML. When Whisper supplies safe provider timing, transcript words seek the shared audio player and the active sentence is highlighted during playback; older segment timing remains passage-approximate, and untimed reports remain readable. Retry a topic from its report to compare score changes with your previous attempt.

The optional three-second Sound Check discards a one-second warm-up, samples about two seconds of ambient loudness locally, and saves only a bounded pause-detection method/threshold with the take. No Sound Check audio, raw samples, or device identifiers are retained or uploaded. The calibrated threshold is used consistently for speaking time and waveform pause markers; Skip uses the standard local threshold.

The browser can estimate speaking activity, internal pauses of at least half a second, and a bounded sample of fundamental-frequency variation when decoding is supported. It also shows one 15-second rolling pacing guide in the Recording room header when browser speech recognition is available: under 110 WPM is deliberate/slow, 120-150 is the target range, and over 165 is rushing. The estimate decays during pauses so it remains useful beyond the opening minute. Pitch, jitter-style, and shimmer-style values are recording estimates rather than clinical measurements. Background noise and recognition quality affect them.

Optional visual-presence coaching dynamically loads MediaPipe and samples camera frames only in the browser. Video, images, and face landmarks are never recorded or uploaded. During recording, an amber cue appears only after five continuous seconds out of frame or looking away and clears when corrected. Analyze sends only bounded aggregate face-presence, estimated camera-gaze, framing, and head-stability values; the report labels them as estimates and keeps them outside AI scoring.

Coaching exercises include start, pause, resume, and reset controls. Completing the full timer, checklist, and a reflection of at least ten characters saves self-reviewed practice to the account for access across devices. Older browser-only reflections can be explicitly synchronized from Coaching. Record a speech for that skill to receive AI grading. Exercise completion does not add server XP.

Guided Programs provides versioned five-day Filler Words, STAR Interview, and Executive Elevator Pitch sprints. Enrollment, ordered self-reported completion, and history are account-scoped; each assignment can open directly in the recording studio. Only one sprint can be active at a time.

Roleplay uses the browser's native speech synthesis by default. Profile can optionally select OpenAI `tts-1` or ElevenLabs when the server has the required credentials. Cloud synthesis is manual, may incur provider charges, sends only the current owner-scoped coach prompt, and is cached in memory for replay without a second provider request. Generated audio is never persisted by SpeakUp. Auto-speak remains browser-only; replay, mute, and microphone capture cancel safely so prompts are not recorded. The app stores an optional bounded interaction-timing estimate from prompt display or speech end to the learner's first typed input or recording start. It is not a performance score. Finished conversations can download an owner-only PDF or inert Markdown brief containing prompts, saved reply transcripts, timing estimates, and final recommendations. Learner reply audio is not included because SpeakUp does not retain it.

Deleting a report removes its saved recording and recomputes history totals. Previously earned XP and badges remain. Existing databases first need the earlier nullable columns below. Then run `node scripts/migrate-learning.mjs` for the additive learning/account upgrade. It preserves existing users/reports and adds mode, rubric version, retry ID, email verification, account actions, learning preferences, and coaching completions:

```sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash varchar;
ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS delivery_metrics jsonb;
```

## Checks

- `pnpm test`: recording lifecycle and retry, audio estimates, transcript matching, exercise completion, account/audio privacy, request validation, and AI evidence tests.
- `node --test scripts/auth-security.test.mjs`: account validation, secure sessions, throttling, and owner-only audio playback.
- `pnpm run typecheck`: check shared libraries and all application packages.
- `pnpm run build`: type-check and build the workspace.
- `pnpm run test:e2e`: Playwright browser flows against the fixture API; this does not exercise PostgreSQL or live Gemini.

Credentials and recordings are ignored by Git. Do not commit your `.env` file.

## Learning platform

Choose everyday speaking, interview answers, presentations, storytelling, debate, or conversation. Each mode uses a versioned six-skill rubric and suitable topic prompts. Overall grades use the displayed mode weights. Fewer than ten words cannot score above 35. Text evidence coverage is labelled limited, moderate, or strong from sample length; it is not a statistical confidence measure. Compare attempts with matching topic, mode, and rubric version.

The learning plan uses the latest ten recorded sessions and prioritizes skills repeatedly below 70, with a starting plan when fewer than three sessions exist. Dashboard trends show six skills and transcript filler occurrences per 100 words, with period/mode filters and an accessible data table. Weekly recording goals are saved to the account and count sessions in the last seven days. Self-reviewed coaching exercises are tracked separately from AI grades and XP.

Registration creates an email verification preview. Password reset links are requested from Sign in. In development, open the newest HTML message in `.local/email-previews`; no external email is sent. Links expire and work once; reset revokes existing login sessions. `APP_ORIGIN` controls the local link origin. Production delivery requires SMTP configuration. Account deletion requires the current password and typed email confirmation, removes only owned data, and clears this device's saved take/reflection cache. Older accounts without a password can set one through password reset.

PDF generation uses PDFKit. Configure `REPORT_FONT_PATH` with a server-owned font path when reports need broader Unicode script coverage; default Helvetica supports Latin text. PDFs remain authenticated owner-only downloads. A report owner can separately create an expiring, revocable read-only report link. Its random capability secret stays in the URL fragment, is posted only in the resolver body, and is stored server-side only as a SHA-256 hash. Shared reports omit audio, account identifiers, request IDs, and provider/job internals.

Fixed synthetic speeches live in `scripts/fixtures/grading-samples.json`. Run `node scripts/evaluate-grading.mjs --live --provider=gemini` (or `openai`) to check the broad expected ranges against a live provider. This sends only the included invented samples and requires API quota. These ranges are a starter regression check, not a human-validated proficiency benchmark.

See [operations](docs/operations.md) for SMTP, private exports, recording retention, and guarded backup/restore commands.

See [coaching upgrades](docs/coaching-evolution.md) for adaptive practice, saved roleplay, transcript revisions, durable analysis, and grading calibration.

## Architecture at a glance

```mermaid
flowchart LR
  Browser[React browser app] -->|session cookie, API requests| API[Express API]
  API --> DB[(PostgreSQL via Drizzle)]
  API -->|server-side credentials| AI[Gemini / configured AI provider]
  API --> Jobs[Analysis worker and job store]
  Jobs --> DB
```

The browser records and transcribes locally where supported, then submits a bounded transcript for authenticated analysis. Provider credentials remain on the API server; analysis reports and account-scoped history are stored in PostgreSQL. `pnpm test:e2e` exercises a browser against a fixture API, so it checks UI journeys but does not validate PostgreSQL or live Gemini behavior.

The current production dependency audit leaves one high Zod 3 advisory. Zod is used in API validation and shared contracts; the advisory fix requires Zod 4, so this major-version migration remains deferred and should be reviewed before exposing the demo to untrusted public traffic.

## Portfolio walkthrough (60–90 seconds)

Prepare one local account and a real analyzed speech beforehand; SpeakUp has no shared demo login or synthetic report mode. This keeps the walkthrough independent of live provider latency without presenting fixture output as real analysis.

1. Open the Dashboard and point out the account's session count, best score, streak, and practice time.
2. Open History and select a saved report from that account.
3. Expand a skill score to show its transcript evidence and suggested next step; use Compare only when a matching report is available.
4. Open Practice, choose a prompt, and show the recording studio. On a phone-sized viewport, the recording action is immediately visible; the privacy details and optional camera coaching stay available below it.
5. If time and provider quota allow, record a short answer, review its transcript, and submit it for live feedback. Provider response time varies.

## Screenshots

Portfolio screenshots should come from an authenticated local account with a genuine saved report. The Playwright fixture API contains scripted responses and is used only for automated UI checks, so fixture-backed reports are not presented as real analysis.

![SpeakUp Coach sign-in screen](docs/screenshots/sign-in.png)

This screenshot shows the real account-entry UI and contains no fixture account or analysis data.


