-- Page content registry: every page a job writes, its content as sections per version, and the
-- review / approval state the content team sets from TED. The build tool is the store of record;
-- TED reads the two views at the bottom with a read-only role and writes approvals through the API.

-- TED's id for the client: the join key between the two apps. The beta URL is not — it changes
-- (1534's moved from nuvoaestheticsclinic to tedtest on 2026-10-02).
ALTER TABLE clients ADD COLUMN IF NOT EXISTS ted_client_id bigint;
CREATE INDEX IF NOT EXISTS clients_ted_client_idx ON clients (ted_client_id);

CREATE TABLE IF NOT EXISTS content_pages (
    id                        bigserial   PRIMARY KEY,
    client_id                 integer     NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    slug                      text        NOT NULL,
    title                     text        NOT NULL DEFAULT '',
    url                       text        NOT NULL DEFAULT '',
    group_key                 text        NOT NULL DEFAULT 'services',  -- core | services | blog | treatments | before_after | other
    status                    text        NOT NULL DEFAULT 'pending_review', -- pending_review | approved | outside_edit | removed
    current_version           integer     NOT NULL DEFAULT 0,
    created_by                text        NOT NULL DEFAULT '',          -- source:job, e.g. "build:ted1534-v2-…", "design_agent:#7"
    first_seen_at             timestamptz NOT NULL DEFAULT now(),
    updated_at                timestamptz NOT NULL DEFAULT now(),
    approved_by_email         text,
    approved_at               timestamptz,
    outside_edit_detected_at  timestamptz,
    removed_at                timestamptz,
    -- first time the beta site answered for this page; a page never seen there (a preview not
    -- shipped yet) is not "removed" when its URL 404s
    live_seen_at              timestamptz,
    UNIQUE (client_id, slug)
);

-- One row per section per page version. section_id is stable across versions (kind + position +
-- heading), so an unchanged section keeps its approval when the page gets a new version.
CREATE TABLE IF NOT EXISTS content_page_sections (
    id                 bigserial   PRIMARY KEY,
    page_id            bigint      NOT NULL REFERENCES content_pages(id) ON DELETE CASCADE,
    version            integer     NOT NULL,
    position           integer     NOT NULL,
    section_id         text        NOT NULL,
    kind               text        NOT NULL,                 -- TITLE | H1 | H2 | BODY
    text               text        NOT NULL,
    text_hash          text        NOT NULL,
    approved           boolean     NOT NULL DEFAULT false,
    approved_by_email  text,
    approved_at        timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (page_id, version, section_id)
);
CREATE INDEX IF NOT EXISTS content_page_sections_page_idx ON content_page_sections (page_id, version);

-- The contract TED reads. Change the tables freely; keep these columns.
CREATE OR REPLACE VIEW ted_content_pages_v AS
SELECT p.id AS page_id, c.ted_client_id, c.client_key, p.slug, p.title, p.url, p.group_key,
       p.current_version, p.status,
       (SELECT count(*) FROM content_page_sections s WHERE s.page_id = p.id AND s.version = p.current_version)::int AS sections_total,
       (SELECT count(*) FROM content_page_sections s WHERE s.page_id = p.id AND s.version = p.current_version AND s.approved)::int AS sections_approved,
       p.approved_by_email, p.approved_at, p.created_by, p.first_seen_at, p.updated_at, p.outside_edit_detected_at, p.removed_at,
       p.live_seen_at
  FROM content_pages p JOIN clients c ON c.id = p.client_id;

CREATE OR REPLACE VIEW ted_content_sections_v AS
SELECT s.page_id, s.version, s.position, s.section_id, s.kind, s.text, s.text_hash,
       s.approved, s.approved_by_email, s.approved_at
  FROM content_page_sections s;

-- TED's read-only role gets the views only. Created by infra (with a password from the secret
-- store), so grant only when it exists.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON ted_content_pages_v, ted_content_sections_v TO ted_reader;
  END IF;
END $$;
