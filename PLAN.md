# Build Tool revamp — plan and state

Branch `feat/history-client-key` · worktree `E:\work\g99 other projects\bt-history-key`
Audit that started this: https://claude.ai/artifact/APJs2CHLbJwARJY35mAeCc

The tool's job in one sentence: a client onboards, runs happen for them, someone needs to see
where those runs got to. Everything below moves the UI toward that sentence.

## Done (on this branch, not yet committed)

| # | Change | Files | Evidence |
|---|---|---|---|
| 1 | History is keyed on the resolved beta site, not a shared default | `server.js`, `lib/history/record.js`, `lib/history/db.js` | Contour keyed `contourmedicalaesthetics.gogroth.com` instead of `prodteam.gogroth.com`; 6 regression tests |
| 2 | `HISTORY.onJobStart` moved after `resolveBuildTarget` | `server.js` | Test pins the ordering |
| 3 | Activity filters are the four real categories | `public/jobs.html`, `public/jobs.js` | 220/220 runs reachable, 0 dead chips (was 149/220, 2 dead) |
| 4 | Overview drops the tile that can never fill | `public/overview.js` | `/api/site-audits` returns `{}`; slot now shows runs + failures |
| 5 | Services runs carry their client's repo/URL, and the pool accepts them | `server.js` | `POOL_TYPES` had `"pages"`, a type no job is created with; 6 tests in `test-client-pool.js` |
| 6 | Client page: one client, every run, grouped by category | `public/client.html`, `public/client.js`, `server.js`, `public/clients.js` | Verified against Contour (6 runs) and NUVO (125 runs) |
| 7 | Clients is the landing screen | `server.js` | `/` serves clients.html; Overview stays at `/overview` |
| 8 | Sites off the rail | `public/nav.js` | It listed 3 of 44 clients; page and API untouched |
| 9 | Activity's filter row scrolls instead of widening the page | `public/jobs.html` | At 375px: row scrolls (510 > 307), page no longer scrolls sideways |
| 10 | A run's category is decided once, on the server | `lib/history/record.js`, `public/jobs.js`, `public/client.js` | All 220 runs categorised, 0 uncategorised; 4 tests, one of which caught a real gap |
| 11 | Generation history and Page coverage off the rail | `public/nav.js`, `public/client.js` | Both reached from the client page; coverage link was passing `?site=` and silently falling into demo mode — now `?url=` |

| 12 | Content review / feedback removed entirely | 24 files deleted, `server.js`, `lib/gitops/compile.js`, `public/nav.js` | Unused since 2 Sept; ~1,400 lines out of server.js; boot test clean |

The rail is down from 10 items to 5. Tests: 33 of 35 suites pass. The two failures (`test-designgen-resilience`, `test-ted-push-comment`)
also fail on a clean `main` and are not caused by this work.

## Next

| # | Change | Why | Risk |
|---|---|---|---|
| 12 | Merge Revisions into Activity | It is the same runs as Activity, filtered by source — a saved view, not a section | Low |
| 13 | Embed history / coverage as real tabs on the client page | They are linked from the client now; embedding removes the page jump | Medium |
| 14 | Collapse the four client identities onto one key | NocoDB websites (3) vs pool (44) vs history (10) vs TED (860) | High — needs a backfill |

## Known, not fixed here

- **City extraction.** A client whose `location` answer is a full street address gets it as the
  page keyword: Contour's H1 reads "Med spa and wellness in 523 Hilltop Plaza, Suite 4, Virginia
  Beach". Affects every such client, and it is the thing a client sees first.
- **Service pages capped at 6.** Contour has 17 services; 11 get no page.
- **30 mis-filed history versions.** `prodteam.gogroth.com` holds versions belonging to five
  different clients. Needs a guarded re-key SQL, written and handed over rather than run.
- **37% of runs fail** (81 of 220) and no screen shows a rate, a trend or a common cause.

## How runs are matched to a client

The pool keys a client on the build target — `job.repo`, falling back to the beta URL, then
`draft:<id>`. The client page mirrors that (`runKeys`/`belongsTo` in `public/client.js`). A run
carrying this client's name but a different target is listed under "Filed elsewhere" with where it
actually went, rather than dropped: Contour has two such runs, one pointed at the old shared
default and one with no target at all, both from the bugs fixed in #1 and #5.
