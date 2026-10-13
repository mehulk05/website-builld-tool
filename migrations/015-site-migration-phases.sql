-- Building what the beta site is still missing, in phases a person starts one at a time:
--   pages-core   core and service pages (Core, Service hubs, Treatments, Forms & booking, Pre / post care)
--   pages-other  every other page (memberships, offers, locations, proof, legal, other)
--   blog         blog posts (Migrate blog, in chunks)
--   products     products (Migrate products: dry run, then push)
-- They run on the same durable queue as the theme migration (014): one row per item, the same
-- pause on a Claude limit, retries, restart handling and waves. One migration per site at a time.

ALTER TABLE theme_migrations ADD COLUMN IF NOT EXISTS phase text NOT NULL DEFAULT 'theme';
ALTER TABLE theme_migration_pages ADD COLUMN IF NOT EXISTS live_url text;
ALTER TABLE theme_migration_pages ADD COLUMN IF NOT EXISTS title text;
ALTER TABLE theme_migration_pages ADD COLUMN IF NOT EXISTS job_id text;   -- blog / products: the job doing it

-- Every row of each client's latest finished scan, with the phase it belongs to (NULL = nothing to build:
-- built already, the front page, an archive or utility URL, a duplicate). The one place the phase rule
-- lives: the build tool plans from it, TED counts from it. `slug` is the build tool's slugOf(path).
CREATE OR REPLACE VIEW site_scan_items_v AS
SELECT c.ted_client_id, s.client_key, s.id AS scan_id, s.finished_at AS scanned_at,
       s.result->>'liveOrigin' AS live_origin,
       r->>'path' AS path, r->>'title' AS title, r->>'kind' AS kind, r->>'category' AS category,
       r->>'status' AS status, r->>'source' AS source,
       COALESCE(NULLIF(regexp_replace(regexp_replace(lower(regexp_replace(rtrim(r->>'path', '/'), '^.*/', '')),
         '[^a-z0-9-]+', '-', 'g'), '^-+|-+$', '', 'g'), ''), 'page') AS slug,
       CASE
         WHEN r->>'kind' = 'page' AND r->>'status' = 'missing' AND r->>'path' <> '/'
          AND r->>'category' IN ('Core', 'Service hubs', 'Treatments', 'Forms & booking', 'Pre / post care') THEN 'pages-core'
         WHEN r->>'kind' = 'page' AND r->>'status' = 'missing' AND r->>'path' <> '/' THEN 'pages-other'
         WHEN r->>'kind' = 'blog' AND r->>'source' = 'post' AND r->>'status' IS DISTINCT FROM 'built' THEN 'blog'
         WHEN r->>'kind' = 'product' AND r->>'status' IS DISTINCT FROM 'built' THEN 'products'
       END AS phase
  FROM (SELECT DISTINCT ON (client_key) id, client_key, finished_at, result
          FROM site_scans WHERE status = 'done'
         ORDER BY client_key, finished_at DESC NULLS LAST, id DESC) s
  JOIN clients c ON c.client_key = s.client_key
 CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.result->'rows', '[]'::jsonb)) r;

-- What is still to do per phase. The scan is a snapshot: an item counts as done once it is on the beta
-- since (a page stored under its slug, or an item a migration shipped), without waiting for a rescan.
CREATE OR REPLACE VIEW ted_site_phases_v AS
SELECT i.ted_client_id, i.client_key, i.phase, count(*)::int AS remaining, max(i.scanned_at) AS scanned_at
  FROM site_scan_items_v i
 WHERE i.phase IS NOT NULL
   AND NOT (i.phase IN ('pages-core', 'pages-other') AND EXISTS (
         SELECT 1 FROM pages p JOIN generations g ON g.id = p.generation_id JOIN clients c ON c.id = g.client_id
          WHERE c.client_key = i.client_key AND p.slug = i.slug))
   AND NOT EXISTS (
         SELECT 1 FROM theme_migration_pages mp JOIN theme_migrations m ON m.id = mp.migration_id
          WHERE m.client_key = i.client_key AND m.phase = i.phase AND mp.slug = i.slug AND mp.status = 'shipped')
 GROUP BY i.ted_client_id, i.client_key, i.phase;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON site_scan_items_v, ted_site_phases_v TO ted_reader;
  END IF;
END $$;
