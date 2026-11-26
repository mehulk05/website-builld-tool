-- Site design v5 (SITE-DESIGN-CONTRACT.md): one template per kind of page for the new design, context for one
-- page, and a migration that can do one page first (pilot), says when it last moved (heartbeat) and how it
-- fills the template's sections the old page has no content for (content_mode).

-- Per kind of page, the page in the new design that the others of its kind copy (sections and order).
-- auto = set when the first page of that kind shipped in the new design; a person's choice replaces it.
CREATE TABLE IF NOT EXISTS design_templates (
  client_key     text        NOT NULL,
  design_job_id  text        NOT NULL,
  kind           text        NOT NULL,   -- home | service | service-hub | contact | about | location | blog | other
  ref_slug       text,                   -- a beta page (slug), or
  ref_url        text,                   -- any URL (mockup file, another site)
  note           text,
  auto           boolean     NOT NULL DEFAULT false,
  set_by         text,
  set_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_key, design_job_id, kind),
  CHECK (ref_slug IS NOT NULL OR ref_url IS NOT NULL)
);

-- Extra context the AI gets for one page whenever it is moved or rebuilt ("only for women 35+").
CREATE TABLE IF NOT EXISTS page_content_context (
  client_key  text        NOT NULL,
  slug        text        NOT NULL,
  context     text        NOT NULL,
  set_by      text,
  set_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_key, slug)
);

ALTER TABLE theme_migrations ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz;
ALTER TABLE theme_migrations ADD COLUMN IF NOT EXISTS content_mode text NOT NULL DEFAULT 'write';  -- write | skip | ask
ALTER TABLE theme_migrations ADD COLUMN IF NOT EXISTS pilot_slug   text;                            -- done first, then awaiting_ok
ALTER TABLE theme_migrations ADD COLUMN IF NOT EXISTS pilot_ok     boolean NOT NULL DEFAULT false;
-- Sections a page left empty for the content team (content_mode ask), by heading.
ALTER TABLE theme_migration_pages ADD COLUMN IF NOT EXISTS needs_copy jsonb;

-- awaiting_ok (the pilot page shipped, waiting for a person) is still the site's active migration.
DROP INDEX IF EXISTS theme_migrations_active_uniq;
CREATE UNIQUE INDEX IF NOT EXISTS theme_migrations_active_uniq
  ON theme_migrations (client_key) WHERE status IN ('running', 'paused', 'awaiting_ok');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON design_templates, page_content_context, theme_migrations, theme_migration_pages TO ted_reader;
  END IF;
END $$;
