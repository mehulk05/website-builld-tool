// node lib/theme-migration/gitBackfill.test.js
"use strict";
const assert = require("assert");
const { pagesOfTitle, planBackfill, outsideToTed } = require("./gitBackfill");

// Real Aivi PR titles.
assert.deepStrictEqual(pagesOfTitle("GitOps: AIVI Aesthetics generated pages (home, services, about, botox-dysport) (#1)"), ["home", "services", "about", "botox-dysport"]);
assert.deepStrictEqual(pagesOfTitle("GitOps: Aivi Aesthetics generated pages (botox-dysport, contact, home, brand-guide) - kept revised: about (#5)"), ["botox-dysport", "contact", "home", "brand-guide"]);
assert.deepStrictEqual(pagesOfTitle("GitOps: Aivi Aesthetics batch service pages (medical-grade-skincare, regenerative-aesthetics)"), ["medical-grade-skincare", "regenerative-aesthetics"]);
// A count, not a list: names no pages.
assert.strictEqual(pagesOfTitle("GitOps: aiviaesthetics.gogroth.com batch service pages (5, from hydrafacial-in-agoura-hills-ca template) (#18)"), null);
// Not builds.
assert.strictEqual(pagesOfTitle("Sync 2 WordPress admin changes [g99-admin-sync]"), null);
assert.strictEqual(pagesOfTitle("Move the 8 draft test copies (-2) to their own folders; content unchanged"), null);

const prs = [
  { number: 1, title: "GitOps: AIVI Aesthetics generated pages (home, botox-dysport) (#1)", merged_at: "2026-11-20T04:52:33Z", html_url: "gh/pull/1" },
  { number: 5, title: "GitOps: Aivi Aesthetics generated pages (botox-dysport) - kept revised: about (#5)", merged_at: "2026-11-24T05:33:48Z", html_url: "gh/pull/5" },
  { number: 9, title: "GitOps: Aivi generated pages (faq)", merged_at: "2026-11-25T00:00:00Z", html_url: "gh/pull/9" },
  { number: 7, title: "GitOps: Aivi generated pages (contact)", merged_at: null, html_url: "gh/pull/7" }, // closed, not merged
  // Title only counts the pages; the merge commit lists them. Then reverted by #11.
  { number: 10, title: "Batch service pages: 1 page(s)", message: "GitOps: Aivi batch service pages (botox-dysport) (#10)", merged_at: "2026-11-26T00:00:00Z", html_url: "gh/pull/10" },
  { number: 11, title: "Revert batch PR #10 (test run)", merged_at: "2026-11-26T01:00:00Z", html_url: "gh/pull/11" },
  { number: 12, title: "Batch service pages: 1 page(s)", message: "GitOps: Aivi batch service pages (xeomin) (#12)", merged_at: "2026-11-27T00:00:00Z", html_url: "gh/pull/12" },
];
const jobs = [
  { draft_id: "661", type: "build", pr_url: "https://github.com/x/pull/1", started_at: "2026-11-20T04:36:35Z", finished_at: "2026-11-20T04:53:04Z" },
  { draft_id: "restyle-ship-1", type: "restyle-ship", pr_url: "https://github.com/x/pull/5", started_at: "2026-11-24T04:45:56Z", finished_at: "2026-11-24T05:35:16Z" },
];
const rows = planBackfill("aivi", prs, jobs, new Set(["home|661"]));
// home from #1 is already there; #7 never merged; #9 has no job → merge date, no start.
assert.deepStrictEqual(rows.map((r) => `${r.slug}|${r.source_job_id}`), ["botox-dysport|661", "botox-dysport|restyle-ship-1", "faq|git-pr-9", "xeomin|git-pr-12"]);
assert.strictEqual(rows[0].started_at, "2026-11-20T04:36:35Z");
assert.strictEqual(rows[0].run_pages, 2);
assert.strictEqual(rows[2].started_at, null);
assert.strictEqual(rows[2].finished_at, "2026-11-25T00:00:00Z");
// Outside pages that the backfill found move to their latest run; others stay outside.
assert.deepStrictEqual(outsideToTed([{ slug: "botox-dysport" }, { slug: "about" }], rows), [{ slug: "botox-dysport", source_job_id: "restyle-ship-1" }]);
console.log("gitBackfill: all tests pass");
