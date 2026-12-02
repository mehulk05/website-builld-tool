// node lib/theme-migration/buildTimes.test.js
"use strict";
const assert = require("assert");
const { summarizeBuilds } = require("./buildTimes");

// Aivi, 2 Dec 2026: one page alone (2 min), then a batch of 7 (2 min 21 s); skin-tightening also built the day before.
const B = (slug, run, start, end, n, kind = "batch-pages") => ({ slug, source_job_id: run, kind, started_at: start, finished_at: end, pr_url: "pr/" + run, started_by: "Mehul", run_pages: n });
const builds = [
  B("hydrafacial", "r1", "2026-12-02T03:40:15Z", "2026-12-02T03:42:15Z", 1),
  { ...B("microneedling", "r2", "2026-12-02T03:53:01Z", "2026-12-02T03:55:22Z", 7), page_secs: 38 },
  B("skin-tightening", "r2", "2026-12-02T03:53:01Z", "2026-12-02T03:55:22Z", 7),
  B("skin-tightening", "r0", "2026-12-01T16:53:13Z", "2026-12-01T16:57:04Z", 9),
  B("contact", "old", null, "2026-11-24T09:45:00Z", 1, "restyle"),
];
const outside = [{ slug: "botox-dysport", shipped_at: "2026-11-22T05:35:00Z", outside_built_at: "2026-11-20T10:42:00Z" },
  { slug: "about", shipped_at: "2026-11-22T05:35:00Z", outside_built_at: null }];
const r = summarizeBuilds(builds, outside);

// One page: its own time.
assert.strictEqual(r.pages.hydrafacial.secs, 120);
assert.strictEqual(r.pages.hydrafacial.source, "ted");
// A batch page shows the batch time and size; the latest build wins and the older one is in the history.
assert.strictEqual(r.pages["skin-tightening"].secs, 141);
assert.strictEqual(r.pages["skin-tightening"].runPages, 7);
assert.deepStrictEqual(r.pages["skin-tightening"].history.map((h) => h.runId), ["r2", "r0"]);
// A batch page keeps its own writing time next to the batch time; older rows have none.
assert.strictEqual(r.pages.microneedling.pageSecs, 38);
assert.strictEqual(r.pages.microneedling.secs, 141);
assert.strictEqual(r.pages["skin-tightening"].pageSecs, null);
// A build with no start time: a date but no time.
assert.strictEqual(r.pages.contact.secs, null);
assert.strictEqual(r.pages.contact.builtAt, "2026-11-24T09:45:00.000Z");
// Outside TED: built date and synced date, no time; an unknown built date stays null.
assert.deepStrictEqual([r.pages["botox-dysport"].source, r.pages["botox-dysport"].builtAt, r.pages["botox-dysport"].syncedAt],
  ["outside", "2026-11-20T10:42:00.000Z", "2026-11-22T05:35:00.000Z"]);
assert.strictEqual(r.pages.about.builtAt, null);
// The site total counts each run once: 120 + 141 + 231 (the batch of 7 is not counted twice), not the no-start one.
assert.strictEqual(r.summary.totalSecs, 120 + 141 + 231);
assert.strictEqual(r.summary.runs, 3);
assert.deepStrictEqual([r.summary.tedPages, r.summary.outsidePages], [4, 2]);
assert.strictEqual(r.summary.firstAt, "2026-11-20T10:42:00.000Z");
assert.strictEqual(r.summary.lastAt, "2026-12-02T03:55:22.000Z");
// Nothing yet: zeros and nulls, no throw.
assert.deepStrictEqual(summarizeBuilds().summary, { totalSecs: 0, runs: 0, tedPages: 0, outsidePages: 0, firstAt: null, lastAt: null });
console.log("buildTimes: all tests pass");
