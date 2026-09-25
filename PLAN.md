# Plan: Service pages via prompt-first Claude call (new job)  (started 2026-09-24)

Goal: after the 4 core pages ship, a second job generates up to 6 service pages sharing
one visual template (only content/images differ per page), via a single Claude call —
same "generate freely, verify mechanically" philosophy as `lib/sitegen/agent.js`. No new
push/GitHub dependency: the handoff between the core job and the service-pages job works
identically whether `SKIP_PUSH` is on (default, local) or off (production).

## Why a new job, not the same job

Real prior art already proved this shape works: `server.js`'s `runEnrichJob`
(`JOB_STEPS[8]`, "Service pages + brand guide") already runs as a separate job triggered
after the core build, and already solved the two real risks a second job introduces:

- **Brand/token drift** — an earlier incident (documented in `runEnrichJob`'s own comment)
  shipped a brand guide describing a palette the site never used, because it trusted stale
  in-memory job state instead of the just-built site's own source of truth.
- **"Fetch the latest state"** — solved without a clone: every engine already writes a
  durable per-job snapshot to `exports/<draftId>/site/`, specifically so it "survives the
  next build overwriting `generated/site/`."

New job wins on: user sees the 4 core pages fast (not blocked on N more page generations),
and a service-page failure can't take down an already-shipped core build.

## The one architecture bug caught before implementing

The obvious plan — clone the pushed repo to fetch "latest core pages" — breaks under
`SKIP_PUSH=on` (the default): the core job stops (`server.js` ~line 10363) before any
push happens, so there is nothing to clone. Fixed by reading `exports/<parentDraftId>/site/`
directly off disk instead — works identically in both modes, no git involved either way.
This also directly satisfies "make sure we are not pushing when SKIP_PUSH is on": the new
job inherits the exact same single `SKIP_PUSH` checkpoint the core job already uses —
nothing new to gate.

## Simplified 2026-09-24: reuse `buildSiteAgent()` itself, not just its pieces

First draft of this plan was about to build a parallel module — its own prompt, its own
JSON schema, its own re-wiring of the mechanical checks. Unnecessary: `agent.js`'s
`buildSiteAgent(ctx)` already takes ANY `ctx.pages` list (line: `const pages = ctx.pages &&
ctx.pages.length ? ctx.pages : PAGES` — the 4-page default is just a fallback, not a
constraint), and self-audit + every mechanical check (`untraceableClaims`, `repeatedCopy`,
`hiddenCopy`, chrome byte-compare) already run for whatever pages it's given. Calling it a
second time with `ctx.pages = <service slugs>` gets all of that for free — no new module,
no new schema, no re-wiring checks that already exist.

The one real gap: `buildSiteAgent()`'s chrome check only verifies the new pages match
*each other* — not the already-shipped core pages. Fix is a small, additive prompt block
(same pattern as the `navBlock()`/`contentStrategyBlock()` blocks already added to
`firstBrief()` earlier this session) that pastes the CORE pages' real header/footer HTML in
as a hard "use this exact markup" requirement, instead of letting the model invent new chrome.

**Reused as pure data-gathering (not decision logic, safe as-is):** `selectServices(A)`
(service list from onboarding answers), `discoverServicePages(referenceWebsite)` (scrapes
the reference site's real service-page structure for inspiration, never copied verbatim).

**Not touched:** the old `runEnrichJob`'s `SECTION_KINDS` classifier, `embedPageAssets`,
per-service Stitch/Gemini calls stay exactly as they are, dead code for this new path but
not deleted or modified — this plan adds a second, parallel job type rather than editing
the legacy one.

## Implementation table

| # | Task | Files / area | Effort | Status | Notes |
|---|------|--------------|--------|--------|-------|
| 1 | New job type: enqueue after core build | `server.js` (`newServicesJob`/`enqueueServicesJob`/`runServicesJob`, `RUNNER` map) | Medium | ✅ done | Verified live: core build reached `done`, `svc-<parentDraftId>-<ts>` job appeared in the queue automatically, no manual trigger |
| 2 | Gather inputs off disk/job record | `server.js` (`runServicesJob` step 0) | Low | ✅ done | Reads `exports/<parentDraftId>/site/index.html` + `tokens.json` directly — confirmed via job log: "6 service page(s)" read correctly first try |
| 3 | Add the chrome-lock prompt block | `lib/sitegen/agent.js` (`existingChromeBlock()`, `firstBrief()`) | Low | ✅ done | Verified two ways: offline unit check (block renders correctly, core 4-page path unchanged — no regression), and the real run: all 6 service pages' header/footer are BYTE-IDENTICAL to the real core `index.html`, not just to each other |
| 4 | Cap at 6, log what's dropped | `server.js` (`MAX_NEW_SERVICE_PAGES`, reuses `selectServices(A, 6)`) | Low | ✅ done | Real client had exactly 6 services, all 6 built — cap logic exercised via the same `selectServices()` path, untruncated case confirmed working |
| 5 | Call `buildSiteAgent()` with service pages | `server.js` (`runServicesJob` step 1) | Low | ✅ done | Live run: "6 page(s) · chrome identical to itself · 6 warning(s)" — self-audit and mechanical checks ran automatically, no new check code written |
| 5b | Write service pages into the CORE job's own export folder | `server.js` (`siteDir` in `runServicesJob`) | Low | ✅ done | Verified on disk: all 10 files (4 core + 6 service) sit together in `exports/<parentDraftId>/site/` — one assembled site, confirmed with `ls` |
| 5c | Link `services.html` to each new page | `server.js` (`runServicesJob` step 2) | Low | ⏳ pending | Found by testing: pages exist and load directly, but nothing links to them — `services.html` is a dead-end landing page. One more small Claude call: read the current `services.html`, give it the {name, slug} list, ask it to add real links, write the returned HTML back. Prompt does the edit, not a regex/DOM patch |
| 6 | Test end to end, one real client | manual, local (`SKIP_PUSH=on`) | Medium | ✅ done | Full run against nashvillewellnessiv.com reference, `SKIP_PUSH=on` confirmed beforehand — nothing pushed. Only real finding: 6 broken image URLs per page, all pointing at the REFERENCE site's own dead CDN links (same category as the earlier Renovo/ruma.com findings) — not a pipeline defect |
| 6 | Test end to end, one real client | manual, local (`SKIP_PUSH=on`) | Medium | ⏳ pending | Fire a real core-page job, confirm the services job picks it up automatically, reads `exports/`, produces ≤6 pages with byte-identical chrome to the core pages, nothing pushed |
| 7 | Scaling watch: >6 services in one call | — | — | note, not a task | 4-6 pages in one call is the proven range (matches the core-page call size); untested above that — a future chunking problem if it comes up, not something to solve now |

## Second feature added to this plan (2026-09-24): TED "Beta Site Develop" comment

Goal: when a build job resolves to a live/assembled site, post one comment on that
client's TED `beta_site.develop` task with the page URLs — final Beta Site URLs if the
whole pipeline (Elementor → GitHub push → CI/CD deploy) succeeded, otherwise the
assembled-site URLs as a fallback, with a note saying why. Never both, never neither
silently, never a duplicate on retry.

**Single dependency, as instructed:** resolve the client entirely through TED (not
product-service), using the `hubspotCompanyId` already on the job payload. Confirmed via
direct TED DB read (client 1534) and a scan of the TED backend:

- `tedBuildClientId(job)` (`server.js:5365`, already exists) — `hubspotCompanyId` → TED
  client id.
- `tedBuildParentTask(clientId)` (`server.js:5380`, already exists) — TED client id →
  `beta_site.develop` task id.
- **New:** `tedClientInfo(clientId)` — calls TED's `GET /api/clients/{id}/info`
  (`ClientController.java:362`, confirmed already returns `betaSiteUrl` + `githubRepo`,
  same `X-Api-Key`/`TED_API_TOKEN` auth Build Tool already uses for every other TED call).
  Not currently called by anything outside TED's own admin UI, but it's a stable,
  documented endpoint ("for external integrations that only have a client id").

**Fallback (confirmed with you):** if TED lookup fails at any step (no `hubspotCompanyId`,
ambiguous client match, or `betaSiteUrl`/`githubRepo` blank for that client), fall back to
the values product-service already sends on the onboarding webhook
(`body.betaSiteUrl`/`body.betaSiteRepo`, read today at `server.js:19168-19170`) — logged
loudly (Slack `notify()`, not just `console.warn`) so a silent TED-side gap doesn't ship
against the wrong repo unnoticed.

**Where the 4 TED calls get wired in — all at job creation, before the job is queued**
(`enqueueJob`/`newJob`, `server.js:8483`/`server.js:4776`), so a wrong repo/URL never
enters the pipeline:

| Call # | What | Function | Existing or new |
|---|---|---|---|
| 1 | `hubspotCompanyId` → TED client id | `tedBuildClientId()` | existing (`server.js:5365`) |
| 2 | TED client id → `beta_site.develop` task id | `tedBuildParentTask()` | existing (`server.js:5380`) |
| 3 | TED client id → `betaSiteUrl` + `githubRepo` | `tedClientInfo()` | **new** |
| 4 | Post the comment (final or assembled) to the task id from call 2 | `postBetaSiteComment(job)` | **new**, called later — see row 12 below, not at job creation (URLs aren't known yet at that point) |

Calls 1-3 happen once, up front, and their results (`tedClientId`, `tedTaskId`,
`repo`/`liveUrl` actually used) are stored on `job.payload` so nothing downstream needs to
re-resolve them. Call 4 fires later, once per job, from whichever branch the pipeline
actually finishes on (success or fallback) — see row 12.

| # | Task | Files / area | Effort | Status | Notes |
|---|------|--------------|--------|--------|-------|
| 8 | ~~`tedClientInfo(clientId)` helper~~ — already existed | `server.js` (`tedGetClientInfo`, `tedSiteFields`, `tedRepoUsable` — all pre-existing) | — | ✅ done | Codebase already had `GET /api/clients/{id}/info` wired (`tedGetClientInfo`) plus a verify-before-trust wrapper (`tedSiteFields`/`tedRepoUsable`) built 2026-08-11 after a real incident (TED had a wrong repo for one client). Reused as-is, wrote nothing new |
| 9 | `resolveBuildTarget(job)` — calls 1-3, with fallback | `server.js` (new function after `resolveClientSite`; called at top of `runJob`) | Medium | ✅ done | `node --check` passes; every identifier the new code touches confirmed defined (`tedSiteFields`, `tedRepoUsable`, `notify`, `esc`, `absUrl`, `tedBuildParentTask`, `tedSayAsAi` all pre-existing, 1 definition each). On any TED-side miss: `notify()` (Slack) + keep product-service's webhook repo/URL, never silent |
| 10 | Dynamic page-URL list (final + assembled) | `server.js` (`betaSitePages()`) | Low | ✅ done | Reads `exports/<draftId>/site/*.html` (the same folder the zip export and WordPress push already read) — never a hardcoded page-name list. Final URLs assume no `.html` (WP/GitOps permalinks); assembled URLs keep `.html` (matches how `/site/`, `/view/<draftId>/` actually serve locally) |
| 11 | Idempotency | *(no new DB column needed)* | — | ✅ done | Simplified: TED's own `eventKey` (`beta-site-ready:<draftId>:<kind>`) already updates rather than duplicates on retry of the same outcome — same convention `buildPushComment`'s `build-push:<draftId>:<commit>` key already relies on. A local `job.tedBetaCommentPosted` flag is a cheap skip only, not the source of truth |
| 12 | `postBetaSiteComment(job)` + single wiring point | `server.js` (function after `buildPushComment`; called from `processJobQueue()`'s shared `finally` block) | Medium | ✅ done | **Simplified from the original plan**: instead of scattering calls across SKIP_PUSH/push-failure/CI-poll branches, found one existing guaranteed choke point — `processJobQueue()`'s `finally` (already the place every job type's fallback report gets written) — gated on `job.type === "build"` and a terminal status. Fires exactly once regardless of which branch the job finished on. Uses `tedSayAsAi` (AI-agent comment), matching `buildPushComment`'s own convention, not a manual comment poster |
| 13 | TED-post failure handling | `server.js` (`.catch()` on the `postBetaSiteComment()` call site) | Low | ✅ done | `tedSayAsAi` already retries via its own named-comment fallback (which itself backs off/retries); the call site's own `.catch` logs and never touches `job.status` — matches the existing `buildPushComment` call site exactly, no new retry machinery invented |
| 14 | Test end to end with a mock setup | manual | Medium | ⏳ pending | Mehul: "hm ek mock setup create krege test krne k liye" — waiting on that before running this |

## Standing constraints (carried forward)

- Never commit without asking. Show the diff, wait for a yes — local unpublished commits included.
- Never push to GitHub without explicit instruction — `SKIP_PUSH` stays the single checkpoint,
  this feature must not introduce a second path that pushes.
- Never invent a business fact — service content must trace back to onboarding answers or the
  reference site's real scraped text, same rule as the core pages.
- Minimum code, prompt does the work — no hand-written HTML classifier for service content.

## Archive

### Plan: Elementor widget conversion via Claude CLI prompt  (started 2026-09-23, paused 2026-09-24 — not abandoned)

Set aside by explicit instruction ("lets keep the above widget work aside") to work on service
pages instead. Rows 1-6 are actually DONE and verified, not just planned — resume from row 7
when this picks back up.

Real result from row 6's test (NUVO Home page, converted from the uploaded Renovo-flat.zip):
15 sections, 88 widgets, 80 native (91%), only 8 fell back to `html`. The PR was opened and
merged, but **to the wrong repository** (`G99agency/nuvoaestheticsclinic.gogroth.com`, branch
`main`) — the live site's own `/wp-json/g99-control/v1/deployment-status` endpoint revealed
the real deploy target is `G99agency/nuvoaestheticsclinic.com`, branch `beta`, which has an
entirely different repo structure (Bedrock/Composer `web/app/...`, no `resources/` at root).
Open question before resuming: where does `resources/pages/home/elementor.json` (or its
equivalent) actually live in the correct repo — needs Mehul to confirm before pushing there.

Goal: an uploaded/generated page's HTML converts into Elementor JSON where headings, images,
buttons and recognizable card/list patterns become real native Elementor widgets — not one
opaque `html` widget per section.

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Save the widget reference as a repo asset | `lib/gitops/elementor-widgets.md` | ✅ done | file exists, copied from the uploaded reference |
| 2 | Design the per-page conversion prompt + JSON schema | `lib/gitops/widgetize.js` (own module, not `compile.js` — kept independent of existing chunking/id logic per explicit instruction) | ✅ done | own design, not derived from `compile.js`'s internals |
| 3 | Wire structured output call | `lib/gitops/widgetize.js`, reuses `claudeCallJSON()` | ✅ done | one call per page |
| 4 | Assign stable ids to returned widgets | `lib/gitops/widgetize.js` (`stableId()`) | ✅ done | own md5-based implementation, independent of `compile.js`'s `eid()` |
| 5 | Fallback safety net | `lib/gitops/widgetize.js` (`fallbackDoc()`) | ✅ done | any call failure or empty result → one `html` widget for the page |
| 6 | Test on one real page | manual, NUVO home page from Renovo-flat.zip | ✅ done | 15 sections/88 widgets/80 native — but PUSHED TO WRONG REPO, live site never actually updated. Needs repo/branch clarification before any real verification of "does it render correctly in Elementor" |
| 7 | Decide default-on vs. flag | `server.js` | ⏳ pending | not reached |
| 8 | Wire into the real zip-upload pipeline | `lib/artifact/*`, `server.js` | ⏳ pending | not reached |

### Plan: sitegen — reference-driven site build with a vision loop  (started 2026-09-22, archived 2026-09-23)

Archived because it predates and is superseded by the self-audit agent engine
(`lib/sitegen/agent.js`). Rows 1-10 and 14/16-21 completed and carried forward (tokens.js,
render.js, section.js's `untraceableClaims()`, images.js's `deterministicDrops()`,
crawl.js). Rows 11-13, 15, 23-24 superseded, not lost — the agent engine's mechanical
checks cover the same ground differently. Full row-by-row table: see git history of this
file at commit `afa32ba` or earlier.
