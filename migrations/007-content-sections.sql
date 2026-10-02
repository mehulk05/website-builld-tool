-- Site copy per section per build, from our Writer model and from Claude.
--
-- One row per content-pack section (home_hero, about_page, service:botox, …) per
-- job. In shadow mode both versions are written and the build uses neither (the
-- agent writes its own copy, as before); in writer-first mode `used_source` says
-- whose copy was handed to the agent. The comparison page reads these rows.
--
-- `writer_gate` is the code check (made-up details, word limits, empty fields),
-- computed during the build. `scores` is the blind Claude/Gemini judging, filled
-- in later on demand because it costs two model calls per section.
CREATE TABLE IF NOT EXISTS content_sections (
  id              bigserial   PRIMARY KEY,
  job_draft_id    text        NOT NULL,
  client_key      text,
  section_id      text        NOT NULL,
  page            text,
  mode            text        NOT NULL,          -- shadow | writer-first
  used_source     text,                          -- writer | claude | null (shadow: neither)
  writer_content  jsonb,
  claude_content  jsonb,
  writer_gate     jsonb,
  claude_gate     jsonb,
  writer_error    text,
  claude_error    text,
  fallback_reason text,
  writer_ms       integer,
  claude_ms       integer,
  scores          jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  scored_at       timestamptz,
  UNIQUE (job_draft_id, section_id)
);

CREATE INDEX IF NOT EXISTS content_sections_client_idx ON content_sections (client_key, created_at DESC);
