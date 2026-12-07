# Private email, recording retention, and backups

Development defaults to private HTML email previews under `.local/email-previews`; production defaults to disabled delivery. Set `EMAIL_DELIVERY=smtp` explicitly to enable mail. Configure `SMTP_HOST`, `SMTP_PORT` (465 for TLS or 587 for STARTTLS), `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` (one email address), and a credential-free HTTPS `APP_ORIGIN` in `.env`. Connections use certificate verification and bounded timeouts. Never commit credentials.

Use `/api/healthz` for the cheap process liveness probe. Use `/api/readyz` for traffic admission; it returns 503 unless PostgreSQL responds and both private storage directories accept a probe file.

## Compose deployment

`docker compose up --build` starts PostgreSQL, the API with its analysis worker, and nginx on `WEB_PORT` (23998 by default). nginx serves the SPA with history fallback and proxies `/api` and `/uploads` to the API on internal port 8080. The `postgres_data` and `private_storage` named volumes persist database and private recording/job input data. Do not expose the private storage volume through nginx. `docker compose down` keeps the volumes; adding `-v` destroys both and is not an ordinary restart procedure.

The API startup command runs `node scripts/migrate-evolution.mjs --initialize` before accepting traffic. Under one advisory lock, it initializes the current Drizzle schema only when the public schema has no relations, then applies unapplied dated SQL migrations in lexical order. A nonempty database with missing core tables fails closed; startup never runs a destructive reset. Applied filenames and SHA-256 checksums are stored in `schema_migrations`, and changed applied files are rejected. `node scripts/migrate-evolution.mjs --check` only reads connectivity, core schema, checksums, account/report counts, and pending state; it does not create the ledger or acquire a migration lock. Both commands use `DATABASE_URL` from the process and fall back to root `.env` when that file exists.

The Compose defaults are for local HTTP development. For a public deployment, use unique database credentials, terminate TLS at a trusted proxy, set `NODE_ENV=production`, and set `APP_ORIGIN` to the credential-free HTTPS origin. Never put AI or SMTP secrets in the image or Compose file; supply them through the deployment environment. The API service is intentionally not published to the host.

## Optional Roleplay voices

Browser speech synthesis is always available as the free/private account default when the browser supports it. OpenAI Roleplay speech reuses `OPENAI_API_KEY` and is fixed to `tts-1` with the server-selected `alloy` voice. ElevenLabs requires both `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID`; partial configuration is treated as unavailable. `AI_PROVIDER` does not select the Roleplay speech provider because each account chooses it explicitly in Profile.

Cloud playback sends the current stored coach prompt to the selected provider. A follow-up can quote details from a learner's prior reply, so operators should disclose that data flow and provider retention terms. SpeakUp does not persist generated audio: the browser keeps one active-prompt object URL for replay, revokes it on prompt/provider changes, and requests new paid audio only after an explicit play action. Provider quota and billing apply. The API derives text from an owner-scoped active conversation, rejects client-supplied text/model/voice overrides, applies paid-AI admission limits, caps response bytes, and returns `Cache-Control: private, no-store`.

Finished Roleplay conversations can export a private PDF or Markdown brief. The endpoints verify the conversation owner before reading turns, project only saved prompts/replies/timing/feedback, never call an AI provider during export, and return fixed attachment filenames with private no-store headers. Exports contain no account IDs, provider internals, generation keys, or audio. Recorded learner replies are text-only in the brief because SpeakUp does not retain their audio after transient transcription; configured transcription providers may apply their own retention terms.

Validate configuration without connecting or sending:

```powershell
node --env-file=.env scripts/email-test.mjs
```

An operator can explicitly send one test email with `--send --to=you@example.com`. SMTP acceptance is not proof of inbox delivery. No real email was sent during implementation.

Profile offers a private JSON account export (excluding passwords, tokens, cookie sessions, and internal input paths) plus a filtered CSV report export. Both use inclusive date, Practice mode, and rubric-skill filters and are limited to 1,000 matching reports. CSV contains one owner-scoped row per original Practice session, bounded transcript/evidence excerpts, and formula-safe spreadsheet cells; a skill filter blanks unrelated evidence and scores. Exports contain personal data; store them privately. Recording retention defaults to keep until deleted. Choose 30 or 90 days, preview affected recordings, and confirm before saving. Cleanup removes only expired audio and preserves report content/scores. It runs hourly while the server is running, plus a manual cleanup action. A missing audio URL marks playback unavailable. New roleplay currently retains transcripts rather than audio files.

Install PostgreSQL client tools (`pg_dump`, `pg_restore`) on PATH. Stop the application while taking a backup so database and file snapshots agree. Backups contain sensitive data, and local permissions are restricted to the current OS account. The five newest successful backup directories are retained. Incomplete backups remain for inspection; do not restore one without its completed manifest.

```powershell
node --env-file=.env scripts/backup.mjs backup
```

Backups include the PostgreSQL custom-format dump, uploaded recordings, private pending analysis inputs, and account/report counts. The API and backup command use the same optional absolute `STORAGE_ROOT`; it defaults to `artifacts/api-server`. Credentials and `.env` are excluded. Store an encrypted off-device copy separately if needed. Scheduled execution requires an online machine and an OS scheduler; the backup command does not create a schedule.

Restore safely into a **new empty database** whose name ends in `_restore_test`. Set `RESTORE_DATABASE_URL` in your local environment; it must identify a different database from `DATABASE_URL`. Never point it at the active database. A first run is a dry run:

```powershell
node --env-file=.env scripts/backup.mjs restore backups/<backup-name>
node --env-file=.env scripts/backup.mjs restore backups/<backup-name> --confirm-restore
```

The confirmed command refuses nonempty targets, restores transactionally, compares user/report counts, and copies private files into a separate `backups/restore-files-*` directory. Verify login, reports, and owner-only playback against this test restore before promotion. Pending-job input paths belong to the original deployment: cancel or reconcile restored pending jobs before starting its worker. Promotion to an active deployment is a separate manual operation after verification. Database-plus-files backup support is not considered validated until this separate restore has actually succeeded.
