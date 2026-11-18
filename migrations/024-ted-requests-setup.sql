-- A request for a client the tool has no beta site for is listed, not dropped:
-- `setup` says what to add to the client in TED before it can run
-- (lib/ted/pending.js siteSetupNeeded). NULL: nothing missing. Refreshed by
-- every sweep, so it clears once TED has what was missing.
ALTER TABLE ted_requests ADD COLUMN IF NOT EXISTS setup text;
