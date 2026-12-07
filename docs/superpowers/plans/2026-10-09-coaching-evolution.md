# Coaching Evolution Implementation Plan

> For agentic workers: use superpowers:subagent-driven-development or executing-plans. User approved the design and explicitly requested implementation in this session.

Goal: deliver the approved coaching enhancements and remove platform-specific integrations while preserving SQL-backed data.

Architecture: React/Vite UI, Express API, existing PostgreSQL/Drizzle database, one SQL-backed worker. Additive migrations and private file storage.

Spec: ../specs/2026-10-09-coaching-evolution-design.md

## Global constraints

- Preserve existing accounts/reports; owner checks on every new endpoint.
- Original audio reports are immutable; edited text never earns speaking progression.
- Never fabricate timestamps or human grading references.
- Local email previews remain default; SMTP opt-in requires credentials.
- User explicitly requests removing all platform-specific folders/integrations.
- No unsolicited commits, deployment, or external email sends.

## Review focus

- Account deletion racing a worker cannot recreate data.
- Duplicate uploads/roleplay turns cannot create duplicate records.
- Missing timing metadata has an honest UI fallback.
- Incorrect transcript corrections cannot modify original scores.
- Retention defaults preserve audio; backups never expose credentials.

## Task 1: Standalone accounts and operational support

Files: lib/auth-web (rename), API auth/middleware/account/email, Vite configs, manifests, docs, backup scripts, AccountControls.
- [x] Add failing tests for standalone auth, validated SMTP config, and retention choices.
- [x] Remove OIDC/platform dependencies and rename frontend auth package; update callers/tests/config.
- [x] Implement SMTP opt-in, account data export, retention preview/cleanup, backup/restore commands.
- [x] Verify focused tests and list integration points for new schema/deletion cleanup.

## Task 2: Durable analysis and transcription provenance

Files: API analysis-jobs route/worker, AI transcription, DB jobs/session schema, Record page.
Interfaces: POST /api/analysis-jobs -> {id,status}; GET /api/analysis-jobs/:id -> stage/status/sessionId/error; startAnalysisWorker().
- [x] Add failing tests for timestamp validation and queue retry/lease/idempotency behavior.
- [x] Implement SQL job storage, bounded worker, restart recovery, owner-scoped polling.
- [x] Preserve synchronous endpoint compatibility; store optional original segments and provider source.
- [x] Switch recorder to uploads then polling, preserving draft/request IDs.
- [x] Verify restart/duplicate/deletion behavior and focused tests.

## Task 3: Adaptive practice, context, and roleplay

Files: learning schema/route/helpers, roleplay schema/route/helper, Practice/Coaching, Roleplay page.
Interfaces: learning context GET/PATCH; adaptive per-mode state; roleplay create/get/turn/finish endpoints.
- [x] Add failing tests for baseline/promotion rules, invalid context, and duplicate turns.
- [x] Implement saved context, mode-specific progression, override, and meaningful targets.
- [x] Implement saved three-to-five-turn roleplay with provider fallback and honest text/audio labels.
- [x] Build keyboard/mobile-friendly context/progression/roleplay UI.
- [x] Verify focused tests and account isolation.

## Task 4: Evidence playback, transcript revisions, calibration, and loading

Files: report enhancements schema/routes/helpers, Analysis components, App, grading fixture/evaluation script.
Interfaces: GET/POST /api/sessions/:id/revisions; POST feedback event; seek evidence uses validated original segments only.
- [x] Add failing tests for ordered timestamps, repeated evidence, immutable text revisions, evaluation statistics.
- [x] Implement private revisions/events; edit panel, separate evaluation, evidence-linked waveform.
- [x] Expand synthetic fixtures, repeat evaluation and human-reference import with provenance.
- [x] Lazy-load route pages and add accessible status/reduced-motion support.
- [x] Verify targeted tests.

## Task 5: Integration and verification

- [x] Compose schema exports/routes/startup and an additive migration for all new tables/columns.
- [x] Check SQL connectivity and existing counts, migrate transactionally, verify preserved counts.
- [x] Install changed dependencies, typecheck, run complete tests, production build.
- [x] Restart local app; test owner isolation, durable jobs, roleplay, revisions, retention, export, desktop/mobile.
- [ ] Validate backup restore using a separate temporary database where tooling permits. Blocked: PostgreSQL client executables are unavailable.
- [x] Scan source/config/dependencies for removed platform references.
- [x] Review final changes and report remaining external limitations accurately.

Ruling: implement in the user's current workspace to retain the running app and all prior uncommitted work; do not create a checkout that omits it.
Ruling: use the user's explicit 'go with these changes' as execution authorization; no further planning permission loop.

Verification: 149/149 automated tests passed; full workspace typecheck/build passed. After accessible select label fixes, frontend typecheck/build passed again. Desktop/mobile checks passed for context, progression override, roleplay refresh/finish, immutable transcript edits, waveform/evidence seeking, recording refresh recovery, upload retry, weekly goals, and coaching completion. Source/config/lock scan has no removed-platform references. SQL retained 3 users and 8 reports.

Live provider limitation: OpenAI transcription returned 429 (no credits remaining); Gemini returned 429 (daily free-tier quota exhausted). Complete live audio-to-report verification cannot pass until provider quota is available. Synthetic grading calibration completed some Gemini checks but its full repeated run did not pass; fixtures remain unreviewed by human experts.
