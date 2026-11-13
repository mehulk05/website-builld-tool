-- Pending requests for the Run Automation page (/revision-tracker): beta-site changes
-- a requester handed to the team in a client's TED Chat, as a link to a TED task or
-- comment, kept until someone runs or dismisses them or the team answers them in the
-- chat (lib/ted/pending.js, lib/ted/pending-store.js, PLAN-pending-requests.md).
--
-- id is "<taskId>:<commentId>", or "<taskId>:task" when the request is the task's
-- description. status: pending | answered (the team said it is done, in the chat) |
-- started (a run was created for it) | dismissed | gone (the comment or message is
-- no longer in TED).
CREATE TABLE IF NOT EXISTS ted_requests (
  id               text        PRIMARY KEY,
  task_id          text        NOT NULL,
  comment_id       text,
  kind             text        NOT NULL,              -- comment | task
  parent_id        text,
  client_id        text,
  client_name      text,
  thread_title     text,
  author           text,                              -- who wrote the comment (or the task)
  body             text        NOT NULL DEFAULT '',
  images           int         NOT NULL DEFAULT 0,
  requested_at     timestamptz,
  first_seen       timestamptz NOT NULL DEFAULT now(),
  source           text,                              -- sweep | webhook | run
  status           text        NOT NULL DEFAULT 'pending',
  status_at        timestamptz,
  status_by        text,
  job_id           text,
  answered_by      jsonb,                             -- {id, author, at} of the team's chat message
  chat_message_ids jsonb       NOT NULL DEFAULT '[]', -- every chat message that linked it
  chat_author      text,
  chat_at          timestamptz,
  chat_text        text,
  resolved_from    text,                              -- comment | latest-comment | latest-person-comment | description
  template         text,                              -- the TED workflow template of the task or its parent
  flags            jsonb       NOT NULL DEFAULT '[]'  -- what a person should check before running it
);
CREATE INDEX IF NOT EXISTS ted_requests_status_idx ON ted_requests (status, chat_at DESC);
CREATE INDEX IF NOT EXISTS ted_requests_task_idx ON ted_requests (task_id);

