-- Every flat field of a job run, promoted to a column.
--
-- job_runs already held the whole record as jsonb, which is what the job page
-- reads back. That stays: `record` is still the source of truth, and nothing in
-- the read path changes. These columns exist for the questions SQL should be
-- able to answer without teaching the caller a jsonb path — "how many designgen
-- builds", "how many pre-release runs", "which client failed most" — and for a
-- BI tool that will not learn one.
--
-- WHY NOT FULLY NORMALISED. The nested fields stay in `record`. Exploding them
-- would mean the read path has to reassemble the exact object public/job.js
-- expects — 1122 lines reading seven nested fields — and any field the mapping
-- forgot would silently vanish from old runs. Measured against the 60 stored
-- records: 17 of the 54 top-level keys are arrays or objects, one `mockups`
-- value is 317kB, and six fields appear in one or two records out of sixty.
-- That shape is still moving; a column per field would mean a migration per
-- feature. steps[] is the exception below, because it is the one nested field
-- worth joining on.
--
-- `engine` is promoted from payload.engine, not from the top level — it is not
-- a top-level field at all, which is why "count the designgen jobs" could not
-- be written as a plain WHERE before this.
--
-- Deliberately NOT promoted: _lastReportedSig. It is a 172-character dedupe
-- hash the status reporter compares against itself. Nobody will ever filter on
-- it, and it stays available in `record` for debugging.

ALTER TABLE job_runs
  ADD COLUMN IF NOT EXISTS engine                   text,
  ADD COLUMN IF NOT EXISTS business_id              bigint,
  ADD COLUMN IF NOT EXISTS branch                   text,
  ADD COLUMN IF NOT EXISTS site_url                 text,
  ADD COLUMN IF NOT EXISTS report_url               text,
  ADD COLUMN IF NOT EXISTS zip_url                  text,
  ADD COLUMN IF NOT EXISTS repo                     text,
  ADD COLUMN IF NOT EXISTS live_url                 text,
  ADD COLUMN IF NOT EXISTS source                   text,
  ADD COLUMN IF NOT EXISTS theme_slug               text,
  ADD COLUMN IF NOT EXISTS batch_id                 text,
  ADD COLUMN IF NOT EXISTS reference_website        text,
  ADD COLUMN IF NOT EXISTS existing_website         text,
  ADD COLUMN IF NOT EXISTS home_content             text,
  ADD COLUMN IF NOT EXISTS local_rehearsal          text,
  ADD COLUMN IF NOT EXISTS edit_summary             text,
  ADD COLUMN IF NOT EXISTS edit_summary_email       text,
  ADD COLUMN IF NOT EXISTS ai_model                 text,
  ADD COLUMN IF NOT EXISTS verification             text,
  ADD COLUMN IF NOT EXISTS awaiting_approval        boolean,
  ADD COLUMN IF NOT EXISTS cancel_requested         boolean,
  ADD COLUMN IF NOT EXISTS retried                  boolean,
  -- The CRO score change a run produced. numeric, not integer: it is a
  -- difference of two scores and has been fractional.
  ADD COLUMN IF NOT EXISTS delta                    numeric,
  ADD COLUMN IF NOT EXISTS started_at               timestamptz,
  ADD COLUMN IF NOT EXISTS received_at              timestamptz,
  ADD COLUMN IF NOT EXISTS service_pages_created_at timestamptz,
  -- Which generation this run produced, so a job can be joined to its stored
  -- pages. generations.job_draft_id already points the other way; this closes
  -- the loop without a subquery.
  ADD COLUMN IF NOT EXISTS hist_gen_id              integer,
  ADD COLUMN IF NOT EXISTS hist_version             integer;

-- The filters this migration exists for.
CREATE INDEX IF NOT EXISTS idx_job_runs_engine ON job_runs (engine);
CREATE INDEX IF NOT EXISTS idx_job_runs_type   ON job_runs (type);
-- "designgen builds that failed" is one index scan, not three.
CREATE INDEX IF NOT EXISTS idx_job_runs_engine_type_status ON job_runs (engine, type, status);

-- steps[] as rows.
--
-- The one nested field worth its own table: every run has up to nine, they are
-- a fixed four keys, and the questions people ask about them are aggregate
-- ones — which step fails most often, how far a failed run got. Answering that
-- from jsonb means unnesting on every query.
--
-- Replaced wholesale on each save rather than diffed: a run has nine steps, and
-- delete-then-insert inside one statement pair is simpler to reason about than
-- an upsert keyed on (draft_id, key) that has to notice removals too.
CREATE TABLE IF NOT EXISTS job_steps (
    draft_id  text    NOT NULL REFERENCES job_runs(draft_id) ON DELETE CASCADE,
    position  integer NOT NULL,
    key       text    NOT NULL,
    label     text    NOT NULL DEFAULT '',
    status    text    NOT NULL DEFAULT '',
    detail    text    NOT NULL DEFAULT '',
    PRIMARY KEY (draft_id, position)
);

CREATE INDEX IF NOT EXISTS idx_job_steps_key_status ON job_steps (key, status);

-- The counts, ready to select from.
--
-- A view rather than a table: it cannot drift from job_runs, and "how many
-- designgen builds succeeded" should not require remembering to refresh
-- anything. COALESCE on engine so runs that predate an engine (feedback and
-- edit jobs have none) group under a readable label instead of vanishing from
-- a GROUP BY on NULL.
CREATE OR REPLACE VIEW job_stats AS
SELECT
    COALESCE(NULLIF(engine, ''), '(none)') AS engine,
    COALESCE(NULLIF(type, ''), '(none)')   AS type,
    COALESCE(NULLIF(status, ''), '(none)') AS status,
    count(*)                                AS runs,
    count(pr_url) FILTER (WHERE pr_url <> '') AS with_pr,
    min(created_at)                         AS first_run,
    max(created_at)                         AS last_run
FROM job_runs
GROUP BY 1, 2, 3;
