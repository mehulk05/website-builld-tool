-- Pages on the client's live site and whether the beta site has them, from the latest finished
-- coverage scan (site_scans, migration 005). TED reads this to show the content team the pages
-- still to build, inside the same groups as the built pages. One row per live URL the scan sorted:
--   status  missing     no beta page yet (what TED shows as "Yet to build")
--           built       a beta page carries it (beta_path)
--           partial     covered on another beta page (beta_path), e.g. Dysport on Botox and Dysport
--           not-needed  duplicate or test page; redirect or remove (note says which)
CREATE OR REPLACE VIEW ted_content_coverage_v AS
SELECT c.ted_client_id, s.client_key, s.id AS scan_id, s.finished_at AS scanned_at,
       s.result->>'liveOrigin' AS live_origin,
       r->>'path' AS path, r->>'title' AS title, r->>'category' AS category, NULLIF(r->>'group', '') AS sub_group,
       r->>'status' AS status, r->>'kind' AS kind, NULLIF(r->>'betaPath', '') AS beta_path, NULLIF(r->>'note', '') AS note
  FROM (SELECT DISTINCT ON (client_key) id, client_key, finished_at, result
          FROM site_scans WHERE status = 'done'
         ORDER BY client_key, finished_at DESC NULLS LAST, id DESC) s
  JOIN clients c ON c.client_key = s.client_key
 CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.result->'rows', '[]'::jsonb)) r;

-- Same read-only role as the page registry views (009).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON ted_content_coverage_v TO ted_reader;
  END IF;
END $$;
