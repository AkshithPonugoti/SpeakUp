# SpeakUp Coach

**An AI-powered public-speaking practice platform that turns recorded speech into actionable coaching.**

SpeakUp lets learners practice with guided topics, record and review their takes, receive evidence-based feedback across six communication skills, and track progress over time. Accounts, reports, learning activity, XP, and achievements are stored in PostgreSQL.

> **Portfolio note:** SpeakUp has no shared demo account or fixture-backed demo reports. For a walkthrough, create a local account and generate a genuine report using an available AI provider.

## Highlights

- **Six-skill feedback:** grammar, vocabulary, fluency, structure, relevance, and observable communication confidence.
- **Evidence-linked reports:** strengths, improvement areas, transcript evidence, grammar corrections, filler words, suggested practice, and improved wording that aims to preserve the speaker’s meaning.
- **Practice studio:** record, pause/review, replay, retry, and resume recoverable takes.
- **Progress tracking:** history, skill trends, comparisons, weekly goals, streaks, XP, and achievements.
- **Guided learning:** five-day practice sprints, coaching exercises, and conversational roleplay.
- **Privacy-conscious delivery observations:** browser-derived pacing, pitch variation, and optional visual-presence estimates are presented separately from AI grading.
- **Account-owned reports:** authenticated history, private recordings, PDFs, and optional expiring/revocable read-only report links.
- **Deployment choices:** local development or Docker Compose.

## Tech stack

- **Frontend:** React, Vite, TypeScript
- **Backend:** Node.js, Express, TypeScript
- **Database:** PostgreSQL with Drizzle
- **AI providers:** OpenAI and Gemini, with configurable preference/fallback
- **Testing:** Node tests, typecheck/build, Playwright end-to-end flows
- **Deployment:** Docker Compose, nginx, PostgreSQL

## Architecture

```mermaid
flowchart LR
  Browser[React browser app] -->|Session cookie and API requests| API[Express API]
  API --> DB[(PostgreSQL via Drizzle)]
  API --> AI[OpenAI / Gemini]
  API --> Jobs[Analysis worker and job store]
  Jobs --> DB
```

The browser captures speech and computes supported local delivery estimates. The authenticated API handles analysis, provider credentials, account-scoped data, and job orchestration. Reports and account history are persisted in PostgreSQL. Provider secrets remain server-side.

## Run locally

### Prerequisites

- Node.js 24
- pnpm
- PostgreSQL
- At least one AI provider API key (`OPENAI_API_KEY` or `GEMINI_API_KEY`) with available quota

### Setup

1. Install dependencies:
   ```bash
   pnpm install --frozen-lockfile
   ```
2. Copy `.env.example` to `.env` if you do not already have one. Configure the database connection and at least one AI API key. **Never commit `.env`.**
3. For a new, empty development database, create the schema:
   ```bash
   pnpm --filter @workspace/db run push
   ```
   Review proposed schema changes before applying them to an existing database.
4. Start the API in one terminal:
   ```bash
   pnpm --filter @workspace/api-server run dev
   ```
5. Start the frontend in another terminal:
   ```bash
   pnpm --filter @workspace/speakup run dev
   ```
6. Open **http://localhost:23998** in Chrome or Edge and grant microphone/speech-recognition permissions. Camera access is optional.

The API listens on port `8080`. Development and production preview proxy `/api` and `/uploads` to it. Private recordings and pending analysis inputs default to `artifacts/api-server`; set `STORAGE_ROOT` to an absolute persistent path in production.

## Run with Docker Compose

1. Copy `.env.example` to `.env` if needed and configure at least one AI API key. The included PostgreSQL credentials are local-only defaults.
2. Start the stack:
   ```bash
   docker compose up --build
   ```
3. Open **http://localhost:23998**. If you change `WEB_PORT`, set `APP_ORIGIN` to the matching public origin.

Compose runs PostgreSQL, the API with its analysis worker, and an nginx-served SPA. nginx keeps `/api` and `/uploads` on the frontend origin; the API remains internal on port 8080. PostgreSQL data and private `STORAGE_ROOT` files use separate named volumes.

- `docker compose down` stops containers and preserves volumes.
- `docker compose down -v` deletes the volumes and their data.

At startup, the API takes a database advisory lock. An empty database is initialized from the current Drizzle schema, then dated additive SQL migrations are applied in lexical order and recorded with SHA-256 checksums. A nonempty database missing the core schema is rejected rather than reset. Use `NODE_ENV=production` only behind HTTPS and set `APP_ORIGIN` to the public HTTPS origin so secure authentication cookies work.

## How practice and feedback work

1. Create an individual account and choose a speaking mode or topic.
2. Prepare and record a response (minimum five seconds for grading).
3. Review, replay, or retry the take; supported drafts checkpoint locally for recovery.
4. Submit for server-side transcription and AI analysis.
5. Explore the report, transcript evidence, suggestions, and saved progress.

The six rubric dimensions are grammar, vocabulary, fluency, structure, relevance, and observable communication confidence. The server validates scores and calculates the weighted overall grade. These scores are transcript-based; browser delivery observations do **not** change the AI grade or infer emotion, health, personality, or psychological confidence.

### Recording and recovery

- Recordings must be under 25 MB. Supported formats include WebM, WAV, MP4, and Ogg.
- A browser transcript can be submitted without audio.
- Draft recordings checkpoint to account-scoped IndexedDB on the device approximately every three seconds. After a refresh or crash, users can resume or discard a saved take; an interrupted take may lose its newest few seconds.
- Upload progress and AI analysis are tracked separately. Failed submissions retain the draft, and stable request IDs help prevent duplicate reports on retry.
- Analysis stages use authenticated server-sent events, with owner-scoped polling as a fallback.

### Reports

Reports include Overview, Transcript, Improve it, Compare, and Grading guide sections. Expand skill scores to inspect transcript evidence and next steps. PDF downloads include saved report sections. When safe provider timing is available, transcript words synchronize with audio playback; otherwise the transcript remains readable without precise timing. Compare attempts when topic, mode, and rubric version match.

### Optional local delivery signals

- **Sound Check:** samples ambient loudness locally to calibrate pause detection. Raw samples and audio are not retained or uploaded.
- **Pacing and voice estimates:** supported browsers can estimate speaking activity, pauses, and bounded fundamental-frequency variation. These are recording estimates, not clinical measurements; noise and recognition quality affect them.
- **Visual-presence coaching:** optional MediaPipe processing samples camera frames in the browser. Video, images, and face landmarks are not recorded or uploaded. Only bounded aggregate estimates (such as presence, framing, estimated gaze, and head stability) may be sent for report context, and they remain outside AI scoring.

### Learning and roleplay

- Coaching exercises support start, pause, resume, reset, checklists, and self-reflection. Completed self-reviewed practice is saved to the account; it is tracked separately from AI grades and XP.
- Guided Programs offers versioned five-day Filler Words, STAR Interview, and Executive Elevator Pitch sprints. One sprint can be active at a time.
- Roleplay uses browser speech synthesis by default. Optional cloud synthesis can use OpenAI or ElevenLabs when configured; it is manual, may incur provider charges, and generated audio is not persisted by SpeakUp.
- Finished roleplays can be downloaded as owner-only PDF or Markdown briefs. Learner reply audio is not included because it is not retained.

## Accounts, privacy, and security

- Individual email/password accounts; email addresses are unique and passwords must be 10–128 characters.
- Saved reports and recordings are owner-only. Shared demo login is retired.
- Password-reset links are one-time and expire; reset revokes existing login sessions.
- Account deletion requires the current password and typed email confirmation, removes owned data, and clears this device’s saved take/reflection cache.
- Private recordings and credentials are excluded from Git. Keep `.env` out of commits.
- Optional report sharing creates an expiring, revocable read-only link. Shared reports omit audio, account identifiers, request IDs, and provider/job internals.

See [authentication details](docs/authentication.md) and [operations](docs/operations.md) for account behavior, SMTP, private exports, recording retention, and guarded backup/restore procedures.

## AI provider configuration and limitations

OpenAI is preferred by default. Gemini can be preferred with `AI_PROVIDER=gemini`; its configured model chain is tried before provider fallback. The current implementation supports explicit Gemini model IDs through `GEMINI_MODEL_CHAIN` (one to four safe IDs); restart the API after changing `.env`. Transcription and grading provenance records the provider/model that succeeded.

Grading is an AI-assisted coaching estimate, not a validated certification or human proficiency assessment. Text-evidence coverage is labelled limited, moderate, or strong based on sample length; it is not a statistical confidence measure. The included synthetic grading samples are regression fixtures, not a human-validated benchmark.

**Known dependency limitation:** the current production dependency audit leaves one high-severity Zod 3 advisory. Remediation requires a Zod 4 major-version migration and should be reviewed before exposing the application to untrusted public traffic.

## Tests and checks

```bash
pnpm test
node --test scripts/auth-security.test.mjs
pnpm run typecheck
pnpm run build
pnpm run test:e2e
```

The test suites cover recording lifecycle/retry, audio estimates, transcript matching, exercise completion, account/audio privacy, request validation, and AI evidence. Playwright end-to-end flows use a fixture API; they do **not** validate PostgreSQL or live Gemini behavior.

For optional live-provider regression checks (requires quota):

```bash
node scripts/evaluate-grading.mjs --live --provider=gemini
# or
node scripts/evaluate-grading.mjs --live --provider=openai
```

Only the included invented sample speeches are sent in this evaluation.

## Portfolio walkthrough (60–90 seconds)

Prepare a local account and a genuine analyzed speech before presenting; there is no shared demo login or synthetic report mode.

1. Show the Dashboard’s session count, best score, streak, and practice time.
2. Open History and select a saved report.
3. Expand a skill score to show evidence and a recommended next step.
4. Open Practice and demonstrate the recording studio.
5. If time and provider quota permit, record a short response and submit it for live feedback. Provider latency varies.

## Documentation

- [Authentication](docs/authentication.md)
- [Operations](docs/operations.md)
- [Coaching evolution](docs/coaching-evolution.md)

---

Built as a full-stack learning and coaching project. Feedback is intended to support practice, not replace professional assessment.
