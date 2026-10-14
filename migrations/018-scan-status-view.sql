-- Each TED client's latest page-scan attempt, whatever it ended as: TED shows a failed or not-started
-- scan (with its reason) at the top of the client's Website pages, instead of only "Scan in build tool".
-- ted_content_coverage_v (010) keeps reading only finished scans; this is the attempt beside it.
--   status  running | done | error   (error includes "Not started: <why>" rows, server.js recordScanNotStarted)
CREATE OR REPLACE VIEW ted_scan_status_v AS
SELECT c.ted_client_id, s.client_key, s.id AS scan_id, s.status, s.error, s.live_url, s.beta_url,
       s.created_at AS started_at, s.finished_at
  FROM (SELECT DISTINCT ON (client_key) id, client_key, status, error, live_url, beta_url, created_at, finished_at
          FROM site_scans ORDER BY client_key, created_at DESC, id DESC) s
  JOIN clients c ON c.client_key = s.client_key;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON ted_scan_status_v TO ted_reader;
  END IF;
END $$;
