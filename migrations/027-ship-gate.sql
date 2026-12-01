-- Ship gate (lib/qa/ship-gate.js): one row per check per gate run, for the dashboard of which site failed
-- which check, how often repairs fixed it, and how often a person called it a false alarm.
CREATE TABLE IF NOT EXISTS ship_gate_results (
  id           bigserial   PRIMARY KEY,
  job_id       text        NOT NULL,          -- the ship job (draftId)
  job_type     text,                          -- restyle-ship | build | services | header-repair
  repo         text,
  site_url     text,
  round        integer     NOT NULL DEFAULT 0, -- 0 = first gate run, 1..3 = after repair round n
  verdict      text        NOT NULL,          -- pass | blocked | unverified
  check_id     text        NOT NULL,          -- deploy | header | menu | fits | design | basics
  result       text        NOT NULL,          -- pass | fail | skip
  mode         text        NOT NULL,          -- warn | block
  detail       text,
  evidence     jsonb,
  feedback     text,                          -- real | false_alarm (set by a person later)
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ship_gate_results_job ON ship_gate_results (job_id);
CREATE INDEX IF NOT EXISTS ship_gate_results_site ON ship_gate_results (site_url, created_at DESC);
CREATE INDEX IF NOT EXISTS ship_gate_results_check ON ship_gate_results (check_id, result, created_at DESC);
