-- A stored placeholder page (the "We're preparing this page" stub siteStandard makes for a menu link) is not a
-- built page. Magnolia Family Medicine, 12 Nov 2026: the theme migration stored 8 stubs, and from then on these
-- views called the pages built, so TED showed nothing left to build while the beta pages were empty.
-- pages.placeholder is set by savePage() from the HTML (lib/placeholder.js); rows stored before this migration
-- are filled by the boot backfill in lib/history/db.js (backfillPlaceholders), NULL until then = not a stub.
ALTER TABLE pages ADD COLUMN IF NOT EXISTS placeholder boolean;
CREATE INDEX IF NOT EXISTS pages_placeholder_unset_idx ON pages (id) WHERE placeholder IS NULL;

CREATE OR REPLACE VIEW ted_site_phases_v AS
SELECT i.ted_client_id, i.client_key, i.phase, count(*)::int AS remaining, max(i.scanned_at) AS scanned_at
  FROM site_scan_items_v i
 WHERE i.phase IS NOT NULL
   AND NOT (i.phase IN ('pages-core', 'pages-other')
        AND EXISTS (
         SELECT 1 FROM pages p JOIN generations g ON g.id = p.generation_id JOIN clients c ON c.id = g.client_id
          WHERE c.client_key = i.client_key AND p.slug = i.slug AND p.placeholder IS NOT TRUE)
        AND NOT EXISTS (
         SELECT 1 FROM theme_migration_pages mp JOIN theme_migrations m ON m.id = mp.migration_id
          WHERE m.client_key = i.client_key AND m.phase = i.phase AND mp.slug = i.slug
            AND m.status IN ('running', 'paused') AND mp.status IN ('pending', 'running', 'checked', 'shipping')))
   AND NOT EXISTS (
         SELECT 1 FROM theme_migration_pages mp JOIN theme_migrations m ON m.id = mp.migration_id
          WHERE m.client_key = i.client_key AND m.phase = i.phase AND mp.slug = i.slug AND mp.status = 'shipped')
 GROUP BY i.ted_client_id, i.client_key, i.phase;


CREATE OR REPLACE VIEW ted_site_phase_items_v AS
SELECT i.ted_client_id, i.client_key, i.phase, i.slug, i.title, i.path, i.category, i.live_origin, i.scanned_at
  FROM site_scan_items_v i
 WHERE i.phase IS NOT NULL
   AND NOT (i.phase = ANY (ARRAY['pages-core', 'pages-other']) AND EXISTS (
         SELECT 1 FROM pages p JOIN generations g ON g.id = p.generation_id JOIN clients c ON c.id = g.client_id
          WHERE c.client_key = i.client_key AND p.slug = i.slug AND p.placeholder IS NOT TRUE))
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
    GRANT SELECT ON ted_site_phases_v, ted_site_phase_items_v TO ted_reader;
  END IF;
END $$;
