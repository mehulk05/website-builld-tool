-- A client's design, as Claude described it from a designer's mockup, and the
-- reminders the tool raises for a site.
--
-- client_designs: every mockup that was turned into a design brief. The newest
-- row is the client's current design, so pages built later (the "build missing
-- pages" button) are made in it too, not in the look the beta started with.
CREATE TABLE IF NOT EXISTS client_designs (
  id              bigserial   PRIMARY KEY,
  client_key      text        NOT NULL,
  source          text        NOT NULL,        -- artifact | ted
  artifact_id     bigint,                      -- designer_artifacts.id, when uploaded here
  ted_request_id  bigint,                      -- TED design-agent request, when tagged there
  job_id          text        NOT NULL,        -- the restyle job that wrote it
  brief           text        NOT NULL,        -- DESIGN.md, as Claude wrote it
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_designs_client_idx ON client_designs (client_key, created_at DESC);

-- client_reminders: something about one site that a person should act on. At
-- most one OPEN reminder per (client, kind, ref): raising it again refreshes the
-- message instead of stacking duplicates.
CREATE TABLE IF NOT EXISTS client_reminders (
  id          bigserial   PRIMARY KEY,
  client_key  text        NOT NULL,
  kind        text        NOT NULL,            -- pages_pending | restyle_ready | upload_to_approve | job_failed
  ref         text        NOT NULL DEFAULT '', -- what it is about: a job id, an artifact id; '' for one-per-site kinds
  title       text        NOT NULL,
  message     text        NOT NULL DEFAULT '',
  link        text        NOT NULL DEFAULT '', -- where acting on it happens
  status      text        NOT NULL DEFAULT 'open',   -- open | done | dismissed
  meta        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  read_at     timestamptz,                   -- when someone opened it or marked all read; NULL = unread
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  closed_at   timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS client_reminders_open_uniq
  ON client_reminders (client_key, kind, ref) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS client_reminders_client_idx ON client_reminders (client_key, status, updated_at DESC);

-- For a database that ran this file before read_at was added.
ALTER TABLE client_reminders ADD COLUMN IF NOT EXISTS read_at timestamptz;
