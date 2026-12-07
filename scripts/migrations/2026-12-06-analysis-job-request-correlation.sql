-- Additive upgrade: persist originating HTTP request ID on analysis jobs for
-- end-to-end async correlation without altering job semantics.
--
-- request_id records the validated x-request-id of the HTTP request that first
-- enqueued the job. It is not an idempotency key (client_request_id remains the
-- idempotency key) and is never overwritten when a duplicate request reuses an
-- existing job. Existing jobs with no request ID continue to function with NULL.

ALTER TABLE analysis_jobs
  ADD COLUMN IF NOT EXISTS request_id text;

CREATE INDEX IF NOT EXISTS analysis_jobs_request_id_idx ON analysis_jobs(request_id);
