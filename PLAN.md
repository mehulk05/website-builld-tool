# Plan: Claude as primary LLM, via the CLI (g99-desk pattern)  (started 2026-09-18)

Goal: beta-site builds run on Claude through the Claude Code CLI — spending the
Growth99 Max subscription instead of metered Gemini keys — with Gemini kept as
the automatic fallback, so no provider outage and no expired credential can stop
the build queue.

Definition of done: a real build job from the onboarding webhook completes with
the job record showing `provider: claude`, and killing the Claude credential
makes the same job complete on Gemini without operator intervention.

## What exists already (read out of the code, not assumed)

| Piece | Where | State |
|---|---|---|
| Single AI entry point | `geminiCall(parts, opts)`, server.js:285 | 22 direct call sites |
| Second-provider precedent | `ollamaCall` + `aiCall`, server.js:384 | same signature, try/catch → Gemini fallback. This is the pattern to copy |
| Key rotation + model fallback | `geminiCall` | rotates `GEMINI_KEYS`, falls through `GEMINI_FALLBACK_MODELS` on 429/503/404/hang |
| Cost meter | `bumpUsage("gemini")` | one counter; provider recorded on the job |
| Vision already in use | `blueprint.js` passes `screenshotB64` | so the Claude path must carry images |
| Durable store across redeploys | NocoDB (`NOCODB_TOKEN`) | where a rotating grant can live |
| Local-vs-deployed check | `isLocalRequest`, server.js | already used to refuse launching processes on the server |
| `ANTHROPIC_API_KEY` in .env | .env | **currently dead config — nothing reads it** |
| Runtime is Docker | Dockerfile (Playwright jammy base) | has Node + npm, so `npm i -g @anthropic-ai/claude-code` is one line |

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Parts adapter: Gemini → Claude | lib/llm/claude-parts.js | ✅ done | 8 unit tests pass; unsupported image types and empty parts dropped rather than sent |
| 2 | `claudeCall(parts, opts)` over the CLI | lib/llm/claude-call.js | ✅ done | Live run: JSON text in 8s, vision correctly read a generated PNG. `--tools ""` verified to block file reads by canary test (control leaked, guarded run did not) |
| 3 | Credential storage | lib/llm/claude-credential.js | ✅ done | 22 unit tests. Three backends: NocoDB, `CLAUDE_CREDENTIAL` in .env (rotation rewrites the line in place), local file. Grant detection, rotation read-back, older-grant-ignored race guard |
| 4 | Availability check | lib/llm/claude-call.js | ✅ done | Verified both ways at boot; 60s TTL cache so the chain doesn't hit NocoDB per call |
| 5 | Chain it: Claude → Gemini | server.js | ✅ done | 19 call sites renamed to `aiCall`; both webgen injection points routed too; `geminiCall` left as the pure-Gemini leaf. Explicit model choices still bypass the chain |
| 6 | Meter + record the real provider | server.js | ✅ done | `bumpUsage("claude")`; boot line names the credential kind, so a metered key can't masquerade as the subscription |
| 7 | Install the CLI in the image | Dockerfile | ✅ done | `npm i -g @anthropic-ai/claude-code` behind `INSTALL_PROVIDER_CLIS`, default true |
| 8 | Config plumbing | .env.example | ✅ done | Documented. Grant now outranks `ANTHROPIC_API_KEY` so a stale key cannot silently move builds onto metered billing |
| 9 | Concurrency guard on rotation | lib/llm/claude-credential.js | ✅ done | `expiresAt` comparison + in-process serialisation, tested to survive a rejection. Cross-instance racing still open — see below |
| 10 | Test a real build end to end | run | ✅ done | Onboarding sample → brand kit → 4 pages, `served by CLAUDE`, 22.4s, claude 1 / gemini 0. Fallback also proven live: before the token was stored the same demo failed over to Gemini in 4.4s and still completed |
| 12 | JSON parity with Gemini's response mime type | lib/llm/claude-parts.js | ✅ done | `trimToJsonValue` — Claude appended a closing remark after valid JSON, `composeBrandKit` swallowed the parse error and shipped **placeholder copy** with no warning. 10 tests incl. the real 4,978-char capture |
| 11 | Role scoping for designers | server.js, TED ticket | ⏳ pending | **Carried over** from the closed 2026-09-08 plan; unrelated to this feature but still open |

## Known limits

- **Cross-instance rotation is still a race.** Two containers refreshing in the same moment can orphan a grant. Narrowed by the `expiresAt` comparison and closed *within* one process; closing it across instances needs a real lock. Loud and recoverable by re-pasting, so not worth a distributed lock today.
- **`temperature` and `maxOutputTokens` are accepted and ignored** on the Claude path — the headless CLI exposes no flag for either. Call sites pass them for Gemini; the signature stays identical so nothing has to know.
- **Ambient mode is smoke-test only.** It loads the developer's own `~/.claude`, so a personal CLAUDE.md or hook lands in model output. Measured, not feared: the model-picker footer from a personal CLAUDE.md corrupted JSON on this provider's first run.
| 11 | Role scoping for designers | server.js, TED ticket | ⏳ pending | **Carried over** from the closed 2026-09-08 plan; unrelated to this feature but still open. TED SSO hands every user the full admin key |

## Decision taken (2026-09-18)

**Credential storage: option B** — the whole grant lives in NocoDB, is written to
`.credentials.json` for each call, and whatever the CLI rotates it to is read back
and persisted. This is the full g99-desk pattern.

Rejected: a bare `CLAUDE_CODE_OAUTH_TOKEN` env var (option A) — g99-desk
established by experiment that it carries an access token with no refresh token
beside it, so on expiry it stays dead until a human re-pastes, which on a build
queue is silent stoppage. Also rejected: Claude for local runs only (option C),
which would leave the subscription mostly unspent.

## Notes

- **Licensing.** Same caveat g99-desk documents: Anthropic doesn't allow third-party developers to offer claude.ai login or resell subscription rate limits. This is Growth99 building its own client sites on its own subscription with no client ever seeing a Claude login — the internal-automation reading. Worth re-checking if build volume grows, since a Max plan is sized for one person working, not a queue.
- **Tier aliases over pinned IDs** — `sonnet` / `opus` rather than a dated model ID, so a new release doesn't need a redeploy.
- **Gemini is not being removed.** It keeps its key rotation and model fallback and remains the safety net.

---

## Archive

### Completed: Plan: Ship a designer's upload as a job, end to end  (started 2026-09-08, closed 2026-09-18)

Closed with row 9 (role scoping for designers) still open — carried forward as
row 11 of the active plan above so it is not lost.

Goal: a designer uploads a zip and lands on a job page that shows the whole
route to the live beta site - Elementor conversion, PR, merge checks, merge,
deployment, and the final CRO score - done = nobody has to ask "did it ship?",
because the job page answers it, and the run is filterable as an enhancement.

## What exists already (why this is mostly wiring)

Read out of the code, not assumed:

| Piece | Where | State |
|---|---|---|
| Job queue dispatches by `job.type` | `RUNNER` map, server.js:8057 | one line to add a type |
| Job page renders any job's `steps` | public/dashboard.js | **no change needed** - it is type-agnostic |
| Artifact -> Elementor -> PR | `/api/artifact/approve`, server.js | works; proven live twice (PR #180, #182) |
| Merge a PR | `/api/pr-merge` | used by build, edit, restore, enrich |
| Read a PR's checks | `/api/pr-status` | returns `{checks, allPass, anyFail}` |
| Watch the WordPress deploy on main | `gh run list ... wordpress-deployment.yml`, server.js:9444 | matched to the merge SHA, not "latest run" |
| CRO audit one URL | `/api/cro-audit-url` | the same call the build job's before/after uses |
| Before/after report | `writeComparisonReport(job)` | generic - reads `job.before` / `job.after` |

So the work is a new runner that sequences existing calls, not new machinery.

## Plan

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | `enhancement` job type + steps | server.js | ✅ done | `ENHANCEMENT_STEPS` + keys, `newEnhancementJob`, `enqueueEnhancementJob`, and `enhancement: runEnhancementJob` in the RUNNER map. Eight steps — the merge-check wait was dropped on Mehul's call |
| 2 | `runEnhancementJob()` | server.js | ✅ done | sequences existing calls only. Ran green end to end: PR #183 merged, deployment succeeded, pages serving, CRO 88 → 88 |
| 3 | Approve enqueues instead of blocking | server.js, public/artifact.html | ✅ done | **0.29s and HTTP 202** where it used to block for 18s. The screen redirects to `/job?id=…`; nothing pushes inline any more (a test asserts it) |
| 4 | Upload entry point on the clients list | public/clients.js | ✅ done | Pages / History / Upload / Open. 256px of buttons in a 292px cell, measured in the browser — not overflowing, and the body does not scroll sideways |
| 5 | Upload entry point on generation history | public/history.html | ✅ done | "Upload a zip" in the Versions header. Points at the client's LATEST run on every page of versions — verified identical on page 1 and page 2 — via a new `latestJob` field |
| 6 | Filter tab | public/jobs.html, public/jobs.js | ✅ done | type `enhancement`, tab labelled **Designer**. Filters to exactly the one enhancement run |
| 7 | Tests | test-artifact.js | ✅ done | 9 new tests in test-artifact.js (31 total). 351 passing across the six suites |
| 8 | Live proof | - | ✅ done | upload → 202 → job page → PR #183 → merged → deployed → live site serves "JOB FLOW TEST — HERO" → CRO 88 → 88. Job page needed no changes; two type labels did |
| 9 | Role scoping for designers | server.js, TED ticket | ⏳ pending | carried over, still not blocking: TED SSO hands every user the full admin key |

## The eight steps the job page shows

| # | Step | What it does |
|---|---|---|
| 1 | Re-validate the artifact | `validate(unpack_dir)` again - last moment before a client repo is written to |
| 2 | CRO audit - beta site now | audits the CURRENT live beta site, so step 9's number is a delta and not a lone score |
| 3 | Stage the designer's pages | clears `GEN/site`, copies the unpacked artifact in |
| 4 | Store as a version | `generations` + `pages`, engine `designer-artifact` - so it is previewable even if the push then fails |
| 5 | Convert to Elementor + open PR | `/api/push-wordpress` with `format: "gitops"` and `skipRebind: true` |
| 6 | Merge the PR | `/api/pr-merge` |
| 7 | WordPress deployment | watches the deployment run on main matched to the merge SHA, then polls the beta site until our pages are actually served |
| 8 | CRO after-audit + comparison | audits the live site again, writes the before/after report, records the delta |

## Decisions I am taking unless you say otherwise

1. **No merge-check wait at all** — Mehul's call: "Merge check pe 40 min wait mt kro. bas
   main pe merge hoke deploy hua k ni vh dekhna h". The step was dropped rather than
   softened, so there are eight steps and none of them polls PR-branch CI. A GitOps
   repo's deploy check only goes green on main anyway, so the wait would have been a
   40-minute timeout dressed up as a safety check. What is watched instead is the
   deployment run on main, pinned to the merge SHA — the fact that actually means
   "it shipped".

2. **No second approval gate.** The build job pauses for a human before merging
   (`awaitApprovalIfNeeded`). Here the designer's click on the artifact screen
   IS that approval, so the job runs straight through.

3. **No TED artifact pushes, no mockup capture.** `runThemeActivationTail` does
   both, but its TED subtask ids belong to a build. An enhancement is a change
   to a site that already exists; reusing that tail would fire onboarding events
   a second time.

4. **Enhancement jobs stay out of the client pool.** `POOL_TYPES` is
   build/enrich/pages and the pool holds one row per CLIENT, not per run. So the
   clients list will not show "Building" while an enhancement runs - its
   progress lives on the job page and in Activity.

5. **A before-audit is added** (step 2) even though you only asked for the final
   score. One extra call, and it turns "CRO 74" into "68 -> 74 (+6)", which is
   the number that answers whether the designer's edit helped.

## One question for you

The Activity page already has an **Enrichments** tab (`enrich`). Adding
**Enhancements** next to it puts two tabs one letter apart, which is a trap for
whoever reads that screen at speed.

My suggestion: keep the machine type `enhancement` exactly as you asked - so
`?type=enhancement` filtering works - but label the tab **"Designer"**, because
that is what the run actually is. Say the word if you would rather it read
"Enhancements".

### Completed: Plan: Make every list page fast  (started 2026-09-08)  - closed 2026-09-08
Goal: no screen in the tool waits on the database for a page of rows it is not
going to show — done = every list is paged, every count is counted where the
rows are, and the Activity payload is a fraction of what it was.

Final table:

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Slim the Activity payload | lib/history/db.js, lib/history/record.js, server.js | ✅ done | **3,085,450 → 34,260 bytes for 25 rows (90×)**. Deny-list applied in Postgres for stored rows (`record - $1::text[]`) and in JS for live ones, so a running build does not re-inflate the page. `payload` survives — the list reads prompt and repo out of it — minus `notes` and `answers` |
| 2 | Counts from the database, not the page | lib/history/db.js, server.js, public/overview.js | ✅ done | `/api/jobs/summary`. Verified: overview says 29 failed while holding 25 rows — counting the page would have said 4 |
| 3 | Pagination: clients | server.js, public/clients.js, public/clients.html | ✅ done | server-side paging AND search (filtering a page can only find what is already on it). Browser-verified: page 2 reads "26–27 of 27"; "nuvo failed" → "3 of 27" with all three Failed, and it reset from page 2 to page 1 |
| 4 | Pagination: generation history | server.js, lib/history/db.js, public/history.html | ✅ done | both panes. Browser-verified at `?per=5`: V12–V8 "1–5 of 12", Next → V7–V3 "6–10 of 12". A deep link no longer needs the client to be on the sidebar's first page |
| 5 | Pagination: sites | public/sites.js, public/sites.html | ✅ done | 24 cards a page, paged in the browser ON PURPOSE: the list is one cached sub-millisecond call and both the filter counts and the search need the whole set. What paging buys here is a bounded DOM, not a smaller fetch |
| 6 | Activity list pages against the server | public/jobs.js | ✅ done | was slicing an already-fetched array. Browser-verified: 25 → 50 rows on click, button then reads "Load 12 more" of 62 |
| 7 | `/api/artifact/awaiting` 1.7 s | public/clients.js | ✅ done | **not the query** — the indexes exist and it is 0.25–0.33 s warm; 1.7 s was a cold pool connect. The real fault was that it ran AFTER `/api/pool` finished, adding its whole latency to every 10-second refresh for one badge. Now fetched in parallel |
| 8 | Cache the NocoDB pool read | server.js | ✅ done | 30 s TTL, dropped the moment our own flush writes — we are the writer. **1.37 s → 0.002 s** on the poll |
| 9 | Attention badge disagreed with its KPI | public/overview.js | ✅ done | badge said 4 beside a KPI of 29. Both read 29 now, and "needs setup" has one definition instead of two (the KPI counted missing repos, the card counted missing repo *or* domain) |
| 10 | Tests | test-job-runs.js | ✅ done | 6 new, all pure: slimJob copies rather than mutates the live job object, invents no `payload` key on a run that had none, and the SQL keeps its `jsonb_typeof` guard. 343 passing across the suites |
| 11 | Role scoping for designers | server.js, TED ticket | ⏳ pending | carried over from the archived plan's row 13, still not blocking: TED SSO hands every user the full admin key, so a designer who logs in to upload a zip can also start builds |

#### Measured after

| endpoint | before | after |
|---|---|---|
| `/api/jobs?per=25` | 4.8–8.8 s · 3,085,450 b | 0.51 s · **34,260 b** |
| `/api/jobs?per=all` (62 runs) | — | 0.79 s · 84,963 b |
| `/api/pool` (poll) | 0.7–1.9 s | **0.002 s** cached |
| `/api/pool?page=2` | n/a | 0.002 s · 1,141 b |
| `/api/artifact/awaiting` | 1.7 s, serial | 0.27 s, parallel |

Timings are local, over the public RDS endpoint — a single round trip measures
~0.27 s from here and ~2 ms from ECS, so the number to carry into production is
the payload, not the clock.


### Completed: Plan: Designer artifact round-trip — download, edit, upload, ship  (started 2026-09-08)  — closed 2026-09-08
Goal: a designer takes the generated site out of the build tool, edits it
offline, uploads the changed zip back, sees a preview of exactly what will
ship, and one approval turns it into Elementor on the beta site — done = a
designer completes that loop without anyone touching a terminal or a repo.

Final table:

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Artifact state on a job | migrations/004-designer-artifacts.sql, lib/history/db.js | ✅ done | `designer_artifacts` + 5 db functions; migration written, NOT yet applied — the bastion password rotated mid-session |
| 2 | Upload endpoint | server.js, lib/artifact/upload.js | ✅ done | multipart parsed on a Buffer, because readBody() concatenates chunks into a string and would corrupt every non-UTF8 byte of a zip. A zip is identified by its magic bytes, not its extension |
| 3 | Safe unzip | lib/artifact/unpack.js | ✅ done | every entry judged BEFORE a byte is written, so a refusal leaves no partial site. Refuses zip slip (incl. backslash paths), absolute and drive paths, symlinks, bombs by expansion ratio, and non-website extensions; skips mac/windows packaging junk; flattens one wrapper folder |
| 4 | Artifact validator | lib/artifact/validate.js | ✅ done | four pages at the top level, doctype, closing tag, stub size, local/localhost paths, referenced assets present. Warns on external scripts, missing title/viewport/alt |
| 5 | Preview the artifact | server.js | ✅ done | `/preview/artifact/<id>/<slug>`, same nav rewriting as a version preview. rewriteNav gained a url-builder argument so an artifact does not have to pose as a version |
| 6 | Designer upload screen | public/artifact.html | ✅ done | drop zone, inline validation report, per-page preview chips, approve/retry. Screenshot verified; fixed a real bug where the <label> was inline so the dashed border wrapped the text, not the area |
| 7 | Access for designers | server.js, public/nav.js | ✅ done | TED SSO, nothing new built |
| 8 | Approve → Elementor → beta site | server.js | ✅ done (code) · ⏳ unproven | copies the artifact into GEN/site then calls the existing /api/push-wordpress through localApi, the same way the job runner does. Needs the DB to look up the artifact, so it could not be run this session |
| 9 | Store the artifact as a version | lib/history/record.js | ✅ done (code) · ⏳ unproven | pages stored as a new generation at approval, engine "designer-artifact". Same blocker as row 8 |
| 10 | Entry points in the UI | public/job.js, public/clients.js | ✅ done | job page: "Designer artifact" beside "Download ZIP" (added an upload icon — nav.js had none, so a wrong name would have rendered nothing). Clients list: a "designer: N pending" badge, fetched best-effort so the list renders without it |
| 11 | Tests | test-artifact.js | ✅ done | 23 tests, all adversarial cases included. Zips are hand-built because no zip tool produces a "../../server.js" entry |
| 12 | Live proof | — | ✅ partial | six zips posted over real HTTP against a running server: good/folder-wrapped → 200 validated 4 pages; zip slip → 422 named reason; missing page → 422; D:/ asset → 422; not-a-zip → 400; missing asset → 422. Approve→Elementor is NOT proven — blocked on the bastion password |
| 13 | Role scoping (later, not blocking) | server.js, TED ticket | ⏳ pending | today TED SSO hands every user the full admin key. Give the ticket a role and let the artifact endpoints accept a designer-scoped one while the rest keeps requiring admin. Pre-existing condition — recorded so it is a decision, not an oversight |

#### Proven end to end (2026-09-08)

With the tunnel reopened, migration 004 applied and the whole loop run live:

- an 83kb artifact built from the REAL generated nuvo site with one <h1>
  changed uploaded as `validated`, artifact 6, four pages at 71–98kb;
- all four previewed at /preview/artifact/6/... with nav rewritten to the
  artifact and the changed heading visible;
- approve returned 200 and opened
  https://github.com/G99agency/nuvoaestheticsclinic.gogroth.com/pull/180 with
  five files: the four resources/pages/*/elementor.json plus the site zip;
- the PR diff carries "DESIGNER TOUCHED THIS HEADING" twice and removes the old
  heading four times — the designer's edit reached Elementor form;
- artifact 6 is `shipped`, linked to V12, and V12 holds four pages.

Three real bugs were found by running it, all fixed:

1. the generic /preview route matched /preview/artifact/1/ first and parsed
   "artifact" as a client and "1" as a version. The artifact route now sits
   above it.
2. approve staged the artifact into GEN/site and then push-wordpress called
   ensureFreshSite(), which re-binds GEN/site from the newest GENERATION —
   silently discarding the designer's work and shipping the machine's version
   while reporting success. skipRebind:true fixes it.
3. push-wordpress only writes page resources when `format: "gitops"` is passed.
   Without it the route built the WordPress theme only, and since a designer's
   edit lives in page content the theme came out byte-identical: git said
   "nothing to commit, working tree clean" and the push failed having done
   nothing. It also needs a siteId, which the designer's screen has no reason
   to know, so approve now resolves it from the run's repo.

One thing left, and it is a decision not a bug: approve opens the PR but does
not merge it. Merging is the pipeline's own ci_automerge step. The screen now
says "converted and pushed for review" with the PR link rather than "shipped",
because the site does not change until that merges.


### Parked: Plan: Generate beta sites good enough to ship without a designer  (started 2026-09-08)

Goal: a generated beta site passes an automatic quality gate at the standard set
by ruma.com and nashvillewellnessiv.com — done = the designer touches 1 site in
5 instead of 5 in 5, and the gate, not a person, decides which one.

## What the measurement says

The generator can only compose from the design system it is handed. Counted in
lib/designgen/assets (system.css + premium.css) against the two standard sites:

| primitive | ruma.com | nashvillewellnessiv | ours |
|---|---|---|---|
| grid-template | 102 | 101 | **12** |
| gradient() | 25 | 15 | **4** |
| mix-blend-mode | 3 | 6 | **0** |
| clip-path | 3 | 1 | **0** |
| filter: blur | 78 | 0 | **1** |
| box-shadow | 63 | 21 | **12** |
| libraries | swiper, lottie | swiper, lottie | **none** |
| position: sticky | 0 | 0 | 2 (we lead) |

The motion layer (premium.js) offers eight hooks — reveal, count, zoom, scale,
nav, btn, link, card — essentially fade-in-on-scroll. The page prompt never says
"gradient", "glass", "parallax" or "variety": zero occurrences of each.

So this is not a model that under-performs. It is a model handed a vocabulary
that cannot express what we are asking for, and a prompt that does not ask.

DO NOT read the big numbers literally. Both standards are WordPress/Elementor:
375 keyframes and 2755 transforms on ruma.com are plugin bloat, not design
decisions. "Match 375 keyframes" would be a wrong conclusion drawn from a real
number. The six gaps below are the deliberate ones. `<section>` counted 0 on
both because Elementor emits divs — that measurement failed and is not used.

## Plan

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Scoring rubric + baseline | test/design-score.js, docs | ⏳ pending | makes every later change measurable — do this first |
| 2 | Grid vocabulary | lib/designgen/assets/system.css | ⏳ pending | 12 grid-template against ~100 on both standards |
| 3 | Surface treatments | system.css | ⏳ pending | 4 gradients, 0 mix-blend-mode, 0 clip-path today |
| 4 | Motion vocabulary | premium.css, premium.js | ⏳ pending | premium.js offers eight hooks, essentially fade-in-on-scroll |
| 5 | Carousel + vector motion | premium.js or a vendored lib | ⏳ pending | both standards ship swiper and lottie; we ship neither |
| 6 | Section variants | system.css + a recipe manifest | ⏳ pending | |
| 7 | Pattern mining from the standards | scripts/mine-patterns.js | ❌ dropped | Mehul: "muje copy ni bannani h purani site ki, muje elegant or use bi behtar banani h" — mining the reference sites aims at copying them |
| 8 | Two-stage generation | lib/designgen/index.js | ⏳ pending | |
| 9 | Prompt rewrite | lib/designgen/index.js | ⏳ pending | the page prompt says "gradient", "glass", "parallax" and "variety" zero times |
| 10 | Automated quality gate | new lib/designgate/ | ⏳ pending | the gate, not a person, decides which site needs a designer |
| 11 | Live proof | — | ⏳ pending | |

**Correction (2026-09-08):** these rows were briefly showing ✅ done with the
designer-artifact plan's notes pasted into them — an archive edit copied the
wrong column. Nothing in this plan has been built. The statuses above are the
real ones.

## Decisions already taken

- **No RAG.** The corpus is 23 beta sites and ~10 standards; that fits in a
  prompt. Retrieval also selects by similarity, which is the wrong selector —
  it would hand every med-spa the same med-spa hero, which is the sameness we
  are trying to remove — and it is non-deterministic, which breaks "same brand,
  same site". Row 7 does the useful half (mine the patterns once, curate them).
  Revisit RAG for COPY, not design, once the corpus is in the hundreds.

- **The framework stays; the model does not write free-form CSS.** Widening the
  vocabulary is what raises the ceiling. Letting the model invent CSS is how a
  generated page breaks in a way no rubric catches.

## Open question for Mehul

Row 1 first, or rows 2-4 first? Row 1 makes every later change measurable;
rows 2-4 show a visible difference sooner but leave "is it better?" to the eye.

#### earlier archive

### Previous plan

# Plan: Generation history preview  (started 2026-09-03)

Goal: open any past generation of a client as a real website in a new tab — done =
the history browser lists V1..Vn per client (failed ones greyed out), and clicking a
version opens its stored home page with working CSS, JS and nav between all four pages.

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Record what already shipped | PLAN.md | ✅ done | schema, db module, migrate-at-boot, upsert, versioning, page storage and the /history JSON API are all live — verified: 8 versions for nuvo, V8 home renders 57kb |
| 2 | `listClients()` — every client + version count | lib/history/db.js | ✅ done | returns 2 clients: nuvo (8 versions) and mcptest2 (3) |
| 3 | Routes `/api/history/clients` + `/api/history/client/<key>` | server.js | ✅ done | both 200 with the admin key; 401 without it |
| 4 | Preview route, website-shaped | server.js, lib/history/preview.js | ✅ done | all four pages 200; nav rewritten to /preview/<key>/v8/…; zero links left pointing at the live site; bad version/slug/client each render an explained page, not JSON |
| 5 | History browser page | public/history.html | ✅ done | screenshot: V8 done + V7 failed both previewable, V6–V1 greyed with "no pages stored" and no button |
| 6 | Reach it from the rest of the tool | public/nav.js | ✅ done | "Generation history" in the sidebar; /history?client=<key> deep-links |
| 7 | Tests | test-history.js | ✅ done | 13 passed, 0 failed — including "only the hrefs move, nothing else about the bytes" |
| 8 | Live proof | — | ✅ done | walked V8 home→services→about→contact in a browser: titles change, 8/8/8/5 images all loaded (0 broken), map iframe + 5 form fields present, 0 console errors; V7 links stay inside V7 |
| 9 | Client row → that client's history | public/clients.js, public/clients.html | ✅ done | whole row clickable (plus a "History" action link); rows with no beta site stay inert — 27 rows checked, 23 linked, 4 inert |
| 10 | Any spelling of the beta URL selects the right client | public/history.html | ✅ done | ?client=https%3A%2F%2Fnuvo… selects nuvo and the address bar normalizes to the bare key; a client with no history says so instead of silently showing someone else’s |
| 11 | Generation row → its job detail page | server.js, public/history.html | ✅ done | jobUrl only when the job still exists; clicked V8 → /job?id=nuvo-manual-1788500002 loaded; a row’s own links still win over the row |
| 12 | Clients page redesign + search | public/clients.html, public/clients.js | ✅ done | client column 114px→256px, row height 149px→60px, 6 stat tiles→4 figures, beta site + repo folded into one column; search matches name/draft id/beta site/repo/status, every word must hit (nuvo=8, failed=7, "nuvo failed"=3 of 27) and survives the 10s refresh with caret and focus intact |
| 13 | Generation history redesign | public/history.html | ✅ done | house status pills, pages as size-labelled chips, client filter, per-card counts; fixed a real overlap — min-width 660px against 632px of fixed columns squeezed the pages column to 28px with 109px of content, so its chips drew over the job column. Widths now sum to 828px and 0 cells are squeezed at any width |

Verified facts this plan rests on:
- stored pages are self-contained: CSS in 4 inline <style> blocks, JS in 1 inline <script>,
  images and fonts absolute https. The ONLY relative refs are href="/", "/services/",
  "/about/", "/contact/" — so no asset serving is needed, only link rewriting.
- /history/* is not behind the admin gate (that gate covers /api/* only), so a new tab
  opens without a key. Responses carry X-Robots-Tag: noindex.

Server runs on PORT=8793 for this work (nothing else was listening there).

Infra ask (still open): make infratools RDS reachable from the deployed tool —
publicly_accessible or a proxy. Until then history only works locally through the tunnel.

#### earlier archive

### Plan: Designer feedback loop — delivery and capability  (updated 2026-09-02)

Goal: a designer opens a signed link on a live beta site, leaves notes, presses Submit
once, and the build tool applies what it safely can, refuses the rest out loud, and
says which is which.

Proven end to end on nuvo this session: widget delivered by gitops, running against a
tunnelled local build tool, three batches applied and verified live (PRs #112-#114).

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Widget cross-origin transport | public/review-widget.js | ✅ done | token in body/query, credentials omit |
| 2 | Loader snippet builder | lib/feedback/loader.js | ✅ done | URL stripped, sessionStorage only |
| 3 | Ship loader as its own wpcode CPT | lib/feedback/loader.js | ✅ done | snippet 71 live on nuvo |
| 4 | CORS on review endpoints | server.js | ✅ done | evil origin 403, preflight 204 |
| 5 | Serve review-widget.js cross-origin | server.js | ✅ done | now unused — widget is inlined |
| 6 | Cap TTL for browser-held tokens | server.js | ✅ done | 7d asked → 2h given |
| 7 | Token revocation | server.js | ✅ done | POST /api/review/revoke |
| 8 | Per-token batch cap | server.js | ✅ done | 429 past the cap |
| 9 | Ship to nuvo + verify live | nuvo repo | ✅ done | PR #113 — change visible on the live site |
| 10 | Deploy tool changes to onrender | git push → render | ✅ done | see D1 |
| 11 | Preview surface | server.js | ✅ done | /preview/gitops-review |
| 12 | Emit review cpt from compile.js | lib/gitops/compile.js | ✅ partial | six zips posted over real HTTP against a running server: good/folder-wrapped → 200 validated 4 pages; zip slip → 422 named reason; missing page → 422; D:/ asset → 422; not-a-zip → 400; missing asset → 422. Approve→Elementor is NOT proven — blocked on the bastion password |
| 13 | Carry taxonomy terms in cpt.json | compile.js | 🚫 blocked | tracked as D4 / D6 |
| 14 | Reap orphaned batches on boot | server.js | ✅ done | a crash used to hold the site lock and leave the panel polling forever |
| 15 | Reject CSS that hooks onto nothing | lib/feedback/validate.js | ✅ done | found live: a rule for a class never added to the markup reported as applied |
| 16 | Page-level structural operations | new module | ✅ done | done as B1-B3 |
| 17 | Tell the reviewer what cannot be done | review-widget.js | ✅ done | done as A2 / A7 |

## Task status

Three states, and "partial" is used honestly: a task is partial when it works for
the case it was built against but not for the case a designer will actually hit.

| # | Task | Status | What is actually left |
|---|------|--------|-----------------------|
| 1 | Widget cross-origin transport | ✅ done | — |
| 2 | Loader snippet builder | ✅ done | — |
| 3 | Ship loader as a wpcode CPT | ⚠ partial | reaches the site, but lands as an HTML snippet in the header. Two dropdowns per site by hand until D4/D6 |
| 4 | CORS on review endpoints | ✅ done | — |
| 5 | Serve review-widget.js cross-origin | ✅ done | now unused — the widget is inlined |
| 6 | Cap TTL for browser-held tokens | ✅ done | — |
| 7 | Token revocation | ✅ done | — |
| 8 | Per-token batch cap | ✅ done | — |
| 9 | Ship to nuvo + verify live | ✅ done | — |
| 11 | Preview surface | ✅ done | — |
| 14 | Reap orphaned batches on boot | ✅ done | — |
| 15 | Reject CSS that hooks onto nothing | ✅ done | — |
| A1 | Classify a note before acting | ✅ done | F3's model classifier reads it first, keywords as the fallback and as the veto on removals |
| A2 | Refuse what cannot be done, out loud | ✅ done | a stopgap by design — each rule leaves as its writer lands |
| A3 | Fix nested page slugs | ✅ done | — |
| A4 | Report what actually changed | ✅ done | — |
| A5 | Sweep source for control bytes | ✅ done | — |
| A6 | Name the section a note was left on | ⚠ partial | applied notes now name the section the CLICK landed in (G4). Out-of-scope refusals still show none — that is A8 |
| A7 | Per-note outcomes on the run page | ✅ done | — |
| A8 | Section name on out-of-scope refusals | ⏳ pending | send the section text from the widget instead |
| B1 | Page-level structural operations | ✅ done | insert, remove and move all complete; move takes a named target (F1) and remove acts on one section (G2) |
| B2 | Safety check for a changed node set | ✅ done | — |
| B3 | Generate one new section's markup | ✅ done | — |
| D1 | Deploy the tool to onrender | ✅ done | merged as #57; render serves the new widget and ran the image batch that became #136 |
| D2 | Emit the review cpt from compile.js | ⏳ pending | worth little until D4/D6 |
| D3 | Backfill the widget to existing sites | ⏳ pending | — |
| D4 | Carry taxonomy terms in cpt.json | 🚫 blocked | infra say the importer is fixed; UNVERIFIED — no deploy has touched resources/cpt since |
| D5 | Survey the fleet for WPCode | ⏳ pending | verified on two sites, unknown on the rest |
| D6 | Admin sync strips the taxonomies block | 🚫 blocked | seen live: 2db4b30 added it, 646f37d removed it |
| F1 | Move to a NAMED section | ✅ done | matchSection now runs over VISIBLE sections, not containers |
| F2 | Insert an image where there is none | ✅ done | image.js places an <img> in the last .u-wrap |
| F3 | Model-based intent | ✅ done | intentAI.js, keywords as the fallback. May no longer force a removal on its own — G1 |
| F4 | Site-wide CSS writer | ✅ done | sitecss.js writes into the data-g99-css carrier on every page |
| F5 | Same change across pages | ✅ done | site.js applyEverywhere, reports the page count |
| F6 | Menu writer | ✅ done | nav is inlined per page; rewritten once and copied, link count may not fall |
| F7 | SEO writer | ✅ done | writers.js writeSeo, Rank Math and Yoast field maps |
| F8 | Page creator | ✅ done | copies the donor's chrome and page CSS, else the page renders unstyled |
| F9 | Media library upload | ⏳ pending | NOT blocked by the reconciler, as long assumed. Uploading to the live site at note time returns the real wp-content URL, which is written into the markup like any other absolute src — the same shape as the ruma.com hotlinks already there, so nothing has to resolve a media ref. The only blocker is a credential: POST /wp/v2/media answers 401 rest_cannot_create, not "unsupported" |
| G1 | A model may not force a removal | ✅ done | intentAI.js — "Remove this card" took a whole band off a live site. A removal now needs the words to agree |
| G2 | Remove one section, not its container | ✅ done | structure.js — c076a1e held two bands; removing one took both. Now removes the widget, container only if emptied |
| G3 | "don't remove X" is not a removal | ✅ done | intent.js maskNegations — the one failure that turned a note into its opposite |
| G4 | Name the section that was clicked | ✅ done | run.js reads the label off the widget, not the container's first child |
| G5 | Say when an earlier note removed the section | ⏳ pending | i1/i3 in #130 got a bare "no longer on the page" and no reason |
| H1 | Offer the picture control where there is no picture | ✅ done | review-widget.js — insertImage existed and could not be reached; the upload only appeared over an existing <img>. Shipped to nuvo as #135 |
| H2 | A note carrying a file skips the classifier | ✅ done | run.js — the model answering "image" routed it to the branch that refuses image notes for having no image attached |
| H3 | Publish an attached picture end to end | ✅ done | proved on the deployed tool: #136 added one where the band had none and swapped one where it did. Over a free ngrok tunnel the render gate refused it — correctly, since ngrok serves browsers an interstitial instead of the file |
| H4 | Show the pictures on the run page | ✅ done | job.js — "markup adjusted" is a true and useless answer to "did my photo go on". Before/after for a swap, one thumbnail for an addition |
| H5 | One vocabulary for a structural note | ✅ done | patch.js kept its own word list and had never heard of "take it out"; the note was carried out and then rejected for doing it. The guard now asks intent.js |
| H6 | Attached pictures die on every deploy | ⚠ partial | upload.js now reads FEEDBACK_UPLOAD_DIR, so pointing uploads at storage that survives a release is a host setting rather than a release. Turning it on is a decision about the render plan, and it is a stopgap either way — the picture still depends on this tool being reachable. H9 is the real fix |
| H7 | An unplaceable picture must not reach the model | ✅ done | patch.js — a photo attached to a band holding four of them fell through to the model, which invented a filename, replaced a founder's headshot with a URL nobody created, ignored the upload, and reported it applied. Now refused, with the way out |
| H8 | The render gate trusts HTTP 200 | ⏳ pending | ruma.com answers a missing file with its 404 page under 200, so a broken picture passed. Check the content type, not just the status |
| H9 | Media through git | 🚫 blocked | nine probes. Import works and the URL is predictable; an unreferenced file is skipped, and the ONLY anchor is featured_image on a real content resource — page, post, astra-portfolio. Not a draft, not an Elementor image field, not a cpt.json. So every workaround costs a published content resource per photo, and a page has one featured image. Verified against a working example in G99agency/ehdenmedical.com PR #2. Ask is in INFRA-media-on-deploy.md |

Totals: 39 done, 3 partial, 8 pending, 2 blocked.

H6 is the one to read: the picture handling is correct and the place those
pictures live is not. Until F9 lands, an attached photo is good until the
tool's next deploy and no longer.

G1-G4 are the three bugs #130 shipped to the live site, plus the mislabelling that
hid the worst of them. All four are fixed, covered by tests, and proven on the live
site by #132 — whose own changes were then undone by #133 and #134.

## Why anything is refused at all

Refusing was never the goal. It exists because the tool used to reinterpret a
request it could not carry out and report it as done, and an honest "no" beat a
dishonest "yes".

Every refusal traces to one missing thing — code that writes to that part of the
site. Understanding the ask works; finding the target works; only the writers are
incomplete. So F4 through F9 are one writer each, and as each lands its rule
leaves scope.js and the refusal becomes routing. Nothing is meant to stay
refused.

_Archived 2026-09-03 — loop live on nuvo; remaining rows (F9/H6/H9 media, G5, A8, D-series) blocked on infra or tracked in INFRA-media-on-deploy.md._



### Plan: Output G99 GitOps `resources/` format instead of PHP theme  (started 2026-08-21 → done)

Goal: a build job produces a repo in the **mcptest2.gogroth.com template format** — a `resources/` tree
(pages as Elementor JSON + resource.json + seo.json, media binaries + ref JSON, menus/site config) that
the G99 MU-plugin reconciles into WordPress — instead of today's Bedrock repo with a custom PHP theme
(`web/app/themes/g99-*`). TED events unchanged.

## What the target format is (from mcptest2 ARCHITECTURE.md)

- Repo = desired state, NOT a WP install. Only `resources/` is site-specific; workflow + `web/app/mu-plugins/g99-control/` are shared fleet files that come from the template and must not be generated or touched by us.
- Per page: `resources/pages/<slug>/{resource.json, elementor.json, seo.json}`.
  - `resource.json`: schema_version, git_id (stable!), type, slug, title, status, page_template `elementor_header_footer`, featured_image `media:<ref>`.
  - `elementor.json`: schema_version 1, elementor_version "3", `elements[]` — Elementor container/widget tree.
  - `seo.json`: provider rank_math, title/description/focus keyword.
- Media: `resources/media/<File>.webp` + `<ref>.json` ({ref, file, alt, caption}); referenced as `media:<ref>`.
- Site-level: `menus.json`, `site.json`, `taxonomies.json`, `theme-mods.json`, `widgets.json`, `custom-css.css`, templates/ (header, footer, default-kit …).
- `{{SITE_URL}}` is the portable token for internal links.
- Deploy: push to branch → signed webhook → plugin fetches, validates, reconciles transactionally.

## Key design decision (needs Mehul's confirmation)

Our webgen pages are hand-crafted HTML/CSS — Elementor has no widget for them. Options:

- **A (recommended v1): section-as-HTML-widget.** Split each generated page into its sections; each section becomes an Elementor container holding one `html` widget with that section's markup. Page CSS goes to `resources/custom-css.css`. Pixel-identical to today's output, valid Elementor JSON, editable per-section in the WP editor.
- **B: full native-widget mapping** (heading/text-editor/image/button widgets). Real Elementor editability, but a large mapping layer and design fidelity loss. Later phase if needed.

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Confirm format details w/ MCP repo owner | — | ✅ done | Does the reconciler accept `html` widgets? Is default-kit/header/footer template mandatory or does the destination site already have them? Which repo will jobs push to? |
| 2 | GitOps resource compiler | new lib/gitops/compile.js | ✅ done | `lib/feedback/store.js`. One durable ROW PER ITEM (not per batch) — the question the ledger answers is "what happened to this note". Local JSON file is authoritative for the run; NocoDB is a best-effort mirror behind `NOCODB_FEEDBACK_TABLE`, because a reporting outage must not become a feature outage. Idempotency key included. **Not done:** `.env.example` was never touched (the var is documented here instead).
| 3 | HTML → elementor.json (option A) | lib/gitops/elementor.js, reuses section split like splitPage (server.js:~1200) | ✅ done | container + html-widget per section; stable element ids (hash of slug+index) so re-deploys don't churn |
| 4 | resource.json + seo.json per page | lib/gitops/compile.js | ✅ done | git_id = `page-<slug>-<jobhash>` stable across pushes; SEO title/desc from onboarding data (rank_math fields, like mcptest2 samples) |
| 5 | Media pipeline → resources/media | lib/gitops/compile.js, localizeImages (server.js:9772) | ✅ done | Localized images already downloaded → copy binary + write ref JSON; rewrite page URLs to `{{SITE_URL}}`-relative media paths |
| 6 | Site config JSONs | lib/gitops/compile.js | ✅ done | menus.json (Home/Services/About/Contact), site.json (business name, tagline), custom-css.css (webgen page CSS), minimal taxonomies/theme-mods/widgets stubs |
| 7 | Output-format switch in build job | server.js runJob, buildWpTheme (server.js:1395) | ✅ done | `lib/feedback/patch.js`. Deterministic path handles link-destination notes with no model at all; everything else goes to Gemini, one call per SECTION (all of a section's notes together, so two notes don't undo each other). **Changed from plan:** unscoped CSS is now auto-confined (`.elementor-element-<id> ` prefixed) rather than rejected — rejecting it produced a real false success in the rehearsal: the model added a class in the HTML, the rule giving it meaning was dropped, and the item still reported as applied. Prefixing only ever narrows, so it is strictly safer AND it carries out the note.
| 8 | Commit/PR flow to template-based repo | server.js push/PR helpers (:6796, :9075) | ✅ done | Clone target repo (created from mcptest2 template), replace ONLY resources/, branch + PR. Never touch .github/ or mu-plugins/ |
| 9 | Local E2E: compile from a finished job | test script | ✅ done | Per-repo advisory lock in `store.js`, held for the run, heartbeated, expires at 15min so a dead run can't block a repo forever. **Changed from plan:** "one submission = one PR" holds for a notes-only batch. A MIXED batch (notes + exact text pairs) makes two — notes to `runFeedbackJob`, text to the existing `runEditJob` — because merging two very different apply-paths into one runner is where the bugs would be. Mixed batches are the uncommon case.
| 10 | Live E2E on a test repo | mcptest2 or a new template copy | ✅ done | **Changed from plan:** a NEW `runFeedbackJob` rather than extending `runEditJob`. Reuses everything that matters (GitHub App clone, `/api/pr-status`, `/api/pr-merge`, job/step plumbing) but keeps its own flow, because `runEditJob` is built around a planner deciding which files to touch and here the target is already known. PR body lists every note with its page, element id and outcome.

## Definition of done

A build-tool job pushes a `resources/` tree to a template-based repo, the G99 plugin imports it without
validation errors, and the four pages (home/services/about/contact) render on the WordPress site looking
the same as today's theme output. TED event log diff vs a normal build = empty.

## Not in v1

Blog posts, products, astra-portfolios, popups, per-service pages, Elementor native-widget mapping (option B),
WordPress→Git reverse sync (plugin handles that).

### Plan: Use the medspa-tool process inside the build tool (2026-08-15 → done ~2026-08-19)
Shipped as the `webgen` engine (lib/webgen/*): scrape → BrandKit → code-rendered pages, blueprint designs,
deterministic site-derived theming, localized images, premium contact/footer, TED event parity proven.
Full original table recoverable from git history of PLAN.md.

### Plan: designgen polish — remove floating book-tab, fix invisible ghost-button text (2026-09-01 → done)
Two live bugs on nuvo (job nuvo-cta-fix-1): (1) a fixed side "Book a Visit" tab (`.c-book-tab`) the
user didn't want — removed the prompt line that told Gemini to use it, plus a defensive strip of any
`.c-book-tab` element Gemini emits anyway (`lib/designgen/index.js`, per-page loop). (2) CTA-band ghost
buttons ("CONTACT US"/"BOOK NOW" on a dark band) rendered BLACK text, invisible — root cause: pages ship
as Elementor html-widgets, and the site's own kit CSS has a more specific `a` rule (`.elementor-widget-container a`,
specificity 0-1-1) that beats our plain `.c-btn`/`.c-btn--ghost` class rules (0-1-0 each) and overrides
the button's `currentColor` text to Elementor's default. Fix: `background`/`color`/`border` on the base
`.c-btn` rule in `lib/designgen/assets/system.css` now carry `!important` — vendored framework CSS, so
every future generation gets it automatically. Verified live on all 4 pages: no floating tab, every
CTA/ghost button white text, footer parity fix (previous entry) still intact.


---

<details><summary>Previous plan: Designer feedback loop (completed 2026-09-01)</summary>

# Plan: Designer feedback loop on beta sites  (started 2026-09-01)

Goal: an authorised designer selects a live beta-site element, batches page-specific feedback,
and submits once; the build tool safely resolves, patches, verifies, auto-merges, deploys and
reports each item without a human approval step.

## Architecture decision

Extend the first-party review system already present in `public/review-widget.js`,
`review-plugin.js`, and the `runEditJob` GitOps pipeline. Do not build a second widget, token
system, queue, PR implementation, or WPCode delivery path.

The mutation unit is a **section patch bundle**: one targeted Elementor HTML widget plus only
the scoped CSS needed for that section. The stable Elementor id locates the section; a clicked
descendant fingerprint identifies the exact button/link/image inside it. The submission also
records the current Git commit and fragment hash, so a queued item can detect drift instead of
silently modifying a different section.

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Define annotation contract | lib/feedback/schema.js (new), public/review-widget.js, review-plugin.js | ✅ done | Browser sends page, Elementor id, note, clicked tag/text/attributes/relative path, viewport and rect; backend adds current Git SHA + fragment hash. Browser HTML is a hint, never the source of truth. |
| 2 | Add durable feedback ledger | lib/feedback/store.js (new), server.js, .env.example | ✅ done | `lib/feedback/store.js`. One durable ROW PER ITEM (not per batch) — the question the ledger answers is "what happened to this note". Local JSON file is authoritative for the run; NocoDB is a best-effort mirror behind `NOCODB_FEEDBACK_TABLE`, because a reporting outage must not become a feature outage. Idempotency key included. **Not done:** `.env.example` was never touched (the var is documented here instead).
| 3 | Extend element picker UI | public/review-widget.js | ✅ done | Keep exact-text review mode; add Design mode with hover outline, click-to-pin, note box, queued markers, page-level Submit, Escape and mobile-safe controls. Resolve the nearest Elementor HTML-widget wrapper. |
| 4 | Forward batches securely | review-plugin.js, server.js | ✅ done | Reuse signed `?g99r=` redemption, HttpOnly cookie, same-origin WP REST proxy and `/api/webhook/review/feedback`; extend validation/limits instead of exposing the build-tool API or secrets to browser JS. |
| 5 | Resolve against Git HEAD | lib/feedback/resolve.js (new), gitops-json.js | ✅ done | Require one matching widget id. Record main SHA/hash. Missing, duplicate, retyped or fingerprint-mismatched targets become item-level `conflict`; never guess from coordinates. |
| 6 | Coalesce section feedback | lib/feedback/patch.js (new), server.js | ✅ done | Group by repo + page + widget id. All notes on one section go into one Gemini call, while separate sections are committed atomically in one submitted-batch PR. |
| 7 | Patch HTML and scoped CSS | lib/feedback/patch.js (new), gitops-json.js | ✅ done | `lib/feedback/patch.js`. Deterministic path handles link-destination notes with no model at all; everything else goes to Gemini, one call per SECTION (all of a section's notes together, so two notes don't undo each other). **Changed from plan:** unscoped CSS is now auto-confined (`.elementor-element-<id> ` prefixed) rather than rejected — rejecting it produced a real false success in the rehearsal: the model added a class in the HTML, the rule giving it meaning was dropped, and the item still reported as applied. Prefixing only ever narrows, so it is strictly safer AND it carries out the note.
| 8 | Add automatic patch gates | lib/feedback/validate.js (new), gitops-json.js, server.js | ✅ done | JSON parses; id survives; only allowed widget/page CSS changes; notes have diff evidence; byte/DOM caps pass; safe URL schemes only; no scripts, event handlers or iframes. A failed item is not merged. |
| 9 | Serialize repo revisions | lib/feedback/store.js (new), server.js | ✅ done | Per-repo advisory lock in `store.js`, held for the run, heartbeated, expires at 15min so a dead run can't block a repo forever. **Changed from plan:** "one submission = one PR" holds for a notes-only batch. A MIXED batch (notes + exact text pairs) makes two — notes to `runFeedbackJob`, text to the existing `runEditJob` — because merging two very different apply-paths into one runner is where the bugs would be. Mixed batches are the uncommon case.
| 10 | Reuse PR/deploy pipeline | server.js | ✅ done | **Changed from plan:** a NEW `runFeedbackJob` rather than extending `runEditJob`. Reuses everything that matters (GitHub App clone, `/api/pr-status`, `/api/pr-merge`, job/step plumbing) but keeps its own flow, because `runEditJob` is built around a planner deciding which files to touch and here the target is already known. PR body lists every note with its page, element id and outcome.
| 11 | Add visual safety/rollback | lib/feedback/visualCheck.js (new), server.js | ✅ done | `lib/feedback/visualCheck.js` — Playwright desktop+mobile render of every touched page BEFORE the branch is pushed; blank/collapsed/overflowing/broken-image output stops the run. Post-deploy live check reports but never fails (the change is merged by then). **Not done:** automatic rollback/auto-revert. The pre-merge gate means a bad patch shouldn't reach main in the first place; auto-revert is a separate feature and is now listed under Not in v1.
| 12 | Report item outcomes | public/review-widget.js, public/job.js, server.js | ✅ done | Show queued/running/live/conflict/failed per item. Durable ledger + PR provide audit after restarts; ambiguous feedback is explicit, never silently dropped. |
| 13 | Test resolver and drift | test-feedback.js (new), test-gitops-json.js | ✅ done | `test-feedback.js` — 117 assertions, no network/AI/git (the model is stubbed). Covers: id resolution incl. widget-vs-container, missing/duplicate/multi-widget conflicts, drift accept+refuse, same-section coalescing, deterministic link edit incl. ambiguity refusal, every injection gate, CSS confinement, ledger idempotency + repo lock, and the visual judge. **Not covered:** rollback (not built).
| 14 | Run staged Nuvo E2E | public/review-widget.js, server.js, resources/pages/home/elementor.json | ✅ done | Dry-run, local rehearsal AND live beta all run. Live (nuvo, PR #103): 2 notes in, 1 applied + 1 correctly refused, PR opened, CI green, **auto-merged**, deployed, live page verified. Diff was 1 file / 2 lines — only the targeted section's html and its own scoped CSS block. Ledger shows `live` and `conflict` against the right items.
| 15 | Persist the queue across page navigation | public/review-widget.js | ✅ done | Found reading the SHIPPED widget: `queue` is an in-memory JS array only — a real page load (no SPA here) reruns the script fresh, so unsubmitted items are silently lost the moment the reviewer clicks to another page without hitting Apply first. The panel's own copy ("add changes across as many pages as you like") already promises this and isn't true yet. Fix: `localStorage`-back the queue, tag each item with the page it was added on, hydrate on load so the launch-button counter is correct immediately. Per-page early-submit stays available — this only stops navigation from being a trap. |
| 16 | Multi-page batch → one job/PR | public/review-widget.js, review-plugin.js, server.js (`reviewWorkOrder`:5817, `enqueueEditJob`:7168, `reviewSwapTiers`:5836) | ✅ done | A global "Submit N across M pages" button sends one batch spanning pages. Correction to an earlier claim in this plan: `reviewSwapTiers` already scopes a swap strictly to the ONE page's file (gitops: `resources/pages/<slug>/elementor.json`; classic: that page's template + the header/footer tier) — it does NOT search the whole repo. So a multi-page batch is not a scope-widening risk: group items by page client- and server-side, call the existing per-page swap/tier logic once per distinct page in the batch, still one PR. `changes[]` gains a per-item `path` (today `path` is one top-level field for the whole request). |
| 17 | Session overview panel (group by page → section) | public/review-widget.js | ✅ done | `showQueue()` now groups by page (`/slug · N items`) with each item's element/text shown, and the launch badge counts the whole session across pages. **Note:** the section label is the clicked tag + its text, not a friendly name resolved from the Elementor id — the id has no human name anywhere to resolve against.
| 18 | Per-item screenshot | lib/feedback/shot.js (new), server.js | ✅ done | **Design changed during implementation, for the better.** Original plan: rasterize in the browser with an html2canvas-class library. Rejected once writing it — that means inlining ~50KB into every review page through the PHP heredoc, and browser rasterization silently degrades on exactly this content (cross-origin images taint the canvas, webfonts and background-images often do not render). Instead the SERVER captures it with Playwright, which this codebase already runs: given the page URL + the Elementor id, it loads the page, finds `.elementor-element-<id>`, and screenshots that element's box. Better fidelity, no library in the page, tiny payload (no base64 over the WP proxy), and it happens for every item with nothing for the reviewer to do. Trade-off accepted: the capture reflects the page at patch time rather than at note time — fine for a loop that runs in minutes, and the patch resolves against Git HEAD regardless. Feeds Gemini as visual context (task 6/7). |

## Automatic conflict policy

- Unchanged unique id + fragment hash: patch normally.
- Changed fragment: rebase only if the clicked descendant fingerprint still resolves uniquely.
- Missing/duplicated id, ambiguous target, cross-page request, unsafe output or failed visual gate:
  mark that item `conflict`/`failed`; do not guess and do not merge it.

## Not in v1

Sitewide/global design-system feedback ("every button everywhere"), native Elementor widget
editing, arbitrary element deletion, and a human approval queue.

Added to this list during implementation:
- **Automatic rollback / auto-revert after deploy.** The pre-merge render gate is what keeps a
  broken patch off `main`; reverting after the fact is a different feature with its own race
  (main may have moved) and was not built.
- **One PR for a MIXED batch.** Notes and exact text pairs are applied by different runners, so
  a batch containing both opens two.
- **A friendly name for a section.** The overview panel shows the clicked tag and its text; the
  Elementor id has no human-readable name anywhere to resolve against.

## Round two (2026-09-01) — four things Mehul asked for after using it

| # | Task | Files | Status | Notes |
|---|------|-------|--------|-------|
| 19 | Multi-site link UI | public/review-links.html/.js (new), public/nav.js, server.js | ✅ done | `/review-links`: reviewer name + expiry, every known site listed, Create link / Copy / Open. The minting endpoint already existed and was verified against two sites; what was missing was anywhere to press it, so handing links out meant one curl per site. |
| 20 | Attach an image / replace a picture | public/review-widget.js, review-plugin.js, lib/feedback/upload.js (new), lib/feedback/patch.js, server.js | ✅ done | File picker appears on any element containing an `<img>`. Downscaled in the browser to ≤1600px (the batch crosses a WordPress proxy with a 20s timeout), travels inside the note, is written to disk server-side and served from `/feedback-uploads/`. The swap is DETERMINISTIC — no model — and strips `srcset`/`sizes`, which would otherwise keep serving the old picture on most screens. A note left blank is filled in automatically: the picture is the instruction. **Honest limit:** the file is hotlinked from this tool, so the tool must stay reachable — the same arrangement the generated sites already use for every reference-site photo. Putting it in the site's own media library is not possible from here (the reconciler only resolves `media:<ref>` in structured fields, never inside html-widget markup). |
| 21 | Choose one occurrence or all | public/review-widget.js, server.js (`reviewWorkOrder`, `applyTextSwaps`) | ✅ done | When a phrase repeats, the editor offers "Change all N" or "Only the one I selected (#k)". The index is trusted only when the server counts the same number of copies the reviewer was shown — a different count means the page moved under them, and it refuses rather than rewrite the wrong sentence. The `maxHits` ceiling is bypassed for a narrowed change (they already answered the question it asks) and the index is refused across multiple files, where a page-wide position means nothing. |
| 22 | Multi-page preview | tools/build-review-preview.js (new) | ✅ done | `node tools/build-review-preview.js <site>` builds all four pages at `/preview/review-preview-<slug>`, with internal links rewritten so navigation stays inside the preview — which is also what proves the queue survives a page change. |

Two real bugs found while testing this round in a browser, both fixed:
- **`src=` also matched `data-src=`.** `` is not a word boundary against `-`, so the image swap
  rewrote the lazy-load attribute and left the real one alone. Anchored on preceding whitespace.
  (The `` had also been silently turned into a literal backspace byte by a heredoc — twice.)
- **Occurrence count and index disagreed.** The count came from rendered `innerText` (a nav styled
  uppercase reads "CONTACT"), the index from raw DOM text ("Contact") — so the panel said a phrase
  appeared twice and offered to change "#3" of them. Both now read raw DOM text. On the services
  page that is 6 occurrences vs 2, which is exactly how wrong it was.

## Follow-ups after the first demo (2026-09-01)

- **Comment mode is now one click, not three.** Leaving the first note meant open panel →
  "pick an element" → click the thing. The floating control is a real ON/OFF toggle now: one
  click arms commenting (button turns blue, "● Commenting"), every click after that is a note,
  clicking it again gives the page back so the reviewer can navigate. Verified in the preview.
- **Screenshots need no UI and there is nothing for the designer to attach.** They are captured
  server-side per item (`lib/feedback/shot.js`) at patch time — the page is loaded, the section
  found by its Elementor id, and that element's box photographed — then handed to Gemini as
  visual context. Nothing is uploaded from the browser.
- **Multi-site already works, but only via the API.** `POST /api/review/mint {site, reviewer}`
  returns a signed per-site link; the token binds the siteId, so a link for one client cannot
  touch another. Verified against two sites. **Gap: there is no UI for it** — today it is a curl.

## Verification (2026-09-01)

- `node test-feedback.js` — 114 passed, 0 failed. No network, no AI, no git.
- No regressions: `test-gitops-json.js` 52/52, `test-swap-scope.js` 10/10, `test-webhook-auth.js`
  15/15, `test-instruction-source.js` 6/6.
- Local rehearsal against a real nuvo clone with real Gemini: one note applied, one correctly
  refused, render gate passed, **exactly one section changed in the whole file**, CSS landed
  scoped to that section.
- Found and fixed while testing: a pre-existing `pagePath` temporal-dead-zone bug in the review
  endpoint that turned "this tool is not set up to publish" into an opaque 500.
- **Live E2E (nuvo, PR #103)**: opened, CI green, auto-merged, deployed, live page verified clean.
  1 file / 2 lines changed — the targeted section only.

Two real bugs the LIVE run found that no offline test could have:
- **A CSS-only patch was refused.** "Give this heading more space above it" is correctly answered by
  leaving the markup alone and returning CSS — and `checkHtml` treated unchanged markup as failure.
  Now unchanged HTML passes when the CSS carries the change. (Regression test added.)
- **The post-deploy collapse check cried wolf on every healthy page.** It counted any zero-height
  section, which on these sites includes the hidden `<style>` CSS carrier and the fixed nav (and its
  wrapper) — all zero-height by design. Rewritten to ask the question that actually matters: does
  anything INSIDE still render? Verified both ways — a genuinely collapsed section is still caught.


</details>
