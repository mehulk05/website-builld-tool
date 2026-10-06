-- The TED client a job run belongs to (lib/ted-client-id.js).
--
-- The Clients screen grouped runs by the repository they ran in: one shared repository
-- (G99agency/prodteam.gogroth.com held 77 runs of 20 businesses on 2026-10-05) read as one client,
-- and a client whose repository changed read as two. A TED client is the identity, so it gets a
-- column of its own. Nullable: manual and test runs belong to no TED client and keep their
-- repository key. Filled on every save, and once at boot for older runs (backfillTedClientIds).
ALTER TABLE job_runs ADD COLUMN IF NOT EXISTS ted_client_id bigint;
CREATE INDEX IF NOT EXISTS job_runs_ted_client_idx ON job_runs (ted_client_id, created_at DESC);
