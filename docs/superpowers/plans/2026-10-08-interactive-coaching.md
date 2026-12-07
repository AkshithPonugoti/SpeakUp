# Interactive Coaching Implementation Plan

> **For agentic workers:** Use scoped parallel implementers for independent files and parent integration. Steps use checkbox syntax for tracking.

**Goal:** Complete the practice, feedback, exercise, and retry flow with private recording access.

**Architecture:** Keep current routes and generated API clients. Optional feedback and delivery fields preserve old sessions; existing user/session tables gain nullable fields for audio metrics and credentials.

**Tech Stack:** React, TypeScript, Express, Drizzle/Postgres, node:test, existing AI SDKs.

**Spec:** docs/superpowers/specs/2026-10-08-interactive-coaching.md

## Global Constraints

- Preserve existing reports and microphone cleanup.
- No new dependencies, no secret output, no upload of private saved recordings during verification.
- Evidence must quote transcript text; audio activity is approximate, confidence remains a transcript-based rubric.

## Review Focus

- API failure retains a playable draft and allows retry.
- Leading/trailing silence and silence-only audio must not manufacture pauses.
- Old reports without optional evidence remain readable.
- Cross-account recording access and deletion must fail without disclosing files.
- Unmount during conversion must not submit or leave the microphone running.

## Task 1: Recording studio

Files: Record.tsx, lib/audio-metrics.ts, scripts/audio-metrics.test.mjs.
Interface: measureAudio(Float32Array, number) returns deliveryMetrics contract from spec.
- [x] Write and run tests for silent/voiced/internal pauses.
- [x] Implement prepare/record/review states, playback, safe conversion, retained errors, retry comparison URL.
- [x] Verify microphone denial, races, and cleanup through recording regressions.

## Task 2: Interactive report and exercises

Files: Analysis.tsx, Coaching.tsx, focused helper and scripts/report-ui.test.mjs.
Interface: consume optional feedback evidence/corrections/deliveryMetrics; set speakup_current_topic and speakup_retry_session on retry.
- [x] Test boundary-safe highlighting and same-topic comparison helpers.
- [x] Implement tabbed report, expandable score evidence, omitted feedback, comparison and deletion.
- [x] Implement timer controls, completion reflection and per-user local progress.
- [x] Verify old reports and loading/error states.

## Task 3: Accounts and audio privacy

Files: auth.ts routes/schema, passwords.ts, recordings.ts, app.ts, Login.tsx, auth-security.test.mjs.
Interface: POST /api/auth/register and /api/auth/login use existing session cookies. /uploads/:filename requires owning authenticated user.
- [x] Test password verification, validation, ownership failures.
- [x] Implement local individual accounts with salted scrypt and attempt limits; preserve OIDC.
- [x] Protect audio route and document additive credential migration.

## Task 4: Integration and verification

Files: openapi.yaml, generated API files, ai.ts, sessions schema/routes, regression.test.mjs, index.css/layout if needed.
- [x] Test delivery bounds and evidence quote integrity, then add optional contracts and run codegen.
- [x] Add quoted score/correction prompts, remove invented quotes from provider output.
- [x] Persist metrics; delete owned audio safely and update aggregates after deletion.
- [x] Apply additive nullable DB columns only, preserving existing data.
- [x] Run pnpm test, all new node tests, typecheck/build, server HTTP privacy checks and browser UI checks.
