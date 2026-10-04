-- Why each page version exists, so a reviewer sees "v2 → v3 · TED Content Agent request #5"
-- instead of only that the words changed. Written by the registry whenever it makes a version
-- (lib/content/registry.js: recordPage, applyChanges). source is the same string the page events
-- carry: "<engine>:<job id>" for builds, restyles and page builds, "content_agent:#<request>" for
-- the Content Agent.
CREATE TABLE IF NOT EXISTS content_page_versions (
    page_id    bigint      NOT NULL REFERENCES content_pages(id) ON DELETE CASCADE,
    version    integer     NOT NULL,
    source     text,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (page_id, version)
);

CREATE OR REPLACE VIEW ted_content_versions_v AS
SELECT page_id, version, source, created_at FROM content_page_versions;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON ted_content_versions_v TO ted_reader;
  END IF;
END $$;
