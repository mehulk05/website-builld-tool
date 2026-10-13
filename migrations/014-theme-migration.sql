-- Moving a whole site onto its new design, page by page (the "theme migration").
--
-- A Regenerate restyles and ships only the pages someone picked. Every other page stays in the old
-- design until someone asks to migrate them (TED's Regenerate step, or coverage here). A site can
-- have 100+ pages, so the work is a durable queue: one row per page, saved the moment Claude writes
-- it, so a Claude usage limit, a failed call or a server restart costs at most the batch in flight.

-- Which client_designs rows are a new design for the whole site. A request in words ("make the
-- About hero cream") also writes a brief, but it is not a new theme: pages are not "old" after it.
ALTER TABLE client_designs ADD COLUMN IF NOT EXISTS kind text;   -- theme | tweak; NULL (older rows) = theme

-- The design each beta page was last shipped in. Written when a ship of restyled or migrated pages
-- finishes, so a page counts as "new theme" only once it is on the beta site in that design.
CREATE TABLE IF NOT EXISTS page_designs (
  client_key     text        NOT NULL,
  slug           text        NOT NULL,
  design_job_id  text        NOT NULL,    -- client_designs.job_id
  source_job_id  text        NOT NULL,    -- the restyle or migration that shipped it
  shipped_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_key, slug)
);

CREATE TABLE IF NOT EXISTS theme_migrations (
  id             bigserial   PRIMARY KEY,
  client_key     text        NOT NULL,
  ted_client_id  bigint,
  design_job_id  text        NOT NULL,    -- the design the pages move to
  business_name  text,
  repo           text,
  beta_url       text,
  status         text        NOT NULL DEFAULT 'running',  -- running | paused | done | cancelled
  pause_reason   text,                    -- claude_limit | ship_failed | by_user
  pause_message  text,
  resume_at      timestamptz,             -- a Claude limit: when to try again
  backoff_min    int         NOT NULL DEFAULT 0,
  started_by     text,
  source         text,                    -- ted | build-tool
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz
);
-- One migration at a time per site: a second Migrate click shows the running one.
CREATE UNIQUE INDEX IF NOT EXISTS theme_migrations_active_uniq
  ON theme_migrations (client_key) WHERE status IN ('running', 'paused');
CREATE INDEX IF NOT EXISTS theme_migrations_ted_idx ON theme_migrations (ted_client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS theme_migration_pages (
  migration_id   bigint      NOT NULL REFERENCES theme_migrations(id) ON DELETE CASCADE,
  slug           text        NOT NULL,
  page_type      text        NOT NULL DEFAULT 'page',   -- services, memberships, locations…: the batch group
  position       int         NOT NULL DEFAULT 0,        -- order of work
  -- pending → running → checked → shipping → shipped
  --                   ↘ kept_old (text kept changing after a retry) / failed (Claude never wrote it)
  status         text        NOT NULL DEFAULT 'pending',
  reason         text,
  attempts       int         NOT NULL DEFAULT 0,        -- calls that did not produce a usable page
  feedback       text,                                  -- the word-check difference, for the retry
  source_hash    text,                                  -- sha1 of the page it was built from
  built_html_gz  bytea,                                 -- saved the moment it passes the check
  wave           int,
  ship_job_id    text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (migration_id, slug)
);
CREATE INDEX IF NOT EXISTS theme_migration_pages_status_idx ON theme_migration_pages (migration_id, status, position);

-- TED's view of a site's theme: every beta page, and whether it is in the current design.
CREATE OR REPLACE VIEW ted_theme_pages_v AS
WITH d AS (
  SELECT DISTINCT ON (client_key) client_key, job_id, created_at
    FROM client_designs WHERE COALESCE(kind, 'theme') = 'theme'
   ORDER BY client_key, created_at DESC
), p AS (
  SELECT DISTINCT c.client_key, c.ted_client_id, pg.slug
    FROM pages pg JOIN generations g ON g.id = pg.generation_id JOIN clients c ON c.id = g.client_id
   WHERE pg.slug <> 'brand-guide'
)
SELECT p.ted_client_id, p.client_key, p.slug, d.job_id AS design_job_id, d.created_at AS design_at,
       (pd.design_job_id IS NOT DISTINCT FROM d.job_id) AS in_theme, pd.shipped_at
  FROM p JOIN d ON d.client_key = p.client_key
  LEFT JOIN page_designs pd ON pd.client_key = p.client_key AND pd.slug = p.slug;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON ted_theme_pages_v, theme_migrations, theme_migration_pages TO ted_reader;
  END IF;
END $$;
