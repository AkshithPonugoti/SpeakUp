# SpeakUp learning platform upgrade

User approved all eight proposed improvements and a polished UI. Purpose: turn repeated speech feedback into measurable communication improvement while keeping recordings/accounts private.

Keep existing React/Express/Postgres and provider fallback. Add deterministic recent-history learning plans, six practice modes with versioned rubrics, skill/filler trends and weekly goals, AI-improved speech plus explained changes, confidence/limitations on feedback, recovery of per-user drafts with upload progress, full local account lifecycle, server-synchronized exercise reflections, and private PDF report exports.

User chose local HTML email previews for development. Do not send real email or expose reset tokens through unauthenticated APIs. Verification/reset links are preview files, token hashes are persisted, tokens expire and are single-use. Password reset revokes sessions. Deletion requires current credentials and removes only that account's files/data.

API additions: practiceMode default general with IDs general/interview/presentation/storytelling/debate/conversation; clientRequestId for idempotent analysis; Session practiceMode/rubricVersion optional. Feedback optional improvedSpeech:string, rewriteChanges:string[], assessmentReliability:{level:limited|moderate|strong,reasons:string[]}. New /api/rubrics, /api/learning and goal/completions endpoints, account recovery endpoints, /api/sessions/:id/report.pdf. Existing reports stay readable.

A fixed fixture corpus and deterministic rubric tests gate scoring code. An opt-in live grading evaluation reports drift against score bands; it is not a promise that AI grades are objective. PDF contains topic, scores, rubric, transcript, evidence/corrections, improvements and next steps.

No automatic deletion/reassignment of existing data. Additive schema migrations only. Tests use synthetic speech, never send saved private recordings to providers.
