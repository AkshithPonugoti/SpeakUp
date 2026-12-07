# Learning Platform Implementation Plan

> **For agentic workers:** Implement scoped independent subsystems in parallel and integrate through the contracts below. Steps use checkbox syntax.

**Goal:** Implement all eight approved learning and account improvements with polished accessible UI.

**Architecture:** Extend current routes and generated optional contracts. Store account tokens, weekly goals and coaching completions in owner-scoped tables; store draft audio per user in IndexedDB. Reuse provider fallback and validate outputs.

**Tech Stack:** React, TypeScript, Express, Drizzle/Postgres, browser IndexedDB/XHR, existing AI SDKs, node:test, PDFKit for portable exports.

**Spec:** docs/superpowers/specs/2026-10-08-learning-platform.md

## Global Constraints

- Existing reports/users remain intact; migrations are additive.
- Local email previews only, no external message delivery.
- Token hashes only, expiry/single use, reset session invalidation, deletion credential confirmation.
- Transcript assessment never claims psychological confidence or vocal pronunciation.
- Synthetic fixtures only for live evaluation.

## Review Focus

- Old reports and mixed-mode comparison remain honest/readable.
- IndexedDB failure, crash, unmount and delayed writes never disclose another account's recording.
- Retrying after a saved response is lost cannot duplicate reports.
- Tokens cannot be reused or leaked through public APIs, logs or previews served anonymously.
- PDF long text paginates and exports all report sections without clipped content.

## Task 1: Account lifecycle

Files: auth/account routes, auth/actions/email helpers and schemas, Login/Profile/AccountControls, account tests.
- [x] Test token hash/expiry/atomic consume and session revocation.
- [x] Add verification/reset local previews and UI; allow practice before verification.
- [x] Add credential-confirmed account deletion and deleted-user session rejection.

## Task 2: Recording recovery

Files: Record.tsx, recording-drafts helper, own draft tests.
- [x] Test per-user draft isolation, ordered saves/deletes and XHR progress/errors.
- [x] Save periodic chunks and completed take, restore/discard UI, abort-safe submit.
- [x] Preserve clientRequestId per take and send mode; clear only successful/discarded draft.

## Task 3: Learning and progress

Files: learning schema/router/helper/client, Coaching/Dashboard/Practice, own plan tests.
- [x] Test recurring low scores, word-boundary filler counts and empty history.
- [x] Implement owner-scoped goals/completion persistence and recent learning plan.
- [x] Add mode selector, skill/filler charts, weekly goal and polished coaching dashboard.

## Task 4: Grading and reports

Files: rubrics helper/router, ai/session/topic routes and schemas, Analysis, PDF helper, calibration fixtures/tests.
- [x] Test weights/bands, insufficient-content reliability and mode-specific weighted scores.
- [x] Add improved-speech/change explanations and calibrated rubric prompts.
- [x] Add owner-scoped idempotency, optional contracts/codegen and portable PDF export.
- [x] Add rewrite/standards/reliability UI and private PDF button.

## Task 5: Integration

- [x] Export/mount new schemas/routes and apply additive SQL preserving row counts.
- [x] Update fixtures, run all tests/typecheck/build and independent security review.
- [x] Verify desktop/mobile, draft recovery and progress; live synthetic grading/account flows.
- [x] Render/extract sample PDF and document local email previews/evaluation limitations.
