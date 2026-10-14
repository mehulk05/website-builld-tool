# Beta-site Revision Status

Checked against **Bitbucket main @ `3698b3b`** (PR #109) on **2026-10-12**. Live = buildtool.gogroth.com.
Shared in the repo so everyone working on beta-site revisions can keep it current — update the table (and the "Checked against" line) in the same PR as the change.

**Confidence:** High = tested on real client sites, no open false alarms · Medium = works, known misses or tested on 1–2 sites · Low = built, barely tested.

**Entry points:** (1) TED subtask under *Implement client beta site revision cycle*, Assign to AI · (2) Email · (3) Studio edit screen · (4) TED content-review link.
**AI:** TED runs — Kimi K3 reads the request + screenshots into a checklist, Kimi K3 plans and writes each change → Claude → Gemini. Email / Studio — Claude → Gemini (Gemini first when screenshots are attached).
**Where:** GitOps sites — edits the repo's page JSON on the **beta** branch, merged and deployed by g99-control.

## What the tool can change

| Change type | Example request | How it's done | Where it works | Confidence | AI (model → fallback) | Entry points | Live? | Known limits |
|---|---|---|---|---|---|---|---|---|
| Text / wording | "Change FAQ to Frequently Asked Questions" | Swaps the words in the page JSON, found through tags and `&amp;`; a Page Title widget changes the WordPress page title; kept inside the section named | Pages, services, posts, header/footer, shared blocks | Medium — Mercer 86140 (4 of 5 wrongly "not found") fixed; "Already in place" reported | Kimi K3 → Claude → Gemini | All 4 | ✅ #91 #74 | Very long rewrites = content team |
| Links | "Route all Book Now buttons to the booking link" | ::links view: LINK / UNLINK / TAB / LINK WORDS / RELINK commands, checked before applied | One page or the whole site (buttons, images, cards, menus) | Medium | Kimi K3 → Claude → Gemini | All 4 | ✅ #30 | — |
| Pictures | "Use the same photos as the West Des Moines page" | ::images view: USE / SWAP / POSITION; attached photos published to the media library (WebP, named, alt text) | Image widgets, backgrounds, image boxes, sliders, galleries | Low-Medium — few real runs seen | Kimi K3 (sees images) → Claude → Gemini | TED, email (attachments), Studio | ✅ #30 | Retouching a photo = design team |
| Menu | "Move Facials under Skin" | Edits the menu file (move, add, remove items) | Header / mobile menus | Medium — TED 86154 | Kimi K3 → Claude → Gemini | All 4 | ✅ #78 | — |
| Styles | "Make the header text bigger" | Elementor Style settings (::style); if the request clashes with a shared setting, it reports the facts instead of forcing it | Widgets, header, flip boxes | Medium — flip-box TED 87302 (Adarsh) | Kimi K3 → Claude → Gemini | All 4 | ✅ #78 #106 | Never inline `<span style>` |
| Sections / structure | "Remove the team section on this page" | MOVE / REMOVE / DUPLICATE; accordion, tab and carousel items kept paired; REMOVE must name what it contains | Any page element | Medium | Kimi K3 → Claude → Gemini | All 4 | ✅ #30 | Widgets already out of step → person |
| Phone / tablet only | "On mobile, hide the banner" | Change applied only to the named device; checked on that device | Any element | Medium | Kimi K3 → Claude → Gemini | All 4 | ✅ #77 | — |
| Shared blocks | "Change the CTA at the bottom of every page" | Edits the embedded template (CTA, logo strip, form, popups) only when meant everywhere | Templates embedded in pages | Medium | Kimi K3 → Claude → Gemini | All 4 | ✅ #30 | — |
| Head tags | "Add the Google verification code" | Site-wide `<head>` edit | Whole site | Medium | Kimi K3 → Claude → Gemini | All 4 | ✅ #92 #93 | — |
| Footer copyright / exact footer text | "Update the footer year and text" | Exact replacement, dynamic year handled | Footer | Medium | Kimi K3 → Claude → Gemini | All 4 | ✅ #95 | — |
| Not done by the tool | Retouch a photo, write new copy, video, non-website work, open questions | Routed to a person (design / content / engineer) or asked in TED | — | High (by design) | — | TED | ✅ | — |

## How every revision is checked (all types)

| Safety step | What it does | Live? |
|---|---|---|
| Wrong-site guard | Stops if TED's beta site isn't the site the repo deploys | ✅ |
| Commit gate | A change that would break the page (lost ids, empty section, missing image…) is put back, with the reason | ✅ #30 |
| Verify on beta | Real browser at desktop / tablet / mobile (Site Inspector) + screenshot in the TED reply | ✅ #77 |
| Verify against live pages | Confirms the edit on the live beta page before saying "done" | ✅ #104 |
| Approved pages protected | Pages approved in TED are skipped | ✅ #109 |
| Undo | Undo link in the TED reply; merges cleanly even if the page was edited again since | ✅ #30 |
| Replies as "AI Agent" | Every tool comment in TED is posted as the AI Agent, never under a person's name | ✅ #76 |

## Follow-up comments (implementation ready; live test pending)

### Follow-up comments on the same revision sub-task

A small tweak after a run ("can we make the heading bold?") is asked as a comment on the same revision sub-task. No `@AI Agent` tag is needed; a comment with the tag can still be handled. The code is on a test branch and limited to TED client 2264 (Beauty Co); a TED end-to-end run awaits deployment.

| Part | How it works | Source of the data |
|---|---|---|
| Trigger | Each new human comment on an eligible sub-task is checked for an actionable website revision request, with or without `@AI Agent`. Comments without a revision request and the tool's own comments are ignored; neither starts a job | "comment added" webhook |
| Scope | Only AI-assigned sub-tasks under a beta-site revision-cycle task for TED client 2264 (Beauty Co). Other clients keep their existing sub-task behavior; their comments do not start follow-up jobs | Verified TED client ID on task and parent, plus parent / Assign-to-AI checks |
| What it acts on | The new comment's revision request only; the original request is never redone | The comment |
| Context it reads | Original description; what the last run did (items, results, pages, new-page link, PR); other people's comments since | Sub-task description, the job record in the tool's database (kept across deploys), TED comments |
| Finding "the heading" | Given the pages and element ids the last run changed, so "the heading / that button" points at them | The last run's PR diff in the client repo |
| Unclear target | Asks in the thread which one; makes no change | — |
| Run | Same pipeline: PR → beta deploy → live check → reply in the thread, with its own Undo (undoes only the follow-up) | — |
| While busy | A follow-up request during a running job gets "still working on the previous request"; no second run | — |
| Tests + E2E | Local tests pass. After the PR is merged and deployed, comment "make the heading bold" on the Beauty Co Membership Plans 2 sub-task without a tag | TED client 2264, revision task 62711, sub-task 88350; GitHub PR #331 |

Notes:
- No mention is needed in TED. The tool's replies are *labelled* AI Agent; the commenter does not need to select a TED user.
- TED's "comment added" message carries a comment ID; the tool reads its text from TED.
