-- Easy / Medium / Hard and the open questions for each request on the Run
-- Automation page, decided when the request is listed (lib/ted/grade.js), and
-- the team's answers to those questions, saved ahead of the run.
--
-- grade_hash: lib/ted/grade.js requestHash of the body, picture count and
-- answers the grade was made from - a request whose hash no longer matches is
-- graded again. answers_stale: the request's words changed in TED after
-- answers were saved.
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS grade text;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS grade_counts jsonb;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS grade_items jsonb;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS grade_why text;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS questions jsonb;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS answers jsonb;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS answer_round int NOT NULL DEFAULT 0;
-- Who saved answers (answered_by is taken: the team's "done" message in the chat).
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS answers_by jsonb;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS answers_stale boolean NOT NULL DEFAULT false;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS grade_hash text;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS graded_at timestamptz;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS grade_error text;
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS grade_error_at timestamptz;
