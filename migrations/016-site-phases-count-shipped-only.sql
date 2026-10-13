-- ted_site_phases_v (015) counted a page as built as soon as it was stored. A page phase stores its wave as
-- a new version before the wave ships, so "left to build" dropped while nothing was on the beta site yet
-- (infratest, 2026-10-13: 18 → 16 with the ship still running). A stored page that a running migration is
-- still building or shipping is not built yet; it counts once its wave has shipped.
CREATE OR REPLACE VIEW ted_site_phases_v AS
SELECT i.ted_client_id, i.client_key, i.phase, count(*)::int AS remaining, max(i.scanned_at) AS scanned_at
  FROM site_scan_items_v i
 WHERE i.phase IS NOT NULL
   AND NOT (i.phase IN ('pages-core', 'pages-other')
        AND EXISTS (
         SELECT 1 FROM pages p JOIN generations g ON g.id = p.generation_id JOIN clients c ON c.id = g.client_id
          WHERE c.client_key = i.client_key AND p.slug = i.slug)
        AND NOT EXISTS (
         SELECT 1 FROM theme_migration_pages mp JOIN theme_migrations m ON m.id = mp.migration_id
          WHERE m.client_key = i.client_key AND m.phase = i.phase AND mp.slug = i.slug
            AND m.status IN ('running', 'paused') AND mp.status IN ('pending', 'running', 'checked', 'shipping')))
   AND NOT EXISTS (
         SELECT 1 FROM theme_migration_pages mp JOIN theme_migrations m ON m.id = mp.migration_id
          WHERE m.client_key = i.client_key AND m.phase = i.phase AND mp.slug = i.slug AND mp.status = 'shipped')
 GROUP BY i.ted_client_id, i.client_key, i.phase;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON ted_site_phases_v TO ted_reader;
  END IF;
END $$;
