-- Job runs — the durable half of the Activity screen.
--
-- Until now a job existed only in memory, mirrored to jobs.json for restart
-- survival. That file sits on the container's own disk, so every deploy or
-- restart erased it: /jobs answered "0 runs recorded" and /job?id=… answered
-- "job not found" for runs that had really happened, including ones that had
-- shipped a pull request. The generation-history tables next door survived,
-- because they are here — but they record what a generation PRODUCED, not what
-- the run DID, so they cannot rebuild a job page.
--
-- WHY THE WHOLE RECORD AS jsonb. The job object already serializes to JSON for
-- jobs.json, and the job page renders that exact shape — steps, event log,
-- costs, CRO scores before and after, per-step retry state. Mapping ~20 fields
-- into columns would mean a migration every time a step is added, and any
-- field the mapping forgot would silently vanish from old runs. Storing the
-- record whole means a job read back from here is byte-identical to the one
-- held in memory. The columns beside it are only the ones we filter, sort or
-- join on; they are copies, and `record` is the truth.
--
-- draft_id is the primary key, not a serial: it is the id the product-service
-- callback carries and the id every URL and log line already uses, and a run
-- writes many times as it progresses. An upsert on it makes those writes
-- idempotent, so the debounced save can fire as often as it likes.
--
-- client_id is nullable ON PURPOSE. A job that fails before its beta URL is
-- known has no client to attach to, and losing the record of that failure is
-- exactly the wrong trade — those are the runs someone needs to look at.
CREATE TABLE IF NOT EXISTS job_runs (
    draft_id     text PRIMARY KEY,
    client_id    integer REFERENCES clients(id) ON DELETE SET NULL,
    client_key   text        NOT NULL DEFAULT '',
    business_name text       NOT NULL DEFAULT '',
    type         text        NOT NULL DEFAULT '',
    status       text        NOT NULL DEFAULT '',
    current_step integer,
    pr_url       text        NOT NULL DEFAULT '',
    error        text        NOT NULL DEFAULT '',
    record       jsonb       NOT NULL,
    created_at   timestamptz,
    finished_at  timestamptz,
    updated_at   timestamptz NOT NULL DEFAULT now()
);

-- The Activity screen's only query: newest first. created_at can be null on a
-- malformed record, and those sort last rather than first.
CREATE INDEX IF NOT EXISTS idx_job_runs_created_at ON job_runs (created_at DESC NULLS LAST);

-- "Everything this client has ever run", for the client and history screens.
CREATE INDEX IF NOT EXISTS idx_job_runs_client_key ON job_runs (client_key);

-- The generation-history rows link to a job by draft_id; this is the lookup
-- behind offering that link at all.
CREATE INDEX IF NOT EXISTS idx_job_runs_status ON job_runs (status);
