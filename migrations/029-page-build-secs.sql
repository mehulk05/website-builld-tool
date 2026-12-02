-- A batch writes its pages in parallel: page_builds.page_secs is one page's own writing time, next to the run's
-- total (finished_at - started_at). Null for builds recorded before this column.
ALTER TABLE page_builds ADD COLUMN IF NOT EXISTS page_secs integer;
