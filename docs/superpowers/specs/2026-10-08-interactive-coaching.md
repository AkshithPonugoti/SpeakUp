# Interactive SpeakUp coaching

The user approved implementing the previously proposed seven improvements and a more interactive UI.

Preserve the current React/Express/Postgres architecture, warm orange identity, AI provider fallback, existing reports, and microphone lifecycle guards. Add transcript highlighting and exact score evidence, same-topic retry comparison, timed coaching exercises with honest self-review, a recording review step retaining audio after API errors, and approximate audio-derived pauses. Show existing omitted feedback. Protect recordings by owner, delete recording files with sessions, and provide individual local accounts while retaining production OIDC.

New optional contracts: feedback.scoreEvidence [{skill,quote,reason,suggestion}], feedback.grammarCorrections [{original,corrected,explanation}], session/input.deliveryMetrics {audioDuration,speakingSeconds,pauseCount,longestPause}. Existing reports remain valid. Coaching completion is browser-local per account. Audio activity estimates do not measure emotion or psychological confidence. No extra dependencies or automatic reassignment of old demo data.
