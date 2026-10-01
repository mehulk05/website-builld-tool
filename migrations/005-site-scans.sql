-- Page coverage scans: what a client's live site has, and which of those pages
-- the beta site already carries. One row per scan, newest wins.
--
-- `result` holds the whole table Claude produced (every real page, its category,
-- the beta page that covers it). It is JSONB, not a page table, because a scan is
-- always read whole and a site has tens to a few hundred real pages.
-- `totals` is computed by the tool from `result`, never taken from the model, so
-- the numbers on the clients list add up.
CREATE TABLE IF NOT EXISTS site_scans (
  id          bigserial   PRIMARY KEY,
  client_key  text        NOT NULL,          -- beta site host, the key everything else uses
  repo        text,
  live_url    text        NOT NULL,
  beta_url    text,
  status      text        NOT NULL,          -- running | done | error
  totals      jsonb,
  result      jsonb,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS site_scans_client_idx ON site_scans (client_key, created_at DESC);
