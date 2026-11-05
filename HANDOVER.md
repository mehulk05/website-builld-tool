# Handover — TED beta-site revisions: "result" tests and fixes

Branch: `fix/ted-text-swap-honest` (Bitbucket `growth99_plus/website-builld-tool`), PR into `main`.
Owner until 5 Nov 2026: Yashwant. Nothing on this branch is live until the PR is merged and deployed.

## 1. Why this work exists

TED 95015 (Beauty Co, 3 Nov 2026): Jefferson asked for 4 small changes. Two runs replaced only part of the
footer's Lorem text and still told him **"Completed"**. Causes: the old text was cut at 400 characters, "replace
that whole content" was done on the first 5 words only, and the checks only asked "is the old text gone and the
new text there?" — never "is anything left beside it?".

The bigger lesson: the existing test bank (`test-bank/run.js`, 310 labelled real requests) only grades how the tool
**understands** a request. Nothing ever checked whether the **site ended up right**, or whether the tool told the
truth. Goal set by the user: the tool must handle every kind of website change we get — not only the kinds that
already appeared in TED — reliably, and never claim "done" when it is not.

## 2. The new "result" test stage (the main tool for continuing)

`test-bank/edit-run.js` runs a real request through the **real** edit pipeline (understand → swaps → plan → write
→ checks) on a **local copy of a real site**, then checks the files. Nothing is pushed: `EDIT_LOCAL_REPO` stops the
run after the files are written, and every key that reaches TED, GitHub or a database is blanked before
`server.js` loads.

```bash
node test-bank/edit-run.js --site <git checkout of a GitOps site> [--case id1,id2]
```

Verdicts per case:

| Verdict | Meaning |
|---|---|
| PASS | files right, tool said done |
| HONEST-MISS | files not right, tool said so (acceptable for now) |
| **FALSE-DONE** | tool said done, files wrong — the worst; fix first |
| FALSE-MISS | files right, tool said not done |

Results: `test-bank/results/edit-<time>/` (git-ignored) — `report.md`, one JSON per case (items, result, diff).

**Getting a site copy** (the Beauty Co beta repo `G99agency/btyco.com`, branch `beta`): personal GitHub tokens
cannot see G99agency repos; read through the live tool's `/api/gh-get` (needs `ADMIN_PASSWORD` from `.env`):
fetch `/git/ref/heads/beta`, then `/git/trees/<sha>?recursive=1`, then each `/git/blobs/<sha>` under
`resources/`, write them to a folder, then `git init`, `git config core.longpaths true`, commit everything as the
base. (About 1,740 files; a 30-line script did it in a few minutes.) Claude runs locally on the CLI login
(`CLAUDE_USE_AMBIENT=1`, set by the runner). One case takes 15–300 s; run cases one site copy at a time.

**Case files**: `test-bank/edit-cases/*.json`. Each case: `id`, `type` (catalog code), `request` (written like the
real person wrote it), optional `setup` (raw find/replace applied before the run), `expect` (checks), `onlyFiles`,
`expectPerson` (the right answer is "a person must do this").
Checks available in `expect`: `has`, `lacks`, `block` (a whole text block reads exactly this; `count` copies),
`rawHas`, `rawMatch` (markup), `order`, `menuOrder`, `once`, `buttons` (label + url for every matching button, file
or `"all"`), `menuTarget`.

## 3. Status — 28 cases on the Beauty Co site

All new cases use the prodteam copy.

Three new site-wide cases are ready in `test-bank/edit-cases/prodteam-site-wide.json` (31 service-page hero
photos, one departed team member on two pages, and one service-page removal request). They have not run through
`edit-run.js`: its Claude dependency is unavailable on the free plan. The existing 27 PASS / 1 HONEST-MISS
result below is unchanged. The service-page deletion case expects a handoff to an engineer under the tool's
existing page-deletion rule. Run these three cases on the prodteam copy after Claude is available, then test
live on prodteam through TED sub-tasks under the revision-cycle parent after merge.

| Group | Cases | Result |
|---|---|---|
| Text (`btyco-text*.json`) | 15 | 14 PASS, 1 HONEST-MISS (remove a topic site-wide) |
| Lists / FAQ / menu / order (`btyco-lists.json`) | 6 | 6 PASS |
| Links / buttons (`btyco-links.json`) | 7 | 7 PASS |

On `main` (before this branch) the two TED 95015 footer cases are **FALSE-DONE** — the runner reproduces the bug.
The AI does not answer the same way every time: a case that passes once can fail on the next run. The fixes below
were each confirmed with two passing runs in a row where a case had been unstable. Re-run the whole set after
any change.

## 4. What changed (all on this branch)

| Problem found | Fix | Where |
|---|---|---|
| Old/new text cut at 400 chars | kept to 4000; longer pairs dropped, never cut | `lib/ted/understand.js` |
| "Replace that whole content" done on 5 words | `whole` flag; swap widens to the whole ::doc field | `understand.js`, `server.js` (applyTextSwaps, `fieldSpan`) |
| False "Completed" with Lorem left | placeholder check in diff and browser checks | `lib/ted/placeholder.js`, `server.js` (verifyWork), `lib/browser/verify.js` |
| Evidence named words that stay | names the part that really went | `lib/browser/verify.js` (`dropped`) |
| "Logo or business name changed" false flag | judged by the sender's words, not the AI's "near the logo" | `lib/ted/guardrails.js` |
| 'replace "monthly draft"' refused as "set page to draft"; FAQ "terms and conditions" refused as legal | quoted site words are not instructions; legal words judged by the sender's words only | `lib/ted/guardrails.js` |
| Desktop/tablet/phone copies: 1 of 3 changed | copies of a text (and of a button's link) change together unless the request names a screen | `lib/ted/copies.js`, `server.js` write loop |
| "Underline and link" — link only | `LINK WORDS … UNDERLINE`; check fails a missing underline | `gitops-links.js`, `server.js` |
| LINK WORDS on the wrong element | falls back to the one element that holds the words | `gitops-links.js` |
| Button linked only via `__dynamic__` read as "no link" | dynamic link keys are read | `gitops-links.js` (collectLinks) |
| Quote with a typo ("intial") → "not on the page" | one close match is used, and the reply says so | `lib/ted/near-text.js`, `server.js` |
| Removal reported "could not change" though the words were gone | re-judged from the page before replying | `server.js` (after verification) |
| Text changed under the wrong heading, said done | "under <HEADING>" checked; not written, retried once with the heading named | `lib/ted/section-place.js`, `server.js` |
| Order of lines inside one block: "nothing to move" | ::layout refusal retried in ::doc; convention line | `server.js` |
| Delete one FAQ (question + answer) refused | ::doc refusal retried in ::layout; `REMOVE <accordion> ITEM <n> CONTAINING "<question>"` | `server.js`, `gitops-layout.js` |
| Add a button → fake html button / unchanged copy | `DUPLICATE <button> … TEXT "…" LINK <url>`; convention line | `gitops-layout.js`, `server.js` (GITOPS_CONVENTIONS) |
| Site-wide relink: planner gave up on 90+ files | site-wide link items get only `resources/site.json::links` | `server.js` (tedItemFiles) |
| Menu "open in new tab" impossible | menu view has a `tab` marker ("new tab" / "same tab") | `gitops-json.js` (menuView / applyMenu) |
| Planner edited raw `menus.json` (order unchanged) | a raw .json with a ::doc view is edited through the view | `server.js` (applyPlan) |
| Service banners bound to WordPress featured images were invisible to the image view | expose the binding and support `IMAGE <ref> REMOVE`; clear the featured image source | `gitops-images.js`, `server.js`, `lib/ted/understand.js` |

Unit tests added: `test-ted-95015.js` (30+ checks), plus new cases in `test-links.js`, `test-layout.js`.
All related suites pass (`test-ted-*.js`, `test-links.js`, `test-layout.js`, `test-menus.js`, `test-swap-scope.js`,
`test-live-test-fixes.js`, `test-style-and-checks.js`, `test-bank-score.js`, …).
`test-browser-verify.js` is flaky on `main` too (screen order in a message), not caused by this branch.

**Line endings:** the repo stores these files with LF but this Windows checkout may hold CRLF. Before every commit:
`git -c core.autocrlf=false diff --cached --stat HEAD` must show only the real change; convert with `sed -i 's/\r$//'`.

## 5. Known gaps / next steps

1. **Merge this PR**, deploy, then re-run TED 95015's footer request live on Beauty Co beta (via a TED sub-task
   under the revision-cycle parent) and check WordPress.
2. **Remove a topic site-wide** ("remove IV Hydration everywhere"): honest miss — pages left unfinished. Needs a
   site-wide removal path (like `site.json::links` for links). Case `remove-topic-site-wide`.
3. **Next groups from the catalog** (in this order): D layout (left-align long paragraphs site-wide, even out
   cards, mobile-only moves), E style (rounded photos, colour rules site-wide, highlight a column), B6 tables (edit
   a table column), A8 breadcrumbs (on Beauty Co the breadcrumb is the page title — pick a site where it is text),
   F photos (Adobe Stock "File #" is a person's job today).
   Method each time: write cases from real requests → run → fix what fails → re-run twice → commit.
4. **Use the Basecamp tasks below** to write more cases. Each to-do is a client's real change list. For each:
   read it with the Basecamp MCP (`get_todo` + `list_comments`), sort each request into the catalog type
   (A–G below), and add the new shapes as cases. A real site copy is needed per client — for a client other than
   Beauty Co, fetch its repo as in section 2 (`resources/site.json` must exist: GitOps sites only).
5. **Change catalog** (types A–G, real examples, tested or not) is in the owner's local folder
   `Yashwant-Work/01-TED-Revisions/Change-Catalog.md` (not in git). Summary: A text, B lists/FAQ/tables/order,
   C links/buttons, D sections/layout, E style, F photos, G not for the tool (quiz forms with logic, full
   redesigns, slider behaviour, text inside images, Loom videos).
6. Lessons learned while building cases: people rarely quote the old text — they point with a screenshot or a
   section name and give new text; new text is often 200–550 characters; one message holds 10–25 changes; "ALL",
   "GLOBAL", "throughout the site" are common; follow-ups say "still not fixed", "revert all…".

## 6. Basecamp tasks to work through next (BetaSite revisions)

Client number, then to-do links. Read them with the Basecamp MCP; turn each request into a case.

**1125**
- https://3.basecamp.com/4023059/buckets/32272766/todos/9336114398
- https://3.basecamp.com/4023059/buckets/32272766/todos/9365070453

**474**
- https://3.basecamp.com/4023059/buckets/30535143/todos/9526223102
- https://3.basecamp.com/4023059/buckets/30535143/todos/9427948204
- https://3.basecamp.com/4023059/buckets/30535143/todos/9396919667

**980**
- https://3.basecamp.com/4023059/buckets/37276838/todos/9589578158
- https://3.basecamp.com/4023059/buckets/37276838/todos/9745597608
- https://3.basecamp.com/4023059/buckets/37276838/todos/9995264190

**1596**
- https://3.basecamp.com/4023059/buckets/44648126/todos/9438246406

**1690**
- https://3.basecamp.com/4023059/buckets/44835980/todos/9485118918
- https://3.basecamp.com/4023059/buckets/44835980/todos/9452058337

**432**
- https://3.basecamp.com/4023059/buckets/29093072/todos/9787860046
- https://3.basecamp.com/4023059/buckets/29093072/todos/9710111911

**1728**
- https://3.basecamp.com/4023059/buckets/45824553/todos/9749539474
- https://3.basecamp.com/4023059/buckets/45824553/todos/9777666573

Already read: Hormone Therapy of Orlando (1791) — https://3.basecamp.com/4023059/buckets/47261787/todos/10241638013
(~100 requests; source of most cases above).

## 7. Rules the team follows

- Propose what will be built and wait for "go ahead" before building.
- Never post tool messages in TED under a person's name; the tool posts as AI Agent.
- Client sites: revisions go to the `beta` branch only. Merging to `main` of this tool is a person's click.
- prodteam.gogroth.com is a shared sandbox (a Beauty Co copy); btyco.gogroth.com is the real Beauty Co beta.
