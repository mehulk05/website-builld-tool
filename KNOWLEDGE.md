# Knowledge base — Build Tool ↔ TED integration

Everything learned working on this project that isn't obvious from reading the code once. Update this file as new gotchas surface; don't let it go stale.

## Systems involved

- **Build Tool** (this repo) — Node, single `server.js` (pure Node http server, no Express — routes are `if (p === "/api/...")` checks against `req.url`). Deployed on ECS as `website-builld-tool`. Production URL: `https://buildtool.gogroth.com`. Admin routes gated by `x-admin-key` header (`ADMIN_PASSWORD` in `.env`).
- **TED** — Growth99's internal dashboard (Spring Boot 3.4/Java 17 backend + Angular 19 frontend). Production: `https://ted.growth99.com`. Backed by Postgres RDS, synced from NocoDB. ECS service `ted-backend`.
- **g99 product-service** — the platform that runs the client onboarding form and fires the `onboarding-submitted` webhook to Build Tool. Its Postgres is `g99-prod-aurora` (Aurora cluster), read via a bastion SSH tunnel.
- **HubSpot** — the deal/company system all three above try to key off of. A client has a `hubspotDealId` (per onboarding deal) and a `hubspotCompanyId` (stable per company) — **these are different IDs, don't confuse them.**

## TED client/task model

- Every client has a numeric `clientId` (e.g. `2329`) and a **workflow**: an ordered list of steps, each with a `templateKey` (e.g. `beta_site.develop`, `content.create`, `mockup.create`) mapped to a numeric `taskId`.
- Resolve a client's task ids: `GET /api/clients/{clientId}/workflow` → `steps[]` each `{templateKey, taskId, status}`. A step with `taskId: null` and `status: "Missing"` just means that step hasn't been created yet for this client — not an error.
- Client info/basic fields: `GET /api/clients/{clientId}/info` → `betaSiteUrl`, `githubRepo`, `liveSiteUrl`, `hubspotDealId`.
- Full client list with more fields (crucially `hubspotId` = the **company** id, distinct from `hubspotDealId`): `GET /api/clients` → array, find by `id`.
- Auth: `Authorization: Bearer <TED_API_TOKEN>` (or `X-Api-Key` if `TED_AUTH_HEADER=x-api-key` — check `.env`, it varies by deployment).

### Posting comments

- `POST /api/tasks/{taskId}/comments/ai` — body `{"text": "<html>", "eventKey": "<idempotency-key>"}`. Posts as "AI Agent". `text` is real HTML (sanitized subset: `strong/em/p/ul/li/a/br/b/img` survive — anything else is stripped). `eventKey` makes retries idempotent server-side.
- `GET /api/tasks/{taskId}/comments` — list all comments on a task, each `{id, authorName, createdAt, text, ...}`.
- `DELETE /api/tasks/{taskId}/comments/{commentId}` — deletes a comment. **Always check `authorName` before bulk-deleting** — only ever delete `"AI Agent"` comments unless a human explicitly asks otherwise.
- `PUT /api/tasks/{taskId}` — body `{"aiAssigned": true, "status": "In Progress"}` (or `"Completed"`) — updates task status/assignment. **Never downgrade a task that's already `"Completed"` back to `"In Progress"` without asking** — that reverses real workflow state.
- **Images**: embed as `<img src="data:image/...;base64,..." data-attachment-type="image" data-filename="whatever.png" />`. TED's comment renderer treats this exactly like a real upload — clicking it opens a full-screen lightbox with a download button. Verified live in the TED UI (2026-09-24).
- **Files (e.g. .txt)**: TED's real media-upload endpoint only accepts png/jpeg/gif/webp/pdf — a `.txt` gets rejected. Workaround: embed as `<a download="name.txt" href="data:text/plain;charset=utf-8;base64,...">name.txt</a>` — this is a real downloadable link a browser can save, doesn't depend on TED's attachment system at all. Confirmed it survives TED's HTML sanitizer.
- **One comment per "run", not per page.** Used to be one comment per page (4+ comments per build) — cluttered the thread. Now: one combined comment per content.create/mockup.create run, with per-page blocks inside it. See `postContentComment`/`postMockupComment` in `server.js` for the canonical format.

### Safety — which templateKeys are safe to comment on

TED **auto-closes or auto-advances** the workflow when an AI comment lands on some templateKeys: `beta_site.env`, `basecamp.project`, `content.approval`, `mockup.approval`, `beta_site.revision_cycle`, and similar "approval"/"env" steps. Confirmed **safe** (comment-only, no side effect): `beta_site.develop`, `content.create`, `mockup.create`. Never point automated commenting at a new templateKey without checking this first — a wrong comment can silently close or advance a real client's task.

There's also a **separate, different mechanism** — `tedPushArtifacts("MOCKUPS_CAPTURED", ...)` — that DOES auto-complete `mockup.create` when used. Don't confuse this with the plain AI-comment posting above; never use the push mechanism for routine "here's a screenshot" comments.

## Screenshots (mockup capture)

- Primary: Google PageSpeed Insights API — `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=<url>&key=<PSI_API_KEY>&strategy=desktop&category=performance`.
- **The full-page screenshot is at `lighthouseResult.fullPageScreenshot.screenshot.data`** — NOT `lighthouseResult.audits["final-screenshot"].details.data` (that's just a viewport-height screenshot, easy mistake, produces a cropped image that only shows the top of the page).
- PSI can only reach **publicly-routable URLs** — it's Google's own servers fetching the page, so `localhost` or any private/pre-DNS URL always fails. Fallback for those: Playwright (`captureMockupPlaywright` in `server.js`), only reachable from inside the same network as the target.
- If both PSI and the Playwright fallback fail, the code correctly posts **nothing** rather than a broken comment — but does so silently (just a `console.warn`). No job-status error is set. If a mockup comment doesn't appear, check server logs, don't assume it queued.

## Job pipeline (Build Tool)

- Single global `JOB_RUNNING` boolean + a `JOB_QUEUE` array (`server.js` ~line 219000) — **strictly serial**, one job at a time regardless of which repo/client, because Stitch/Gemini/Claude API quotas are shared across jobs. Parallelizing this would need a repo-level lock (avoid two jobs touching the same repo/PR at once) plus a separate AI-API concurrency limiter — not implemented, discussed but not built.
- Real job trigger path: `POST /api/webhook/onboarding-submitted`, header `x-webhook-secret: <WEBHOOK_SECRET>` (from `.env`). Body: `{draftId, businessId, businessName, hubspotCompanyId, hubspotDealId, referenceWebsite, betaSiteUrl, betaSiteRepo, answers: [{key, value}, ...]}`. **`answers` must be an array of `{key,value}` objects, not a plain object** — `mapG99Answers()` iterates it as a list and throws a cryptic `(list || []) is not iterable` if you send an object instead.
- A `services` job (service-page generation) is a *separate* job that references its parent build job via `payload.parentDraftId`. Its own client/hubspot resolution walks up to the parent job — a synthetic services job needs a real parent job already in `JOBS` to resolve anything.
- `/api/debug/post-ted-comments?draftId=X` (POST) — a **temporary local-only debug route** for re-firing the TED comment posters against an existing job without a full rebuild. **Never committed to production** — it was removed before the real commit landed, so it does not exist on `buildtool.gogroth.com`. Don't assume it's there; check `git log`/`git diff` first.
- `/api/job-cancel` — body `{"id": draftId}`. Only checks the **live in-memory `JOBS` map**, no fallback to history DB — if a job shows up via `GET /api/job?id=X` (which DOES fall back to a persistent `HISTORY_DB`) but 404s on cancel, it means the job is only in history, not actually live/running anymore — there's nothing to cancel, it's an orphaned status. Fix via `/api/jobs-import` (merge mode) with a corrected status instead of pretending it's still running.
- `/api/jobs-import` (POST) — body `{jobs: [...]}` or a bare array, `?mode=replace` to wipe first (default merge/upsert by `draftId`). The safe way to patch a stuck/wrong job record directly without DB access — merges into the live `JOBS` map and persists to `jobs.json`.
- SKIP_PUSH — an env flag (`.env: SKIP_PUSH=on`) that skips the real GitHub PR/CI/deploy steps (build stops after "Assemble site", core pages viewable at `/view/<draftId>/...`, but nothing pushed to a real repo). Check this before assuming a job that returned `done` quickly actually deployed anywhere real.

## Where client data actually lives (and where it's often missing)

Three separate sources for the same client, and they can disagree:

1. **TED** (`/api/clients/{id}/info` + `/api/clients` list) — usually has the *real, correct* `betaSiteUrl`, `githubRepo`, `hubspotId` (company).
2. **g99 product-service `businesses` table** — has `hubspot_company_id`, `sub_domain_name`. Generally correct once a business exists.
3. **g99 product-service `onboarding_drafts` table** (the row that actually produced the webhook payload sent to Build Tool) — **can have `hubspot_company_id`, `beta_site_url`, `beta_site_repo` all NULL** even when TED and `businesses` have the real values. When this happens, Build Tool correctly falls back to its own `.env` defaults (e.g. `WP_REPO=G99agency/prodteam.gogroth.com`) — that's a **product-service data gap**, not a Build Tool bug. Always check `onboarding_drafts` directly before assuming a bad build was Build Tool's fault.
4. Real per-question answers live in `onboarding_answer` (`onboarding_draft_id`, `question_key`, `value`) — this is the actual source for the `answers` array in a real webhook payload, not `onboarding_drafts` itself.

## g99 Postgres access (dev/prod)

- Use `E:\work\backend\g99_db.py` — **not raw `ssh`/`psql`**, the bastion has an auth quirk that only works through Python `sshtunnel` + `paramiko`.
- `cd E:/work/backend && python g99_db.py prod "SELECT ...;"` — read-only users (`g99prodread`/`g99devread`), can't mutate.
- Bastion password (`rdsg99` user) **rotates periodically** — when the script fails with `Could not establish session to SSH gateway`, TCP-connect fine but auth fails, that means the cached password is stale; ask for the current "RDS Password Update" value and pass `G99_SSH_PASS=<pw>` (and `G99_DB_PASS=<pw>` for the RDS password) as env overrides on the command.
- **Encoding gotcha**: `g99_db.py`'s own table-printer crashes on Windows (`cp1252` codec) if a queried value contains an em-dash/arrow/etc — `UnicodeEncodeError`. For any column that might contain rich text (payload blobs, free-text answers), either query a `LIKE`/`position()` substring check instead of dumping the whole value, or write a tiny standalone Python script that opens with `encoding='utf-8'` explicitly rather than relying on the shared script's printer.
- A curl/bash round-trip through this Windows terminal can *look* like it mangled UTF-8 (em-dashes render as `�`) — that's usually just the terminal's own cp1252 display, not real data corruption. Verify with `open(..., 'rb')` and check the actual bytes (`\xe2\x80\x94` = a real em-dash) before assuming something broke.

## Content extraction (matching production exactly)

Production's `extractPageText()` (server.js) does two steps — replicate both if generating content manually outside the job pipeline, don't skip step 2:
1. Regex-strip `<script>/<style>`, mark `<section>` boundaries with a literal `=====SECTION=====` line, strip remaining tags to plain text.
2. **One Claude call** asking the model to prefix each section with `SECTION: HERO` (no leading bracket — `cleanModelOutput()` in `lib/llm/claude-parts.js` auto-detects JSON by a leading `[`/`{` and will silently truncate a response that starts with a bracket).

Skipping step 2 (just doing the plain regex strip) produces a wall of run-on text with no section structure — technically readable but not what production actually outputs, and it visibly looks unfinished/unformatted to anyone comparing it to a real job's output.

To reuse this exact logic standalone (e.g. testing against a manually-given preview URL, not a real job): a small Node script that requires `./lib/llm/claude-call.js` (`CLAUDE.claudeCall`) and `./lib/sitegen/agent.js` (`chromeOf`, for header/footer stripping) directly, replicating the same prompt. The `claude` CLI must be on PATH and `.env`'s `CLAUDE_CREDENTIAL` loaded (copy the same inline dotenv loader from the top of `server.js`).

## AWS / CloudWatch access

- `aws` CLI SSO sessions **expire** — `Token has expired and refresh failed`. When this happens mid-session, don't assume the AWS access is gone forever; ask for fresh temporary credentials (`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_SESSION_TOKEN`, an `ASIA...` STS token) and export them for that shell.
- Git Bash mangles a leading `/` in CLI args into a Windows path (MSYS path conversion) — e.g. `/ecs/website-builld-tool` as a `--log-group-name` gets corrupted. Fix: `export MSYS_NO_PATHCONV=1` before the `aws` command.
- Windows console `cp1252` also breaks printing AWS CLI output that contains Unicode (`→` etc in log messages) — redirect to a file and read via a file tool instead of letting it print to the terminal directly.
- TED backend's own connection-pool exhaustion (`HikariCP ... Connection is not available`) is a known, **intermittent, self-recovering** issue — correlates with its scheduled `OrgDataPrewarmer`/`ClientListPrewarmer` background jobs retrying too aggressively (log lines every few seconds instead of backing off), not with real user load. If a job fails to reach TED (`/api/clients` 500s), it may just be this — check `DatabaseReachabilityHealthIndicator` log lines for a `status=DOWN` → `status=UP` flap within a minute or two before assuming TED is actually down.

## Working conventions for this project (from explicit user feedback)

- **Never commit without asking first** — show the diff, wait for an explicit yes, even for a local unpushed commit.
- Prefer testing changes against **real production** (with real client TED tasks/jobs) over spinning up local mock servers, when the user says so explicitly — they've pushed back on local-only testing more than once. Local mock testing is fine for a quick sanity check on a brand-new code change (e.g. `node --check`), but the user wants the real end-to-end proof, not a simulated one.
- When something looks broken, verify with actual evidence (git log, AWS ECS task-definition image tag, the actual posted TED comment body) before concluding something wasn't deployed or didn't work — the user has directly corrected an assumption-based claim before ("galti meri thi, maine bina check kiye assume kar liya").
