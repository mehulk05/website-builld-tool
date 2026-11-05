-- The pages behind each phase's "N to build" (ted_site_phases_v counts them): one row per page, with the
-- same rules, so TED can let a person pick which of them to build instead of building all of them
-- (Mehul, 2026-11-05: a page the client may not want is never built by default).
CREATE OR REPLACE VIEW ted_site_phase_items_v AS
SELECT i.ted_client_id, i.client_key, i.phase, i.slug, i.title, i.path, i.category, i.live_origin, i.scanned_at
  FROM site_scan_items_v i
 WHERE i.phase IS NOT NULL
   AND NOT (i.phase = ANY (ARRAY['pages-core', 'pages-other']) AND EXISTS (
         SELECT 1 FROM pages p JOIN generations g ON g.id = p.generation_id JOIN clients c ON c.id = g.client_id
          WHERE c.client_key = i.client_key AND p.slug = i.slug))
   AND NOT EXISTS (
         SELECT 1 FROM theme_migration_pages mp JOIN theme_migrations m ON m.id = mp.migration_id
          WHERE m.client_key = i.client_key AND m.phase = i.phase AND mp.slug = i.slug
            AND m.status = ANY (ARRAY['running', 'paused'])
            AND mp.status = ANY (ARRAY['pending', 'running', 'checked', 'shipping']))
   AND NOT EXISTS (
         SELECT 1 FROM theme_migration_pages mp JOIN theme_migrations m ON m.id = mp.migration_id
          WHERE m.client_key = i.client_key AND m.phase = i.phase AND mp.slug = i.slug AND mp.status = 'shipped');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON ted_site_phase_items_v TO ted_reader;
  END IF;
END $$;
