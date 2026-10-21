"use strict";
// node --test lib/ted/content-agent/outcome.test.js
const test = require("node:test");
const assert = require("node:assert");
const { applyOutcome } = require("./outcome");

const plan = {
  summary: "3 changes",
  changes: [
    { page: "/laser-hair-removal", section: "Why choose paragraph", action: "replace", before: "Patients choose NUVO", after: "We treat with the Candela GentleMax® Pro" },
    { page: "/laser-hair-removal", section: "FAQ", action: "add", after: "Q: How many sessions?\nA: Most patients need 6–8." },
    { page: "/laser-hair-removal", section: "Hero", action: "remove", before: "Book online." },
  ],
  notApplied: ["Morpheus8 kept: the site has its own page."],
};

test("every change verified: nothing extra to report", () => {
  const o = applyOutcome(plan, { results: [{ done: true }, { done: true }, { done: true }] });
  assert.strictEqual(o.made.length, 3);
  assert.strictEqual(o.missed.length, 0);
  assert.strictEqual(o.summaryPrefix, "");
  assert.deepStrictEqual(o.notApplied, plan.notApplied);
});

test("a missed change is listed as not made and the summary says partly done", () => {
  const o = applyOutcome(plan, { results: [{ done: true }, { done: false }, { done: true }] });
  assert.strictEqual(o.made.length, 2);
  assert.strictEqual(o.missed.length, 1);
  assert.match(o.summaryPrefix, /^Partly done: 2 of 3 changes made, 1 not made/);
  assert.strictEqual(o.notApplied.length, 2);
  assert.match(o.notApplied[1], /^Left as is: Morpheus8 kept/, "the plan's own note comes after the failures, labelled apart (#56)");
  assert.match(o.notApplied[0], /^Not made: \/laser-hair-removal · FAQ: add "Q: How many sessions\?/);
  assert.ok(!o.allMissed);
});

test("all missed is flagged; no verification leaves changes unchecked, not failed", () => {
  assert.ok(applyOutcome(plan, { results: [{ done: false }, { done: false }, { done: false }] }).allMissed);
  const o = applyOutcome(plan, null);
  assert.strictEqual(o.unchecked.length, 3);
  assert.strictEqual(o.missed.length, 0);
  assert.strictEqual(o.summaryPrefix, "");
});

// QA audit 2026-10-21: "done" was shown when nothing changed and when nothing was checked.
const { resultSummary } = require("./outcome");

test("a run that changed nothing says so instead of a plain done", () => {
  const s = resultSummary(plan, applyOutcome(plan, null), { noChange: true });
  assert.match(s, /^Nothing needed changing: the page already says this\./);
});

test("a run nobody could check says 'not checked yet'; a checked one does not", () => {
  assert.match(resultSummary(plan, applyOutcome(plan, null)), /^Saved, but not checked yet: open the page to confirm/);
  const checked = resultSummary(plan, applyOutcome(plan, { results: [{ done: true }, { done: true }, { done: true }] }));
  assert.ok(!/not checked/.test(checked), checked);
  assert.strictEqual(checked, plan.summary);
});

test("a rehearsal still says nothing was published, before anything else", () => {
  assert.match(resultSummary(plan, applyOutcome(plan, null), { rehearsal: true, noChange: true }), /^Local rehearsal, nothing published\. Nothing needed changing/);
});
