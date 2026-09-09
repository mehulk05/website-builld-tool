-- Designer artifacts — the zip a designer hands back.
--
-- The loop this table records: the build tool generates a site and offers it as
-- a zip, a designer edits it offline, uploads the changed zip here, previews
-- exactly what will ship, and approves. Before this the hand-back happened by
-- email and someone pushed to a repo by hand, so nothing recorded which zip
-- became which client's site.
--
-- One row per UPLOAD, not per job. A designer whose first zip fails validation
-- uploads again, and both attempts stay: "what did they get wrong and how many
-- goes did it take" is a question worth being able to answer, and a rejected
-- artifact is the evidence behind a rejection.
--
-- The unpacked files live on disk under GEN/artifacts/<id>/, not in here. A zip
-- of four pages plus images is megabytes of binary that Postgres would carry
-- for no gain — the pages that matter are copied into `pages` (as a new
-- version) at approval time, which is where the previewer already reads from.
CREATE TABLE IF NOT EXISTS designer_artifacts (
    id            bigserial   PRIMARY KEY,
    draft_id      text        NOT NULL,
    client_key    text        NOT NULL DEFAULT '',
    -- Set at approval, when the artifact becomes a generation. Null while it is
    -- still just an upload.
    version       integer,
    uploaded_by   text        NOT NULL DEFAULT '',
    file_name     text        NOT NULL DEFAULT '',
    size_bytes    bigint      NOT NULL DEFAULT 0,
    -- uploaded -> validated | rejected -> shipped
    --
    -- `rejected` is not the end of anything: the designer fixes the zip and
    -- uploads a new row. It records why this attempt could not be used.
    status        text        NOT NULL DEFAULT 'uploaded',
    -- What the validator said, in full: { errors: [], warnings: [], pages: [] }.
    -- jsonb because the shape of a validation report will grow, and because the
    -- screen renders it verbatim.
    report        jsonb       NOT NULL DEFAULT '{}'::jsonb,
    unpack_dir    text        NOT NULL DEFAULT '',
    created_at    timestamptz NOT NULL DEFAULT now(),
    shipped_at    timestamptz
);

-- "What is the latest artifact for this run", the query behind every screen.
CREATE INDEX IF NOT EXISTS idx_designer_artifacts_draft ON designer_artifacts (draft_id, created_at DESC);
-- "Which clients are waiting on a designer", for the clients list badge.
CREATE INDEX IF NOT EXISTS idx_designer_artifacts_client ON designer_artifacts (client_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_designer_artifacts_status ON designer_artifacts (status);
