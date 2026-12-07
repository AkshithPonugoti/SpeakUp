# Authentication and private recordings

SpeakUp uses individual email/password accounts. The server normalizes email addresses, requires a name of 1–80 characters and a password of 10–128 characters, and stores a random salt plus a scrypt password hash. Plaintext passwords are never saved or returned.

Sign-in and registration use `POST /api/auth/login` and `POST /api/auth/register`. Successful requests create a random session ID in the existing PostgreSQL sessions table and set an HttpOnly, SameSite=Lax cookie lasting seven days. The cookie is Secure in production or when the request uses HTTPS. Host the production frontend and API together behind HTTPS; local development uses the Vite proxy.

Failed sign-ins return the same error for unknown accounts and incorrect passwords. A bounded in-memory limiter allows 10 attempts per email and 30 per IP per 15 minutes across sign-in and registration. Cross-site browser authentication requests are rejected. The limiter is intended for one server process; multiple instances need a shared limit store. Restarting the server clears its counters. Requests behind a proxy share its IP limit until the deployment configures trusted proxy handling.

Local `GET /api/login` opens the account page. External-provider sign-in is removed; existing data is preserved.

For an existing database, apply this additive migration after reviewing the database target:

```sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash varchar;
```

The existing unique email constraint stays in place. Existing users receive a null password hash; no saved sessions, reports, or recordings are reassigned. Shared demo login is retired, and sessions with the old `mock-access-token` are invalidated. Their data remains in the database for an administrator to review.

Audio playback at `/uploads/:filename` requires authentication and a matching session record owned by the signed-in user. Other accounts receive a 404. Responses use private, no-store caching and support byte ranges for seeking. A deleted session no longer authorizes playback even if a file remains on disk.

Email verification and password reset use local HTML previews in development (`.local/email-previews`). Verification links expire in 24 hours and reset links in 30 minutes. Only SHA256 token hashes are stored; links work once, and new requests invalidate older links of the same kind. Reset revokes all existing sessions. Tokens use URL fragments and are removed from browser history when the Login screen opens. No public preview endpoint exists. Production SMTP is opt-in; see [operations](operations.md). Existing grading sends submitted audio to the configured transcription provider as described in the README. Password-account deletion requires the current password and exact email confirmation, removes only owned records/audio/previews, and clears this device's account caches and drafts. Existing accounts without passwords can set one using an email reset link before deleting. Run `node scripts/migrate-learning.mjs` to apply the additive account-action/learning schema upgrade.

Run `node --test scripts/auth-security.test.mjs` to check password handling, account isolation, cookies, throttling, legacy-session invalidation, and private recording playback.

## Analysis request limits

Authenticated speech analysis and analysis-job creation allow up to 20 requests per user per five-minute window and two concurrent requests per user. Limits use the authenticated database-backed session identity. Counters are held in process memory, so each API instance enforces its own limits; they reset on restart and do not provide a shared quota across replicas. These limits are code defaults with no environment-variable configuration. Rejected requests return 429 with `Retry-After` when the retry time is known. Analysis transcripts are limited to 50,000 characters by the OpenAPI request schema.
