-- Theme migration design references (lib/theme-migration/references.js): what the team gave when it started a
-- migration (URLs with an optional role, instructions, small files), and per page what was decided: its layout
-- source and its brand-only sources, so the UI can show "Layout: /botox/ · Brand: Home".
-- Note: reference.files carries the uploaded files as base64 (max 5 x 5 MB) in this row, not in S3.
ALTER TABLE theme_migrations ADD COLUMN IF NOT EXISTS reference jsonb;
ALTER TABLE theme_migration_pages ADD COLUMN IF NOT EXISTS plan jsonb;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON theme_migrations, theme_migration_pages TO ted_reader;
  END IF;
END $$;
