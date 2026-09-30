-- Move the five generations that were filed under the wrong client.
--
-- Run against the InfraTools / build-tool database (db `buildtool`), through the
-- bastion tunnel. Read the numbers it prints at each step before committing.
--
-- WHAT THIS IS NOT
--   The prodteam.gogroth.com bucket holds 30 generations. Twenty-five of them
--   belong there: those jobs really did build onto the shared prodteam site,
--   because a webhook with no betaSiteUrl used to inherit it as a default. The
--   history is a faithful record of where the work went, and moving it would
--   make the record lie. Only five rows are genuinely mis-filed — their job
--   carried the right client all along, and only the generation went astray.
--
-- WHY THE VERSION NUMBERS ARE LEFT ALONE
--   generations has UNIQUE (client_id, version), and the numbers do not collide:
--   contour holds v1 and receives v28-v30; elevate holds v1-v4 and receives
--   v23-v24. Renumbering would read more tidily and would break every
--   /preview/<client>/v<n>/ link already handed out, so the gaps stay.

BEGIN;

-- 1) Exactly the rows that will move. Expect 5: two to elevate, three to contour.
SELECT g.id, g.version, g.job_draft_id, j.client_key AS belongs_to, c.client_key AS filed_under
FROM generations g
JOIN clients   c ON c.id = g.client_id
JOIN job_runs  j ON j.draft_id = g.job_draft_id
WHERE c.client_key = 'prodteam.gogroth.com'
  AND j.client_key <> 'prodteam.gogroth.com';

-- 2) And that nothing already sitting on the target would collide.
--    Expect 0 rows.
SELECT t.client_key, g.version, count(*)
FROM generations g
JOIN clients   c ON c.id = g.client_id
JOIN job_runs  j ON j.draft_id = g.job_draft_id
JOIN clients   t ON t.client_key = j.client_key
WHERE c.client_key = 'prodteam.gogroth.com'
  AND j.client_key <> 'prodteam.gogroth.com'
  AND EXISTS (SELECT 1 FROM generations x WHERE x.client_id = t.id AND x.version = g.version)
GROUP BY t.client_key, g.version;

-- 3) The move. Guarded on the row still being filed under prodteam and its job
--    still naming a different client, so a row someone fixed in the meantime is
--    skipped rather than moved twice.
UPDATE generations g
SET client_id = t.id
FROM clients c, job_runs j, clients t
WHERE g.client_id = c.id
  AND j.draft_id  = g.job_draft_id
  AND t.client_key = j.client_key
  AND c.client_key = 'prodteam.gogroth.com'
  AND j.client_key <> 'prodteam.gogroth.com';
-- Expect: UPDATE 5

-- 4) Verify. prodteam should now hold 25, contour 4, elevate 6.
SELECT c.client_key, count(*) AS versions
FROM clients c JOIN generations g ON g.client_id = c.id
WHERE c.client_key IN ('prodteam.gogroth.com',
                       'contourmedicalaesthetics.gogroth.com',
                       'elevatefunctionalmedicine.gogroth.com')
GROUP BY c.client_key ORDER BY c.client_key;

-- 5) And that none are left mis-filed. Expect 0 rows.
SELECT g.id FROM generations g
JOIN clients c ON c.id = g.client_id
JOIN job_runs j ON j.draft_id = g.job_draft_id
WHERE c.client_key = 'prodteam.gogroth.com' AND j.client_key <> 'prodteam.gogroth.com';

COMMIT;   -- or ROLLBACK if any check above reads differently
