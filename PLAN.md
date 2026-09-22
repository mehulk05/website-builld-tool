# Plan: sitegen — reference-driven site build with a vision loop  (started 2026-09-22)

Goal: a run produces four pages where every section has been *looked at* and judged clean
before it ships — not measured against proxy rules. Done = 4/4 pages pass a full-page
vision review with zero defects, header and footer byte-identical across all four.

## Why we are rebuilding rather than repairing

`lib/designgen/` generates four complete ~70KB pages in parallel from one shared design
brief, then judges them with `render-gate.js` — 13 geometric assertions (page height,
section height, section count, fill %, image count, overflow, repetition, monotony).

Two root causes, both measured, not assumed:

1. **The gate never looks at the page.** On 2026-09-22 the render gate scored
   `rumafix-1790051570/site/contact.html` as passing. A single vision call on a full-page
   screenshot of the same file returned **12 concrete defects in 26 seconds**: unstyled
   default form inputs, a one-line `<input>` where a textarea belongs, literal garbage text
   (`"Tri g Ti"`), a full-viewport empty band, a clipped rotated `"…ER AUGMENTATION"` label
   left over from another section, and two content-free photo strips. Geometry cannot see
   any of these. *(Evidence: `scratchpad/vision-smoke.js`, `scratchpad/contact-full.jpg`.)*

2. **The design brief clones the reference's structure, not just its look.** The dumped
   brief for the NUVO build was a blueprint of RUMA's website — RUMA's phone, address, six
   named RUMA staff, three fabricated testimonials, "Discover the RUMA Difference", and a
   3×3 gallery mosaic in S3. The CLIENT block swaps names in afterwards, so no RUMA detail
   ships — but the *shape* stays RUMA's. That is why Contact regenerated a gallery every
   run no matter how explicitly the content list forbade one.

Repairing (1) means replacing the judge. Repairing (2) means replacing the brief. Between
them that is the whole engine, so it is cleaner to write new files than to unpick a
114,726-byte `index.js`.

## Decisions taken (confirmed 2026-09-22 — do not re-litigate)

- **New code in `lib/sitegen/`.** `lib/designgen/` is not touched and keeps serving jobs.
  Selection is by env flag, so a broken sitegen can never take production down.
- **Palette, type and rhythm come from the reference site** (e.g. ruma.com), not from the
  client's existing site. This tool's product is "a site like that one". A client brand
  override is a later input, not a v1 concern.
- **Reference images stay hotlinked**, as today. Known risk accepted: if the reference
  removes an image or blocks hotlinking, the client's live site gets a hole. Asset
  downloading is to be kept one flag away so this can be flipped without a rewrite.
- **The verification signal is a screenshot that Claude looks at.** Not geometry, not a
  pixel diff against the reference (our page is not meant to be a clone, so a diff would
  always fail). Provider vision is confirmed working: `lib/llm/claude-parts.js:41` emits
  base64 image blocks and the CLI accepts them — proven by the 26s run above.
- **Structure is deterministic code, not model output.** The reference contributes tokens
  only. What sections a page has, and in what order, is a hand-authored vocabulary keyed
  off the client's content. This is the direct fix for root cause (2).

## Bugs this rebuild has already caught in itself

- **render() measured the viewport, not the content** (fixed 2026-09-22).
  `documentElement.scrollHeight` never reports less than the viewport, so a 76px
  section came back as 950px. Two consequences, both silent: `maxVh` was
  unsatisfiable for every short section, and each screenshot carried ~870px of
  blank viewport that the reviewer correctly reported as a dead area the
  generator had no way to remove. Cost Milestone B three of four sections and the
  footer. Now reads `body.scrollHeight` and clips the screenshot to it.
- **Specs demanded facts the intake did not hold** (fixed 2026-09-22).
  `contactSplit` required an email and a street address; the intake has neither.
  Four rounds of: invent an email, get rejected for inventing it, remove it, get
  rejected for omitting it. The reviewer was right both times — the spec was
  impossible. Requirements now resolve against the client's actual facts, and an
  unmet one becomes an explicit prohibition rather than disappearing.

## Test ladder (the order the work is proven in)

One section clean → one whole page → two pages with identical chrome → four pages.
No row advances until the row before it has a screenshot showing it passed.

## Implementation table

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Scaffold sitegen behind a flag | lib/sitegen/index.js | ✅ done | `enabled()` reads `SITEGEN=1`; `generateSite()` throws until row 13. The server.js call-site edit was deliberately NOT made — a dead branch in a 9,800-line file for an engine that cannot run yet is noise. It merges into row 13 |
| 2 | Extract design tokens from reference | lib/sitegen/tokens.js | ✅ done | Verified against ruma.com: brand #bf9664, cream #f8f3ee, 17 usable images | Reference → `{colors, fonts, typeScale, spacing, radii, shadows, sectionRhythm}`. Tokens ONLY — no copy, no staff, no testimonials, no section list. Reuse the existing scraper as input |
| 3 | Section vocabulary + page blueprint | lib/sitegen/blueprint.js | ✅ done | Hand-authored section types and a deterministic per-page order driven by client content. Not model-authored. Contact cannot emit a gallery because the vocabulary does not offer it one |
| 4 | Single-section render harness | lib/sitegen/render.js | ✅ done | Render one section standalone at 1440px + 390px, screenshot it. Reuses the Playwright setup already proven in render-gate.js |
| 5 | Vision reviewer | lib/sitegen/review.js | ✅ done | Screenshot + section spec → `{clean: bool, defects: [{where, what}]}`. Strict shape, rejected if malformed |
| 6 | Section generate→review→repair loop | lib/sitegen/section.js | ✅ done | One section per call (~3–5KB, not 70KB). Loop until clean or budget spent. Defects go back verbatim as the repair instruction |
| 7 | **Milestone A — one section ships clean** | — | ✅ done | 2/2 on 2026-09-22. Hero clean in 2 rounds at 950px — exactly one viewport, down from a non-converging 2,391px. contactSplit clean in 3 rounds at 1,094px. Screenshots in scratchpad/milestone-a/ |
| 8 | Shared chrome builder | lib/sitegen/chrome.js | ✅ done | Header + footer built ONCE, injected byte-identical. Not generated per page, not unified afterwards |
| 9 | Page assembler + full-page review | lib/sitegen/page.js | ✅ done | Chrome + sections → page → full-page screenshot → whole-page vision pass for rhythm and cross-section repetition |
| 10 | **Milestone B — one whole page** | — | ✅ done | Contact, 2026-09-22. 3/3 sections clean, chrome clean, 0 high page-level defects, 2,611px. Passed only after two real bugs were found and fixed — see below. Shot: scratchpad/milestone-b/page-contact.jpg |
| 11 | **Milestone C — two pages, identical chrome** | — | ⏳ pending | Contact + About. Gate: header/footer byte-identical (diff proves it), both pages vision-clean |
| 12 | **Milestone D — four pages** | — | ⏳ pending | Home + Services added. Gate: 4/4 vision-clean, chrome identical across all four |
| 13 | Wire into the real job pipeline | server.js, lib/gitops/ | ⏳ pending | Resources/ export + push path, still behind the flag. Beta target stays nuvoaestheticsclinic.gogroth.com |
| 14 | Catch invented non-numeric facts | lib/sitegen/section.js | ✅ done | Found during Milestone A. The new invented-number check caught a fabricated street address and ZIP mid-loop and forced them out — but `hello@nuvoaesthetics.com` shipped inside the section that passed, and the intake supplied no email. `untraceableClaims()` now checks numbers, email addresses and street addresses against the intake. Unit-tested: flags a fabricated email, street address and "12+", passes the real phone and a step number. Personal names are still unchecked |
| 15 | Decide the intake contamination | onboarding.json, server.js | ⏳ pending | `onboarding.json` gives NUVO the location `Lehi, UT` and the phone `(801) 514-7650`, which are RUMA's, and sets `existingWebsite` to ruma.com. Separately, rumafix-1790051570 shipped two DIFFERENT invented phone numbers across its own pages. Needs a real answer from Mehul before any page ships |
| 16 | Drop the CTA band from Contact | lib/sitegen/blueprint.js | ✅ done | The page-level reviewer found it on the passing run: `ctaBand` sits directly under `contactSplit` and asks for contact a second time, with the same phone number, immediately after the enquiry form. A contact page should not end by inviting you to make contact. One-line vocabulary change, needs a re-run to confirm |
| 17 | CTA band vertical rhythm | lib/sitegen/blueprint.js | ✅ done | `maxVh: 40`. | Same run: the band is ~500px tall for three short lines, so the page spacing lurches at that boundary. Needs a maxVh on `ctaBand` the way `hero` and `pageHeader` have one |
| 18 | Curate the image pool | lib/sitegen/images.js | ✅ done | Deterministic drops, then ONE vision call over a numbered contact sheet. Rejected SHELBY-HEADSHOT, Jenna-Hyer, Joseph-Field (real named people at the reference clinic), a before/after patient photo, four provider-treating-patient shots, and our own Growth99 logo. An image the reviewer does not rule on is not usable — it never fails open |
| 19 | Crawl the reference's inner pages | lib/sitegen/crawl.js | ✅ done | home + 10 pages, incl. /about-us and /team. 17 → 30 images decoded, 6 → 13 usable. Returns headings and page shape as reference material for OUR writing; deliberately returns NO body prose, so reference copy cannot be pasted into a page |
| 20 | Show the generator the reference | lib/sitegen/tokens.js, section.js | ✅ done | The reference screenshots were already in the scrape and unused. Now passed as image parts with the brief, scoped to craft only — "borrow the eye, not the content" |
| 21 | Quality review axis | lib/sitegen/review.js, section.js | ✅ done | `reviewQuality()` runs AFTER a section is defect-clean and asks for at most 3 concrete local changes. Re-rendered and re-reviewed; if the polish breaks anything the pre-elevation version ships. Fired on 4/4 parts: header 100px → 76px with real weight contrast, page header gained editorial italic display type, form went from boxed inputs to underlines |
| 22 | Richer section shapes | lib/sitegen/blueprint.js | ❌ dropped | Rows 20 and 21 did this job. Showing the reference and asking "is it good" changed the output more than rewriting `shape` prose would have; adding a third mechanism now would be tuning against a problem that has moved |
| 23 | Footer repeats its own contact details | lib/sitegen/chrome.js | ⏳ pending | Page reviewer, 2026-09-22: the footer prints phone + city in its CONTACT column and again in the copyright strip beneath it. With the contact section above, one short page shows the same phone three times |
| 24 | The two reviewers disagree about space | lib/sitegen/review.js | ⏳ pending | The quality pass judges a section alone and asks for more air — it grew the footer 396px → 511px. The page reviewer then reports that same padding as a rhythm that lurches. The elevation pass needs to know the site's vertical scale, or run after assembly rather than before |

## Standing constraints

- Never commit without asking. Show the diff, wait for a yes — local unpublished commits included.
- `nuvoaestheticsclinic.com` (the client's real domain) is never a target. Beta is `.gogroth.com`.
- Never invent a business fact. Never attach a stock or generated portrait to a named real provider.
- `SYSTEM_CSS` equivalents are read at module load — a CSS change needs a server restart.

## Archive

NOTE: PLAN.md was reverted to its committed state by something outside the session on
2026-09-22, losing the first copy of this plan. Restored from the session scratchpad.
The older committed plan that was in the file at that point ("Claude as primary LLM, via
the CLI", 2026-09-18) was not re-inlined here — it is intact in git HEAD.

### Plan: Fully autonomous premium website factory  (started 2026-09-21, archived 2026-09-22)

Archived because rows 3–13 build on the single-brief + deterministic-gate architecture
that the two root causes above invalidate. Row 1 (parser verification) was completed.
Its non-negotiables about client-vs-reference separation were correct and are carried
forward into the new plan's decisions; its implementation approach is not.

#### Plan: Fully autonomous premium website factory  (started 2026-09-21)

Goal: each onboarding submission autonomously produces, judges, repairs, validates and
publishes a premium four-page website from verified client evidence, without human
approval and without leaking content or assets from a design-reference website.

#### Non-negotiable architecture

- `existingWebsite` is a **client source**. Its facts and owned assets may be reused.
- `referenceWebsite` is a **design reference**. Only abstract visual signals may be reused;
  its copy, people, testimonials, logos and image URLs are forbidden output material.
- Claude is the preferred builder. Gemini Vision is the preferred independent judge.
  If the active builder changes, the provider router must keep the judge independent.
- Models decide taste; deterministic code decides correctness and publishing safety.
- There is no approval pause. A run must publish a passing result, use a verified fallback,
  or fail with a machine-readable reason.
- Repair is bounded to two attempts. A third blind attempt is forbidden.

#### Implementation table

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Verify current parser state | lib/designgen/index.js | ✅ done | `node --check lib/designgen/index.js` and `git diff --check` passed on 2026-09-21; no conflict markers remain. Preserve the dirty worktree and do not overwrite unrelated changes |
| 2 | Capture single-shot baseline | lib/designgen/index.js, PLAN-designgen-quality.md | ⏳ pending | Finish/review the existing RUMA run before changing behavior. Save generated files plus 1440px/390px screenshots, runtime, model calls and current QC scores for later comparison |
| 3 | Fix page-specific briefs | lib/designgen/index.js | ⏳ pending | Replace one shared brief with a sourced content brief per page. Homepage generation later becomes concept-only; inner-page briefs are consumed only after a winner exists |
| 4 | Stabilize shared site chrome | lib/designgen/index.js, test-designgen-qc.js | ⏳ pending | Verify full header/footer are byte-identical on all four pages, preserve complete address/phone/hours/CTA, and deterministically normalize the reported marquee overflow |
| 5 | Make audit failures explicit | server.js, test-designgen-qc.js | ⏳ pending | CRO/model truncation, invalid JSON or missing disciplines must fail the gate with a reason; never silently convert unknown results into score zero or a pass |
| 6 | Define versioned pipeline contracts | lib/designgen/contracts.js, test-designgen-contracts.js | ⏳ pending | Add validated schemas for Intake, ContentManifest, AssetManifest, DesignReference, CreativeDirection, Candidate, GateReport, JuryVerdict, RepairRequest and FinalDecision. Reject unknown/malformed model output |
| 7 | Separate all three input channels | server.js, lib/designgen/index.js, lib/designgen/contracts.js | ⏳ pending | Map onboarding JSON, client source URL and design-reference URL into separate objects. Remove precedence logic that allows the reference URL to become the client content/image source |
| 8 | Crawl client content evidence | lib/designgen/scrape.js, lib/webgen/scrape.js, lib/designgen/index.js | ⏳ pending | Crawl home plus relevant About/Services/Contact pages. Every fact gets value, category, source URL, source excerpt and confidence. Facts without evidence cannot become specific public claims |
| 9 | Build owned asset manifest | lib/designgen/scrape.js, lib/designgen/index.js | ⏳ pending | Discover original-resolution client images/logo, select widest valid srcset candidates, download them into the job workspace, record source/dimensions/hash/type, remove duplicates/placeholders and prohibit output hotlinks |
| 10 | Extract design signals only | lib/designgen/scrape.js, lib/designgen/contracts.js | ⏳ pending | From the reference collect desktop/mobile screenshots, palette, typography category, density, layout patterns, shapes, spacing and motion. Do not expose reference copy or raw asset URLs to generation prompts |
| 11 | Reconcile onboarding and scrape | lib/designgen/evidence.js, test-designgen-evidence.js | ⏳ pending | Onboarding wins for intentional client choices; scrape supplies missing evidence. Flag contradictions, suppress risky facts and create the canonical client brief used by every downstream call |
| 12 | Add asset safety classification | lib/designgen/evidence.js, lib/designgen/gates.js, test-designgen-evidence.js | ⏳ pending | Classify each asset as client-owned, licensed/generated decorative, unknown or forbidden reference. Only the first two classes may be emitted. Providers/before-after/results cannot be fabricated |
| 13 | Generate three creative directions | lib/designgen/concepts.js, lib/designgen/index.js, test-designgen-tournament.js | ⏳ pending | Produce three structured art directions before HTML: visual thesis, type system, palette, grid, section rhythm, image treatment, motion and conversion strategy. Require measurable structural diversity, not color variants |
| 14 | Build homepage candidates independently | lib/designgen/concepts.js, lib/designgen/index.js | ⏳ pending | Generate A/B/C in isolated prompts and directories from the same canonical brief/assets. Prevent candidates from seeing each other. Keep a shared factual payload but distinct design systems |
| 15 | Render reproducible candidate views | lib/designgen/render.js, package.json, render-build.sh | ⏳ pending | Serve each candidate locally and capture full-page 1440px and 390px Playwright screenshots after fonts/images settle. Save console errors, failed requests, DOM dimensions and screenshot hashes |
| 16 | Run deterministic hard gates | lib/designgen/gates.js, lib/artifact/validate.js, test-designgen-gates.js | ⏳ pending | Reject parse failures, broken assets/links, external hotlinks, horizontal overflow, contrast failure, missing nav/CTA/contact data, fake forms, reference identities, unsupported claims and inaccessible controls before jury review |
| 17 | Add builder-judge provider router | server.js, lib/designgen/jury.js, lib/llm/claude-call.js | ⏳ pending | Default route: Claude builder and Gemini Vision judge. If Gemini builds, route judging to a fresh Claude vision context. Record actual provider/model per call and fail closed if independence cannot be maintained |
| 18 | Implement blind visual rubric | lib/designgen/jury.js, lib/designgen/contracts.js, test-designgen-jury.js | ⏳ pending | Judge receives anonymized screenshots, canonical brand brief and factual gate summary—never candidate order history, source code or builder reasoning. Score visual craft 30, brand fit 20, content 15, conversion 15, mobile 10, technical 10; every score needs visible evidence |
| 19 | Run order-balanced pairwise voting | lib/designgen/tournament.js, lib/designgen/jury.js, test-designgen-tournament.js | ⏳ pending | Compare A/B and B/A, then winner/C and C/winner. Agreement selects the winner. Disagreement triggers one independent tie-break call. Randomize anonymous labels and persist every raw verdict |
| 20 | Calibrate the final score | lib/designgen/tournament.js, lib/designgen/contracts.js | ⏳ pending | Hard-gate failure always overrides model taste. Jury score >=85 is acceptable; 70-84 is repairable; below 70 is rejected. A tie within 3 points requires the tie-break path, never arbitrary first-item selection |
| 21 | Apply evidence-targeted repairs | lib/designgen/repair.js, lib/designgen/index.js, test-designgen-repair.js | ⏳ pending | Convert gate/jury evidence into section-specific repair instructions. Edit only failing sections, rerender both viewports and rerun all gates. Maximum two attempts across the candidate; record before/after proof |
| 22 | Provide verified safe fallback | lib/designgen/fallback.js, lib/designgen/assets/premium.js, lib/designgen/assets/system.css | ⏳ pending | If all candidates fail or the jury is unavailable, render the canonical client brief through a deterministic premium design system. The fallback must pass the same gates; otherwise fail the job instead of publishing weak output |
| 23 | Freeze winning design system | lib/designgen/index.js, lib/designgen/contracts.js | ⏳ pending | Persist winner tokens, fonts, components, header/footer, grid, spacing, image rules and motion. From this point inner pages may vary in composition but cannot invent a second visual language |
| 24 | Generate remaining three pages | lib/designgen/index.js | ⏳ pending | Generate About, Services and Contact from their own evidence-backed briefs. Reuse frozen components and local assets; do not run all four pages before homepage selection |
| 25 | Validate the complete site | lib/designgen/gates.js, lib/designgen/index.js, test-designgen-qc.js | ⏳ pending | Rerender all four pages at both viewports. Check shared chrome, navigation targets, factual consistency, unique page purpose, asset reuse, forms, responsive behavior and reference leakage as one release unit |
| 26 | Decide publishing autonomously | server.js, lib/designgen/contracts.js | ⏳ pending | Publish only when all hard gates pass and final score is >=85. Remove this build path's approval wait. Decision values: `winner_published`, `fallback_published`, `failed_quality`, `failed_provider`, each with explicit reason |
| 27 | Persist complete decision evidence | lib/history/db.js, migrations/005-autonomous-design-review.sql, server.js | ⏳ pending | Store input manifest versions, candidate paths, screenshot artifacts, hard-gate reports, pairwise votes, scores, repairs, providers, timings, token/cost metadata, winner and final decision. Make reruns auditable |
| 28 | Isolate every job workspace | server.js, lib/designgen/workspace.js, test-job-runs.js | ⏳ pending | Replace shared `GEN/site` assumptions with a validated per-job directory. Prevent concurrent jobs from reading/overwriting another client's assets, candidates, reports or final site |
| 29 | Make execution durable and idempotent | server.js, lib/history/db.js, migrations/006-autonomous-job-state.sql, test-job-runs.js | ⏳ pending | Persist stage/checkpoint state, attempt counts and idempotency keys. A restart resumes the safe incomplete stage or explicitly retries it; it must not mark every queued/running build failed |
| 30 | Add bounded provider concurrency | server.js, lib/designgen/provider-router.js, test-job-runs.js | ⏳ pending | Separate queues for crawl, generation, rendering and judging; enforce provider rate limits, timeouts, retry-after and circuit breakers. Retries reuse idempotency keys and never exceed the two-repair rule |
| 31 | Add privacy and retention controls | server.js, lib/history/db.js, migrations/005-autonomous-design-review.sql | ⏳ pending | Redact secrets/PII from prompts and logs, restrict stored source excerpts, define artifact expiry, and retain hashes/decision metadata longer than raw screenshots or scraped payloads |
| 32 | Add offline deterministic tests | test-designgen-contracts.js, test-designgen-evidence.js, test-designgen-gates.js, test-designgen-jury.js, test-designgen-tournament.js, test-designgen-repair.js | ⏳ pending | Fixtures cover malformed JSON, reference leakage, unsupported claims, order bias, judge disagreement, provider failure, all-candidates-fail, two failed repairs, fallback failure and restart recovery without live model calls |
| 33 | Benchmark ten client archetypes | scripts/benchmark-designgen.js, PLAN-designgen-quality.md | ⏳ pending | Use 10 varied clients: sparse/rich content, strong/weak assets, one/two URLs and different styles. Blindly compare baseline versus tournament; require tournament win >=7/10, zero hard-gate violations and no reference leakage |
| 34 | Roll out with canary controls | server.js, lib/designgen/index.js | ⏳ pending | Feature flag the pipeline, then run shadow mode, 5% canary, 25%, 50% and 100%. Automatic rollback trigger: any reference leak, publish-gate bypass, fallback failure spike or material regression against baseline |

#### Core data contracts

### Intake

- `onboarding`: explicit business identity, services, locations, tone, contact data and
  client-provided claims.
- `clientSourceUrls`: pages allowed to supply client facts and owned assets.
- `designReferenceUrls`: pages allowed to supply visual abstraction only.
- `requestedPages`: default `home`, `services`, `about`, `contact`.

### Evidence

- `Fact`: `{id, category, value, sourceType, sourceUrl, excerpt, confidence, allowed}`.
- `Asset`: `{id, localPath, sourceUrl, ownerClass, mediaType, width, height, hash, allowed}`.
- `DesignSignal`: `{category, description, screenshotId, confidence}` with no copy or image URL.

### Candidate and decision

- `Candidate`: direction, local site path, design tokens, rendered views and generation metadata.
- `GateReport`: hard pass/fail plus machine-verifiable evidence for each rule.
- `JuryVerdict`: anonymized pair, per-criterion scores, visible evidence, winner and confidence.
- `FinalDecision`: outcome, selected candidate/fallback, score, attempts, reasons and artifact IDs.

#### Exact autonomous decision algorithm

1. Validate intake and create isolated job workspace.
2. Crawl client evidence and design-reference signals through separate paths.
3. Reconcile evidence into one canonical client brief and approved local asset pool.
4. Generate three structurally distinct creative directions and homepage candidates.
5. Render every candidate at 1440px and 390px.
6. Eliminate any candidate failing a hard deterministic gate.
7. Pairwise-judge eligible candidates twice with reversed order and anonymous labels.
8. Resolve disagreement with one tie-break call from the independent judge route.
9. Accept the winner at 85+. For 70-84, repair and reevaluate up to two times.
10. If the winner remains below 85, try the next eligible candidate; if none qualify, use fallback.
11. Freeze the accepted design system and generate the remaining three pages.
12. Run complete-site hard gates and one bounded repair cycle within the same two-attempt budget.
13. Publish only a passing >=85 winner/fallback; otherwise terminate with explicit failure evidence.

#### Hard gates

- No reference logo, person, testimonial, business name, copy fragment or asset URL.
- No externally hotlinked production image; every allowed asset resolves locally.
- No unsupported medical/result claim and no invented provider/before-after content.
- No broken URL/image, console error, horizontal overflow or unreadable contrast.
- Header/footer and core design tokens remain consistent across all pages.
- Contact information matches canonical evidence and the form has a real configured destination.
- Keyboard navigation, labels, focus state, reduced motion and semantic headings pass checks.
- Both desktop and mobile renders exist and belong to the exact files being published.

#### Verification commands expected during implementation

- `node --check` for every changed JavaScript entry point.
- Existing regression suite: `test-designgen-qc.js`, `test-history.js`, `test-job-runs.js`,
  `test-artifact.js` and `test-zip.js`.
- New offline suites from rows 6, 11-12, 16, 18-21 and 32.
- One local end-to-end fixture proving candidate generation through final decision without deploy.
- One controlled RUMA-reference run proving no reference leakage and saved jury evidence.
- The 10-client benchmark and canary metrics before the feature flag reaches 100%.

#### Open decisions for Mehul

- Confirm this table before implementation begins.
- Decide whether Claude should implement rows 2-5 first as baseline stabilization (recommended)
  or start directly at row 6 while current output defects remain.
- Confirm that `>=85` is the initial publish threshold; it will later be calibrated from the
  10-client benchmark rather than treated as permanently correct.
