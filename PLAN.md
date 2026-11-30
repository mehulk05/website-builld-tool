# Plan: Ship gate — verify every ship, repair automatically, never done while broken  (started 2026-11-30)

Goal: after any ship to a client WordPress (TED task, manual run, retry), TED and the build tool only call it done when the live beta passes the gate at 375/768/1440; blockers go back to Claude for a scoped repair (max 3 rounds), else the job ends "Needs attention". Every result is stored per job for the later dashboard. Nothing ships worse than before.

Safety rules: every check starts in warn mode (GATE_MODE per check, env); "can't check" (no browser, no live URL, no design) is a warning, never a block; a merged PR is live, so repairs go on top (no rollback); regression tests must pass before each step lands.

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Gate module: run all checks on a shipped page set | lib/qa/ship-gate.js (new) | ⏳ pending | deploy result, header/footer links vs before, fits 375/768/1440 (lib/qa/responsive), new page not top-level, design match where a design exists (lib/qa/design-match), phone/form/pictures; returns checks + blockers + warnings + evidence |
| 2 | Regression suite from real failures | test-ship-gate.js (new), test-bank fixtures | ⏳ pending | must FAIL: Aivi Nov 30 header (no About/Contact/Shop, Rejuran top-level, BOOK 428px@375), Magnolia lost Services dropdown, menu-name deploy reject; must PASS: Aivi today |
| 3 | Run the gate before "done" on every ship path | server.js runRestyleShip (~12748), finishPageShip (~11978), runJob gitops (~16073), services (~20344), header-repair (~12154), edit/restore (~18560) | ⏳ pending | one helper gateAfterShip(job); done set only after gate + header repair; job.gate saved |
| 4 | Deploy honesty | server.js awaitRevisionDeploy (~27615), ~31534 | ⏳ pending | rejected deploy fails the job everywhere; deployUnconfirmed/noChanges = gate "can't verify" warning |
| 5 | Header menus: keep every menu, all nav-menu widgets | lib/oneshot/chrome.js, lib/gitops/headerRepair.js | ⏳ pending | design with 2+ nav menus → one menu each (9001, 9002…); never drop a menu the site/repo has; existing slugs kept (keepExistingMenuSlugs, PR #331) |
| 6 | New pages never top-level | lib/gitops/menu-add.js (~26-35) | ⏳ pending | no Services/Treatments parent → not added to the header menu, reported instead of pid=0 |
| 7 | Gate report on the job page + TED comment | server.js job view + tedShipCallback (~12064) | ⏳ pending | per-check result, evidence, screenshots, repair rounds, overrides with reason |
| 8 | Store gate results for the dashboard | build tool DB (gate_results), lib/qa/ship-gate.js | ⏳ pending | site, job, page, check, result, evidence, round, override; dashboard itself is later |
| 9 | Repair loop: blockers → Claude, re-ship, re-gate | server.js (new repairAfterGate), lib/gitops/elementor-agent repair brief pattern | ⏳ pending | brief = measured findings scoped to the failing element/template; max 3 rounds; then status "needs-attention" |
| 10 | Pre-ship check on a real WordPress | lib/gitops/sandbox (tedtest 1534) | ⏳ pending | behind a flag; render on sandbox before promoting to the client beta |
| 11 | HTML allowlist in the Elementor agent | lib/gitops/elementor-agent (lint), sectionFallback.js | ⏳ pending | html only for form embed + tables; html nav → repair turn to rebuild natively; report nativeShare |
| 12 | Switch checks warn → block | env GATE_MODE_* | ⏳ pending | per check, only after warn data shows few false alarms |
| 13 | Aivi leftovers from the report | aiviaesthetics repo (beta) | ⏳ pending | About breadcrumb; 16 old service pages' html nav → shared header; Home treatments @768 to verify |

## Archive

### Plan: Embodied fix verification — close what is left  (started 2026-10-21)

Goal: every non-infra item in "Embodied Fix Verification" (21 Oct) passes on the live beta after one redesign + ship run; infra items (plugins, redirects apply, launch) stay as they are.

Method: acceptance check first for each item (fails today), then fix + unit test, then one full local run on Embodied and the acceptance test live.

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | SEO from the right client (#37) | server.js (ship answers), lib/gitops/compile.js (seoDoc) | ⏳ pending | Ship falls back to onboarding.json (NUVO); default text says "medical aesthetics" |
| 2 | Placeholder pages for menu URLs (#22) | lib/gitops/restylePrep.js, compile.js | ⏳ pending | Each missing live-menu URL gets a page: banner, coming soon, CTA |
| 3 | Menu items as page items (#20) | restylePrep menu, plugin menus.json format | ⏳ pending | Check plugin support first; footer services as their own menu |
| 4 | Saved CTA band + page-title banner (#7, #12) | lib/gitops/siteStandard.js (savedSections) | ⏳ pending | Template widget on every page; title via Post Title dynamic tag; delete template 240 |
| 5 | Media clean-up + alt text (#29, #14) | lib/artifact/media.js, plugin | ⏳ pending | Delete unused attachments if plugin allows; else list for infra |
| 6 | Videos smaller (#14) | lib/artifact/media.js (ffmpeg) | ⏳ pending | Target ~6–8 MB each |
| 7 | Site Kit presets named by role (#15) | lib/gitops/siteStandard.js (buildKit) | ⏳ pending | ~30 unique presets, named colours |
| 8 | Readable classes, kit CSS on globals (#13) | lib/gitops/elementorPolish.js, siteStandard.js | ⏳ pending | Widget controls where possible |
| 9 | Ticker as a native widget (#8) | lib/gitops/elementorPolish.js | ⏳ pending | Icon List marquee |
| 10 | Brand Guide private, drafts/Hello world gone (#32, #33) | restyle ship page list, plugin | ⏳ pending | Content-level only; theme/comment settings = infra |
| 11 | Redirects list for renamed URLs (#38) | restylePrep | ⏳ pending | Applied by plugin = infra |
| 12 | Acceptance checks for all of the above | lib/qa/audit-acceptance.js | ⏳ pending | |
| 13 | Full Embodied run + live acceptance | local run | ⏳ pending | |

(archived 2026-11-30)


### Plan: Embodied audit — close the build-tool gaps  (started 2026-10-20) — finished 2026-10-20

Goal: every build-tool issue in the Embodied audit passes an automated acceptance test on the live beta (one check per issue, from the audit's "Correct build" line); infra items (#33, #34, #35, #36) and #32 left out by decision.

Method: tester first (acceptance test that fails today), then developer (fix + unit test on Embodied's real pages), then tester again (rerun redesign + ship locally, acceptance test on the live site). Nothing is "done" until its acceptance check passes live.

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 0 | Acceptance test: one check per audit issue | test-audit-acceptance.js (from scratchpad audit_evidence.js) | ✅ done | Pass/fail per issue, infra marked skip. Expected today: 13 fail — test-audit-acceptance.js; 18/12 before → 30 pass, 0 fail (PR 15) |
| 1 | Menu = live site's menu, real URLs, no "#" | lib/gitops/restylePrep.js (menuFromLive), server.js (runRestyleShip), lib/oneshot/chrome.js | ✅ done | Labels, order, URLs from the live site's header; missing pages listed "still to build". Check: 0 "#" in header/popup — live menu, 16 items, 0 '#' (#23) |
| 2 | Page slugs = live-site URLs | server.js (restyle ship page list), lib/gitops/compile.js (resource slug), restylePrep.linkMap | ✅ done | /services → /our-services, master class → /embodied-intimacy-master-class, etc. Same git_id, so pages update in place. Fixes #24 (title from the live page) — 4 pages at live URLs, links keep their meaning (#24, #22) |
| 3 | Saved sections: CTA-type blocks as templates | lib/gitops/siteStandard.js (savedSections) | ✅ done | #7. Same design + near-same wording (≥70% words) → one template, one wording (home's); larger differences stay on the page — sticky bar in the footer template; no block copied across pages (#7) |
| 4 | Page-title banner as a dynamic template | siteStandard.js | ❌ dropped | #7/#12. Template with post title / featured image dynamic tags, placed by Template widget where pages share the banner design — exact copies keep each page's approved hero copy; a dynamic title would replace it |
| 5 | Logo, Site Logo widget, favicon | siteStandard.finishChrome, server.js (media from zip logo.png) | ✅ done | #12, #31. Upload the zip's logo, set custom_logo + site_icon, Site Logo widget in the header — Site Logo widget, site logo + icon (#12, #31) |
| 6 | Compress videos before upload | server.js (restyleShipVideos, ffmpeg) | ✅ done | #14. H.264 ~1.5 Mbps + poster frame; replace older copies — ffmpeg 37.6→17.3 MB, poster, real aspect ratio (#14) |
| 7 | Inline styles out of Text Editor widgets | lib/gitops/elementor-agent/autofix.js | ✅ done | #13. Move style= to widget settings or drop what the kit covers. Check: 0 inline styles (Brand Guide samples excepted) — 0 inline styles (#13) |
| 8 | Remaining colours and fonts on globals | siteStandard.buildKit / linkGlobals | ✅ done | #17. Kit colour for every colour used ≥2 times incl. rgba; fonts linked by family — 6 colours / 0 typography left typed in (#17) |
| 9 | Shared CSS to the kit, page CSS minimal | siteStandard.js | ✅ done | #18. Rules repeated on 2+ pages → kit Custom CSS; page keeps only its own — 0 bytes page CSS (#18) |
| 10 | Media: alt text + no duplicate uploads | lib/artifact/media.js, server.js | ✅ done | #29. Alt from context/filename; skip a file already in resources/media (checksum) — 0 images without alt, identical uploads reused (#29) |
| 11 | Rerun redesign + ship locally, acceptance test live | local build tool (wbt-audit) | ✅ done | Show the live job; failures go back to the matching row — PR 15 deployed; acceptance 30/0 |
| 12 | Update the re-audit document from the test | scratchpad/embodied-reaudit.html | ✅ done | Same link: https://claude.ai/artifact/QmmrFTBf7YNTfncEU9SqE9 — document v3 |

Out of scope (infra / decided): #32 Brand Guide public · #33 default content · #34 SEO output (needs Rank Math) · #35 plugins · #36 launch settings · #21 service pages as CPT (needs WP Portfolio; the 4 pages themselves need the services build).


### Embodied build audit fixes (2026-10-19 → 10-20): rows 1–16, ships PR 8–12

#### Plan: Embodied build audit fixes  (started 2026-10-19)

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
