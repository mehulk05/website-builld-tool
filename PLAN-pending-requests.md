# Plan: Pending requests from client chats on the Revision Tracker  (written 2026-11-12)

Goal: the Revision Tracker (`/revision-tracker`, "Run Automation" page) lists every **beta-site website change** a requester hands to the team in a client's **TED Chat**, as a pending row with **Run Automation** and **Dismiss**. Nothing runs by itself and nothing is posted to TED: a person checks the row and runs it.

Example that must work: Fresh Faces RX (TED client 1507). On 9 Nov Jefferson San Miguel wrote in the client chat "Please work on these changes and make sure to carefully review them https://ted.growth99.com/dashboard/tasks/92810?tab=details&comment=63927". That comment (add team member Emma Murphy on /about/) must show as one pending row.

---

## 1. Decisions made (with the user, 12 Nov)

| Question | Decision |
|---|---|
| Where requests come from | Each client's **Chat** tab in TED (TED calls it "campfire"), not task comments directly. |
| Who counts | Only messages by people on a **requester list** (the user will give the final list). Everyone else is ignored. |
| What counts | A requester's chat message that contains a **TED task link**. Messages with no TED link are ignored for now (14 such in the survey, all Lovelei; later, maybe). |
| What to run, per link | Link has `comment=` → that comment. Task-only link → the **requester's latest comment on that task** up to the time of the chat message; if none, the task **description**. |
| Several links in one message | One pending row per link. |
| Which tasks are beta website changes | Block known non-beta parents; include everything else (see §4). Rows outside the two beta parent tasks get a flag: **"Not in a beta task - check before running"**. A person verifies every row before running anyway. |
| Client must have a beta site | Yes - skip (or flag) a client with no beta URL. |
| A row leaves Pending when | someone clicks Run, someone dismisses it, or the team posts "completed/done" in the chat linking the same task/comment ("Answered in TED"). |

## 2. What the TED data looks like (verified with read-only calls, 12 Nov)

- **Chat:** `GET /api/clients/{clientId}/campfire` → array of `{ id, clientId, message (HTML), authorName, authorEmail, createdAt, updatedAt }`, whole history, no paging seen (client 1507: 21 messages). Route found in TED's app bundle (`.../clients/${id}/campfire`).
- **Chat events:** TED's bundle knows webhook events `CAMPFIRE_MESSAGE_POSTED`, `CAMPFIRE_MESSAGE_UPDATED`, `CAMPFIRE_MESSAGE_DELETED`. Whether TED actually sends them to us needs a subscription on TED's side (§5.4).
- **Links in chat HTML** are written `...tasks/92810?tab=details&amp;comment=63927` - decode `&amp;` before parsing. Both `/dashboard/tasks/` and `/v2/dashboard/tasks/` appear. `lib/ted/run-link.js` `parseTedRunLink()` already parses both.
- **Task:** `GET /api/tasks/{id}` → `title, status, parentId, clientName ("[]" when unset), clientId, hubspotId, description, reporterName, assignedToName, aiAssigned, automation.templateKey` (templateKey is set on workflow parent tasks; **null in the task list endpoint**).
- **Comments:** `GET /api/tasks/{id}/comments` → `{ id, text (HTML), authorName, createdAt, updatedAt, aiGenerated }`. No author email. Server helper `tedTaskComments()` maps these.
- **Clients:** `GET /api/clients` → 912 clients; `clientStage` is "In Onboarding" (166) or "Client Base"; `isTest`.
- **Workflow:** `GET /api/clients/{id}/workflow` → `steps[]` with `templateKey, name, taskId, status, subtasks[], comments[]` (one call shows a client's parent tasks).
- **Do not post** on these tasks: a comment on `beta_site.revision_cycle` (and approval tasks) advances the client's workflow in TED. This feature only reads.
- **Rate limit:** the TED token is shared with the Content Agent, 120 calls/min. Space calls (~1.2s).

## 3. Survey (39 onboarding clients, chats since 13 Sep, read-only)

917 messages; 611 TED task links (375 with `comment=`, 236 task-only); 27 messages with several links.

Linked tasks by parent template:

| Parent template (TED "step") | Links | Beta website change? |
|---|---|---|
| `beta_site.revision_cycle` ("Implement client beta site revision cycle") | 410 | yes |
| `beta_site.develop` ("Develop beta site": e.g. "Feedback on Betasite (06/10/26)", "Final Changes from Client") | 103 | yes |
| `mockup.create` | 40 | no (Figma design) - but occasionally beta notes (Solara 91736, 9 Nov) |
| `release.pre_dev` (typos, contact-form checks) | 17 | no, mostly questions to confirm |
| `release.seo_pre` / `release.seo_post` | 10 | no |
| `beta_site.release_approval`, `koc.call`, `gbp.collect_info`, `tracking.script`, `release.qa_post` | ~9 | no |
| no template, no parent ("corrections from the document", "Photo changes", "feedback 12.10.2026") | ~25 | sometimes |

Who posts links (since 13 Sep): **requesters** (ask for work) - Lovelei Olivar 45, Jobby Cristan Simeon 42, Joanna San Miguel 41, Krissy Aren Inocencio 33, Rica Guzman 29, Belen Garrido 23, Jefferson San Miguel 17, Mark Buscayno 14, Michael Alameda 13. **Team** (reply "please check / completed", often "Week 6 Day 2") - Astha Pandey 72, Jatin Meshram 50, Sejal Vernekar 47, Bishakha Gupta 46, Anurag Kumar 21. *The list above is a proposal from data; the user will confirm the real list.*

## 4. Rules, precisely

For each chat message (window: last `TED_PENDING_DAYS`, default 14):

1. **Author on the requester list?** Match on `authorEmail` (stable) - fall back to exact full name, case/space-insensitive. Not on the list → ignore.
2. **TED task links** in the message (decode `&amp;`, `parseTedRunLink`). None → ignore.
3. For each link:
   1. Read the task (cache by id for the sweep). Unreadable/deleted → skip, log.
   2. **Classify** by the template of the task itself or its parent (cache parents):
      - **allow** (normal row): `beta_site.revision_cycle`, `beta_site.develop`.
      - **block** (no row): any other known template - `mockup.*`, `release.*`, `seo.*`, `gbp.*`, `koc.*`, `content.*`, `blog.*`, `cs.*`, `access.*`, `analytics.*`, `tracking.*`, `onboarding.*`, `basecamp.*`, `business.*`, `beta_site.release_approval`, `beta_site.env`. Keep the lists in one exported constant so they are easy to change.
      - **flag** (row with "Not in a beta task - check before running"): no template on the task or its parent (standalone task), or `beta_site.deliver`, or any template not in either list.
   3. **Resolve the request:** `comment=` → that comment (must exist, must not be `aiGenerated` / automation-marked). Task-only → the latest comment by the chat author (match `authorName`) created at or before the chat message; else the latest people comment before it; else the task description. Store which one was used.
   4. **Client & beta site:** client from task, else parent (`clientName` can be `"[]"`). Beta URL via the existing `resolveClientSite()`; none → skip with reason (or flag "No beta site").
   5. **Row id:** `taskId:commentId` (or `taskId:task` for a description). A link posted again ("still pending") hits the same row - keep a list of the chat message ids that pointed at it.
4. **Answered in TED:** a later chat message by a **non-requester** that links the same task (and same comment, when given) and says completed/done/fixed/updated → row moves to "answered" (still runnable as "Run anyway").
5. Already run: any edit run on that task+comment (memory `JOBS` + `HISTORY_DB.tedSubtaskRuns`) → row is "started" with its job id.

## 5. Design

### 5.1 Depends on: "ask first, then run once" (another session, 12 Nov)
Uncommitted in worktree `.claude/worktrees/ted-ask-first` (branch `worktree-ted-ask-first`, base `595ba26` = bitbucket-main). **Build on top of it once it is committed/merged.** What it does:
- `/api/revision-tracker/run` → `startTedManualRun()` now creates the job with `createEditJob(payload, "checking")`, runs `tedPreflight()` (reads the request against the live site with `tedUnderstand(..., relaxed: true, siteFacts)`), and sets `awaiting-answers` with `job.preQuestions` when something is open; answers via `/api/revision-tracker/answer` → `answerTedPreflight()`; up to `TED_PREFLIGHT_ROUNDS` (3); then `queueEditJob(job)` runs it once.
- `enqueueEditJob()` is now `queueEditJob(createEditJob(payload))`. `TED_RUN_BUSY = ["queued","running","resuming","checking","awaiting-answers"]` - one live run per task.
- Relaxed guardrails for manual runs (`lib/ted/guardrails.js blockedReason(item, {relaxed})`), site facts (`lib/ted/site-facts.js`), page Answer form with typed fields and photo upload.

Consequences for this plan:
- Mark a pending row **started when the job is created** (hook `createEditJob` for `source: "ted-subtask"`), not when it is queued - otherwise it sits in Pending through checking/answers.
- A second row on a task that is checking/awaiting answers gets `dedupe` back from Run; show "A run for this task is waiting for answers" and keep the row.
- **Follow-up context:** `tedPreflight` passes `P.tedFollowupContext`, but `startTedManualRun` never sets it. For a comment that corrects an earlier one ("Incorrect changes for point 1"), set it with `TED_FOLLOWUP.priorContext(task, previousRun, comments, comment)` + previous PR diff (as `startTedCommentRun` does). Small, separate change in `startTedManualRun`.

### 5.2 Existing uncommitted work to reuse (main checkout, branch `feature/revision-pending`)
Built earlier on 12 Nov from **task comments on revision threads** (the wrong source - too much team chatter). Not committed. Files:
- `lib/ted/pending.js` - request rules for task comments (`looksLikeRequest`, `answeredBy`, `requestsFromThread`, `isRevisionParent`, `tedLink`, `requestId`). **Rewrite** for chat messages (§4); keep `plain`, `tedLink`, `requestId`, `isRealTask`.
- `lib/ted/pending-store.js` - Postgres/memory store (`upsert` never undoes a person's action, `list`, `counts`, `setStatus`, `markStarted`, baseline marker). **Keep**; add fields below; drop the baseline marker if unused.
- `migrations/020-ted-requests.sql` - `ted_requests` table. **Adjust before first deploy** (not applied anywhere yet): add `chat_message_ids jsonb`, `chat_author text`, `chat_at timestamptz`, `resolved_from text` (comment|latest-comment|description), `flag text`, `template text`. Renumber if another migration lands first.
- `server.js` block "Pending requests (Run Automation page)" after `tedAutomationRuns()`: `tedPendingStore()`, `tedRunsOnTask()`, `tedPendingIngest()`, `tedPendingSweep()`, `tedPendingOnEvent()`, `tedPendingMarkStarted()`, `tedPendingView()`, `tedPendingSweepInfo()`; routes `GET /api/revision-tracker/pending`, `POST .../pending/status`, `POST .../pending/refresh`; startup timer in `require.main === module`; hook in `enqueueEditJob`; call in `/api/webhook/ted-subtask`. **Replace** the sweep/ingest/event parts with the chat source; keep routes, view, store wiring; move the started-hook to `createEditJob`.
- `public/revision-tracker.html/.js` - "Pending requests" card (tabs Pending / Answered in TED / Run started / Dismissed, search, Check TED now, Run with confirm, Dismiss/Restore). **Keep**; add the flag badge, the chat line ("Jefferson in chat, 9 Nov: 'Please work on these changes…'"), link to the chat (`/v2/dashboard/clients/{id}?tab=chat`), and merge with the ask-first page changes (both edit these files).
- `test-ted-pending.js` - 15 tests for the old rules. **Rewrite** for §4.
- `.claude/launch.json` (git-ignored) has a `g99-pending-check` preview config: port 8797, `LOCAL_SAFE=1` (no automatic sweep), no DB.

Simplest path: start a fresh branch from bitbucket-main **after** ask-first is merged, and carry over these files by hand (`git diff` of the main checkout), rather than rebasing.

### 5.3 Requester list
- Table `ted_requesters (email text primary key, name text, active bool, added_by, added_at)` in a migration; memory fallback; seeded from env `TED_REQUESTERS` ("Name <email>, …") when the table is empty.
- Small editor on the Revision Tracker page (add / remove / pause), `GET/POST /api/revision-tracker/requesters`.
- Adding someone takes effect on the next sweep (it re-reads the window).

### 5.4 Finding messages
- **Sweep** every `TED_PENDING_SWEEP_MIN` (default 60): `GET /api/clients` (1 call) → clients `In Onboarding`, not `isTest` → `GET /api/clients/{id}/campfire` per client (~166 calls) → only messages in the window, by requesters, with links → resolve links (task, parent, comments: cache per sweep). Pace `TED_PENDING_GAP_MS` (1200). Expect ~5-8 minutes per sweep; stop on a rate-limit error and try next time.
- **Webhook** (real time): ask whoever manages TED webhooks to send `CAMPFIRE_MESSAGE_POSTED` (and UPDATED/DELETED) to the tool - reuse `/api/webhook/ted-subtask` (its secret check) or add `/api/webhook/ted-chat`. Payload shape unknown: log the first one (`TED_WEBHOOK_EVENTS_SEEN`) and read `clientId`/message id from it; then read that client's campfire once. A requester check on `authorEmail`/`authorName` in the payload avoids any TED call for other people.
- "Check TED now" button = one sweep (not if one ran in the last 2 minutes).

### 5.5 Page
Row: client, the chat line (who, when, words), the resolved request text (clamped, Show more), pictures count, flag badge, links (TED comment, chat), actions. Tabs and counts as today. Run → existing `/api/revision-tracker/run` with the resolved link → ask-first takes over (questions show under Runs).

## 6. Edge cases (and what to do)

1. Team members also post links ("please check here") → requester list handles it.
2. A requester's link to a non-beta task (SEO, QA, mockup) → blocked by template; mockup links occasionally carry beta notes → they are missed by design; a person can paste the link manually.
3. Standalone task (no parent) → flagged row.
4. Task-only link whose latest comment is a team reply → use the requester's latest comment, not just the latest.
5. Link to a comment that only corrects an earlier one → needs follow-up context (§5.1).
6. Same link posted again → same row (dedupe on task+comment); keep all chat message ids.
7. Several links in one message → one row each.
8. Requester renamed in TED → match on email.
9. Requester writes the change in the chat with no link → ignored (v1).
10. Comment or chat message deleted/edited → on the next sweep: deleted → mark row "gone" (hide from Pending); edited → update text if not started.
11. Client with no beta site / name not mapping to a site (`resolveClientSite` fails) → skip with reason; show in a small "skipped" count for debugging.
12. Live-site requests ("on the live website") inside a beta task → still a beta-site run; flag rows whose text mentions the live site ("Mentions the live site - check").
13. Content only in Figma / Google Docs / another TED comment → flag "Links to Figma/Docs"; the run cannot read them.
14. A task already checking/awaiting answers → Run returns dedupe; keep the row.
15. Comment by a requester flagged `aiGenerated` (written with TED's AI helper) → today excluded; watch for it (none seen in 30 days).
16. Rate limit hit mid-sweep → stop, keep what was stored, retry next sweep.
17. First sweep after deploy → only the window (14 days) - older unanswered requests are not listed.

## 7. Steps (each ends green)

1. **Wait for / merge ask-first.** Branch from bitbucket-main after it lands. Carry over §5.2 files.
2. **Rules module** `lib/ted/pending.js` for chat (§4): pure functions - `requesterMatch`, `linksIn(messageHtml)`, `classifyTemplate(task, parent)`, `resolveRequest(task, comments, link, chatMessage)`, `answeredInChat(row, laterMessages, requesters)`. Tests with the real Fresh Faces chat (client 1507, 21 messages - save a trimmed fixture) and the 92810 comments.
3. **Store + migration** (§5.2 adjustments) + requester table (§5.3). Memory-store tests.
4. **Sweep + webhook** in server.js (§5.4), started-hook on `createEditJob`, follow-up context in `startTedManualRun`.
5. **Page**: card updates + requester editor; merge with ask-first page changes.
6. **Check locally** with the `g99-pending-check` preview: "Check TED now" (read-only) → Fresh Faces 92810:63927 pending, its earlier links answered; counts by client look sane; run nothing.
7. **Full test suite**: `node run-tests.js`; on this Windows machine 45 suites already fail or print no summary on bitbucket-main - compare the list against that baseline, not against zero.

## 8. Config

| Env | Default | Meaning |
|---|---|---|
| `TED_PENDING_SWEEP_MIN` | 60 | minutes between sweeps; 0 turns sweep and webhook capture off |
| `TED_PENDING_GAP_MS` | 1200 | wait between TED calls |
| `TED_PENDING_DAYS` | 14 | chat messages older than this are ignored |
| `TED_PENDING_BOOT_DELAY_MS` | 120000 | first sweep after start |
| `TED_REQUESTERS` | (empty) | seed for the requester list |
| `LOCAL_SAFE=1` | - | a local server never sweeps by itself |

## 9. Open questions for the user

- Final requester list (names + emails).
- Who should get TED to send `CAMPFIRE_MESSAGE_*` webhooks (and to which URL)?
- Later: include requests typed in the chat without a link? Include mockup links that mention the beta site?

## 10. Unrelated, but in flight

- `fix/ted-retry-status` (commit `f14145a`, not pushed): Run Automation status counts a confirmed retry and "already in place" as done (TED 91736, Solara: showed 0 of 2 though both changes were on beta). Needs a PR.
