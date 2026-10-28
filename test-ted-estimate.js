// "Estimated time" on the picked-up TED comment (lib/ted/estimate.js): from the
// tool's own finished runs, not a fixed 20 mins (user, 28 Oct 2026).
"use strict";
const assert = require("assert");
const E = require("./lib/ted/estimate");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + String(e.message).split("\n").join("\n       ")); }
};

const T0 = Date.parse("2026-10-27T08:00:00Z");
let k = 0;
// A finished TED run that took `min` minutes with `changes` items to do.
const run = (min, changes, extra = {}) => {
  const start = T0 + (k++) * 3600000;
  return { type: "edit", status: "done", payload: { source: "ted-subtask" },
    startedAt: new Date(start).toISOString(), finishedAt: new Date(start + min * 60000).toISOString(),
    tedChecklist: { items: Array.from({ length: changes }, (_, i) => ({ n: i + 1, action: "do" })) }, ...extra };
};

console.log("how many changes a request lists");
t("numbered and bulleted lines, or list items; prose is one change", () => {
  assert.strictEqual(E.countChanges("Task 1: Update the Our Team Section\n1. Replace X\n2. Link it\n3. Ensure it shows"), 3);
  assert.strictEqual(E.countChanges("<ol><li>Replace</li><li>Link</li></ol>"), 2);
  assert.strictEqual(E.countChanges("- one\n* two\n• three\n• four"), 4);
  assert.strictEqual(E.countChanges("Please make the hero heading bigger."), 1);
  assert.strictEqual(E.countChanges(""), 1);
});

console.log("\nwhich past runs count");
t("only finished TED revision runs that changed something, not stuck ones", () => {
  const jobs = [run(10, 2), run(12, 2, { status: "error" }), run(8, 1, { noChange: true }), run(9, 1, { payload: { source: "email" } }),
    run(400, 2), run(15, 3, { type: "pre-release" }), { type: "edit", status: "done", payload: { source: "ted-subtask" } }];
  assert.deepStrictEqual(E.pastRuns(jobs).map((r) => [Math.round(r.minutes), r.changes]), [[10, 2]]);
});
t("newest first, the last 30", () => {
  const jobs = Array.from({ length: 40 }, (_, i) => run(i + 1, 1));
  const p = E.pastRuns(jobs);
  assert.strictEqual(p.length, 30);
  assert.strictEqual(Math.round(p[0].minutes), 40);
});

console.log("\nthe typical run time");
t("runs of about the same size first", () => {
  const past = [{ minutes: 8, changes: 1 }, { minutes: 9, changes: 1 }, { minutes: 10, changes: 2 }, { minutes: 40, changes: 10 }, { minutes: 44, changes: 9 }, { minutes: 50, changes: 11 }];
  assert.strictEqual(E.runMinutes(past, 1), 9);
  assert.strictEqual(E.runMinutes(past, 10), 44);
});
t("too few of that size: every recent run; too little history: the fallback", () => {
  const past = [{ minutes: 8, changes: 1 }, { minutes: 12, changes: 1 }, { minutes: 30, changes: 6 }];
  assert.strictEqual(E.runMinutes(past, 6, 20), 12);
  assert.strictEqual(E.runMinutes(past.slice(0, 2), 1, 20), 20);
});

console.log("\nthe wait before it starts");
t("no wait with a free slot and nothing ahead", () => assert.strictEqual(E.waitMinutes([], [{ type: "edit" }], () => 10, 3), 0));
t("all slots busy: the soonest one to free up; then the jobs ahead, shared over the slots", () => {
  const now = T0 + 6 * 60000;
  const running = [{ type: "edit", startedAt: new Date(T0).toISOString() }, { type: "edit", startedAt: new Date(T0 + 4 * 60000).toISOString() }];
  // typical 10: 4 min left and 8 min left -> 4; two queued ahead of 10 each over 2 slots -> 10.
  assert.strictEqual(E.waitMinutes([{ type: "edit" }, { type: "edit" }], running, () => 10, 2, now), 14);
});

console.log("\nthe estimate");
const history = [run(6, 1), run(7, 1), run(9, 1), run(14, 3), run(16, 3), run(18, 3)];
t("a one-change request after one-change runs: their median, rounded up to 5", () => {
  assert.strictEqual(E.estimate({ jobs: history, job: { status: "running" }, changes: 1 }), 10);
});
t("a bigger request reads the bigger runs", () => {
  assert.strictEqual(E.estimate({ jobs: history, job: { status: "running" }, changes: 3 }), 20);
});
t("no history yet: the default", () => {
  assert.strictEqual(E.estimate({ jobs: [], job: { status: "running" }, changes: 2, fallback: 20 }), 20);
});
t("a queued run adds the wait for the jobs ahead of it", () => {
  const ahead = { type: "pre-release", status: "queued" };
  const me = { type: "edit", status: "queued" };
  const pre = [1, 2, 3].map(() => run(30, 0, { type: "pre-release", payload: {} }));
  const running = [{ type: "edit", startedAt: new Date().toISOString() }];
  // run 7 (one-change median) + the running edit frees its slot in ~11.5 (every
  // edit's median) + 30 for the pre-release ahead = 48.5 -> 50
  assert.strictEqual(E.estimate({ jobs: [...history, ...pre], job: me, changes: 1, queue: [ahead, me], running, slots: 1 }), 50);
});
t("never under 5 mins", () => {
  assert.strictEqual(E.estimate({ jobs: [run(1, 1), run(1, 1), run(2, 1)], job: { status: "running" }, changes: 1 }), 5);
});

console.log("\nin words");
t("mins, and hours past the hour", () => {
  assert.strictEqual(E.words(15), "15 mins");
  assert.strictEqual(E.words(60), "1 hr");
  assert.strictEqual(E.words(70), "1 hr 10 mins");
  assert.strictEqual(E.words(125), "2 hrs 5 mins");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
