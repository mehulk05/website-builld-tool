-- How long each page took to build, and when. TED's Website tab shows it per page and as a site total.
--
-- page_designs keeps one row per page (the design it is in now). page_builds keeps every ship of a page, so a page
-- rebuilt three times shows its latest build and its history. A batch ships many pages from one run: each page gets
-- a row with the run's start and end, and the site total counts a run (source_job_id) once.
CREATE TABLE IF NOT EXISTS page_builds (
  id             bigserial   PRIMARY KEY,
  client_key     text        NOT NULL,
  slug           text        NOT NULL,
  source_job_id  text        NOT NULL,             -- the run that shipped it (job_runs.draft_id / theme-migration-N)
  kind           text        NOT NULL DEFAULT '',  -- batch-pages | theme-migration | restyle | design-agent | ...
  started_at     timestamptz,                      -- the run's start; null when not known
  finished_at    timestamptz NOT NULL DEFAULT now(),
  pr_url         text        NOT NULL DEFAULT '',
  started_by     text        NOT NULL DEFAULT '',
  run_pages      int         NOT NULL DEFAULT 1    -- how many pages that run shipped together
);
CREATE INDEX IF NOT EXISTS page_builds_client_idx ON page_builds (client_key, slug, finished_at DESC);

-- A page found in the new design though no TED run shipped it ("edited outside TED"): shipped_at is when TED's sync
-- first saw it; outside_built_at is when it was really changed (the WordPress post's last modified time).
ALTER TABLE page_designs ADD COLUMN IF NOT EXISTS outside_built_at timestamptz;
