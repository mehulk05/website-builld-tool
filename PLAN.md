# Plan: Embodied build audit fixes  (started 2026-10-19)

Goal: a restyle ship produces the team's standard Elementor site (as on chooseoptimizewellness) — native widgets, Theme Builder header/footer, Site Kit globals, WP menus, Media Library media, real form and links — verified on Embodied's beta site with the audit's own checks. Audit #32 skipped.

Key finding: the g99-control GitOps plugin already imports Theme Builder templates + conditions + Site Kit (`resources/elementor-kit.zip`), media as attachments (`resources/media/*.json`, `media:<ref>` refs), menus (`resources/menus.json`), CPTs (`resources/cpt/`), Rank Math settings. So most work is build-tool generation, not plugin work.

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1a | TED: GET /api/clients/{id}/g99-form | ted backend: ClientController.java, new ProductServiceFormLookup.java (uses productServiceJdbcTemplate) | 🔄 in progress | #25. deal → onboarding_drafts.business_id → questionnaire (tenant_id=business, is_contact_form, not deleted; exactly 1 per tenant, checked 2,217). Returns {businessId, formId, embedHtml}. Embodied: 10919 / 22626 — code + 6 unit tests pass (ClientG99FormServiceTest); real-DB check pending |
| 1b | Build tool: fake form → Growth99 iframe | server.js (runRestyleShip, TED call), lib/gitops/elementor-agent/RULES.md, lint.js | ✅ done | Swap `<form>` for form-tracking.js + iframe (bid/fid base64); lint rejects `<form>` without action; no form found → warn, don't ship fake — restylePrep.replaceFakeForms; test-site-standard 15/15 |
| 2 | Media → Media Library attachments | server.js (restyleShipPackageMedia ~10600), lib/gitops/compile.js | ✅ done | #27 #28 #26: write resources/media/<ref>.json, widgets use `media:<ref>` ids → srcset; drop `/_blob/` refs — attachMediaIds: 12/12 images on Embodied home get media ids; /_blob/ img removed |
| 3 | Videos from TED zip into Media Library | server.js (restyleShipPackageMedia, "videos not uploaded"), RULES.md | ✅ done | #14: upload mp4 from the TED design zip as attachments; Video widget, not `<video>` — package.fetchVideos + restyleShipVideos (90 MB cap); RULES video widget |
| 4 | Site Kit: brand colors + fonts | new lib/gitops/kitBuilder.js, server.js | ✅ done | #15 #16: kit settings from the design's CSS vars; no @import; button styles — buildKit → active kit elementor.json; Embodied: teal/ember/ink, 17 custom colours, 33 presets |
| 5 | Widgets reference globals, no page CSS | RULES.md, lint.js, autofix.js | ✅ done | #17 #18: `__globals__` on typography/color; lint caps page custom_css; no CSS in html widgets — linkGlobals: 220 colours/102 typography on home; @import stripped; no CSS copy on Pro |
| 6 | Header/Footer Theme Builder templates | kitBuilder.js (elementor-kit.zip templates + conditions), elementor-agent/index.js | ✅ done | #1 #2: agent converts header/footer once, Entire Site condition; sticky header (#11); dynamic logo/title/year (#12) — CHROME.md (restyle only) + saveChrome + finishChrome (sticky, Site Logo, dynamic year) |
| 7 | Pages on Default template, not Canvas | lib/gitops/compile.js / push-wordpress page meta | ✅ done | #3: only after #6 (else pages lose header) — Default template + hide_title on pages moved to the templates |
| 8 | WordPress menus from the design nav | server.js → resources/menus.json, RULES.md | ✅ done | #20 #9 #23: Main + Footer menu; Nav Menu widget; no `href="#"` — menuFromHeader → menus.json via applyChrome; link map + index.html#x fix |
| 9 | Mobile menu popup | kitBuilder.js (popup template) | ✅ done | #6: Nav Menu popup opened from header icon — popup g99-mobile-menu (wp_post_id 990901, mapped by the plugin) + header menu icon |
| 10 | Native Tabs/Accordion/Carousel, no page scripts | RULES.md, lint.js, sectionFallback.js | ✅ done | #8 #10 #19: the "choose what feels closest" tabs; script-built content kept; remaining JS → Custom Code — RULES: read scripts, nested tabs/accordion; lint title/panel count; build-check warnings |
| 11 | Saved sections via Template widget | kitBuilder.js, elementor-agent/index.js | ✅ done | #7: CTA, page-title banner reused across pages — savedSections → container templates + Template widget (template_id mapped) |
| 12 | Blog: single, archive, search, 404 | kitBuilder.js templates | ✅ done | #4: styled from the kit; Blogs page with Posts widget — single/archive/search/404 templates + Blog page (only when missing) |
| 13 | Service pages + Contact page, fix links | server.js (services flow), resources/cpt, lib/gitops/dead-links.js | 🔄 in progress | #21 #22 #24: CPT entries per service; dead-link gate blocks ship links to 404 — contact/couples copy check fixed (entities, sticky bar); dead links reported; CPT blocked on WP Portfolio (row 15) |
| 14 | Markup/SEO basics | RULES.md, lint.js, resources/site.json | ✅ done | #30 #31: one title, one H1; blogname, site icon, logo. Rank Math meta (#34) after infra #15 — <title>/<meta> out of html widgets; one-H1 warning; blogname + custom_logo |
| 15 | INFRA: standard plugin stack + clean defaults | site provisioning (infra) | ⏳ pending | #35 #33 #36: Rank Math, Smart Custom 404, Permalink Manager, SVG Support, Enable Media Replace, Mega Menu Pro, WP Portfolio; remove Hello world/themes; g99-control 1.10.3 rollout (pink menu) |
| 16 | Re-ship Embodied, re-run audit checks | local wbt-sections → embodied beta | ⏳ pending | Verify each row on live site + Elementor data; screenshot |

## Archive

### Build Tool revamp — plan and state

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
