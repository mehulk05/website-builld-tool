-- The Claude subscription's usage, as Anthropic reports it on every reply (lib/llm/claude-usage.js):
-- one row per check, every 10 minutes. TED reads the newest to warn before a Regenerate, a theme
-- migration or a phase starts a job that would run into the limit.
CREATE TABLE IF NOT EXISTS claude_usage (
  id                   bigserial   PRIMARY KEY,
  checked_at           timestamptz NOT NULL DEFAULT now(),
  known                boolean     NOT NULL DEFAULT false,
  level                text        NOT NULL,              -- ok | warn | limit | unknown
  status               text,                              -- the deciding window: allowed | allowed_warning | rejected
  representative       text,                              -- five_hour | seven_day
  reset_at             timestamptz,
  five_hour_util       numeric,                           -- 0..1, above 1 when over
  five_hour_status     text,
  five_hour_reset_at   timestamptz,
  seven_day_util       numeric,
  seven_day_status     text,
  seven_day_reset_at   timestamptz,
  overage_status       text,
  overage_reason       text,                              -- e.g. org_spend_cap_reached
  overage_reset_at     timestamptz,
  http_status          int,
  error                text
);
CREATE INDEX IF NOT EXISTS claude_usage_checked_idx ON claude_usage (checked_at DESC);

CREATE OR REPLACE VIEW ted_claude_usage_v AS
SELECT * FROM claude_usage ORDER BY checked_at DESC LIMIT 1;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON ted_claude_usage_v TO ted_reader;
  END IF;
END $$;
