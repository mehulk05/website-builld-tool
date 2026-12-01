// A run cut off by a restart of the tool (lib/cut-off-note.js): which TED task hears
// about it, and how to start it again.
const assert = require("assert");
const { cutOffNote, cutOffError } = require("./lib/cut-off-note");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const AT = new Date("2026-10-23T06:20:00Z");

t("pre-release checks: the note goes on the pre-release task, and says to re-approve the beta site", () => {
  const n = cutOffNote({ type: "perform-pr", draftId: "perform-pr-1792735951775", payload: { tedTaskId: "7657", businessName: "SmileCraft Dental" } }, AT);
  assert.strictEqual(n.taskId, "7657");
  assert.strictEqual(n.key, "cut-off:perform-pr-1792735951775");
  assert.ok(/Pre-release checks did not finish/.test(n.html) && /Obtain beta site release approval/.test(n.html), n.html);
  assert.ok(/2026-10-23 06:20 UTC/.test(n.html) && !/\[automated: Growth99 Studio\]/.test(n.html));
});
t("Onboarding QA on an older QA task: a QA subtask to In Progress (moving the task starts nothing)", () => {
  const n = cutOffNote({ type: "onboarding-qa", draftId: "onboarding-qa-1", payload: { tedTaskId: "91709" } }, AT);
  assert.strictEqual(n.taskId, "91709");
  assert.ok(/Onboarding QA did not finish/.test(n.html) && /move a QA subtask to In Progress/.test(n.html) && !/Not Started/.test(n.html));
});
t("phone videos: on the Responsive sub-task", () => {
  const n = cutOffNote({ type: "pre-release-videos", draftId: "pre-release-videos-1", payload: { tedSubtaskId: "91708", tedParentId: "60041" } }, AT);
  assert.strictEqual(n.taskId, "91708");
  assert.ok(/out of Completed and back to Completed/.test(n.html));
});
t("no note: test runs, other job types, no TED task, nothing at all", () => {
  assert.strictEqual(cutOffNote({ type: "onboarding-qa", draftId: "x", payload: { tedTaskId: "86207", dryRun: true } }), null);
  assert.strictEqual(cutOffNote({ type: "build", draftId: "398", payload: { tedTaskId: "1" } }), null);
  assert.strictEqual(cutOffNote({ type: "perform-pr", draftId: "y", payload: {} }), null);
  assert.strictEqual(cutOffNote({ type: "perform-pr", draftId: "y", payload: { tedTaskId: "abc" } }), null);
  assert.strictEqual(cutOffNote(null), null);
});
t("cause: a new version only when this server was built after the run started (TED 22823)", () => {
  const job = (startedAt) => ({ type: "perform-pr", draftId: "perform-pr-1793775278611", startedAt, payload: { tedTaskId: "22824" } });
  const BUILT = "2026-11-03T12:12:45Z";   // build 275, live all of 4 Nov
  const same = cutOffNote(job("2026-11-04T06:54:38.619Z"), AT, { builtAt: BUILT });
  assert.strictEqual(same.cause, "restart");
  assert.ok(/server was replaced/.test(same.html) && /health check/.test(same.html) && /no new version was put live/.test(same.html), same.html);
  const dep = cutOffNote(job("2026-11-03T12:00:00Z"), AT, { builtAt: BUILT });
  assert.strictEqual(dep.cause, "deploy");
  assert.ok(/a new version was put live/.test(dep.html), dep.html);
  assert.strictEqual(cutOffNote(job("2026-11-03T12:20:00Z"), AT, { builtAt: BUILT }).cause, "unknown");
  const none = cutOffNote(job(null), AT);
  assert.strictEqual(none.cause, "unknown");
  assert.ok(/the build tool restarted while it was running/.test(none.html), none.html);
});
t("error text: says what happened, and names the new run when it started again (svc-661, 2026-11-20)", () => {
  const BUILT = "2026-11-19T10:00:00Z";
  const job = { type: "services", draftId: "svc-661-1795150342994", startedAt: "2026-11-20T04:53:05.434Z" };
  const retried = cutOffError(job, BUILT, "svc-661-1795151314532");
  assert.ok(/server was replaced/.test(retried) && /started again on its own as run svc-661-1795151314532/.test(retried) && !/Start it again/.test(retried), retried);
  assert.ok(!/new version going live, or/.test(retried), retried);
  const notRetried = cutOffError(job, BUILT, null);
  assert.ok(/Start it again\.$/.test(notRetried), notRetried);
  assert.ok(/a new version of the build tool went live/.test(cutOffError({ startedAt: "2026-11-20T04:53:05Z" }, "2026-11-20T05:00:00Z")));
  assert.ok(/the build tool restarted while it was running/.test(cutOffError({}, null)));
});
t("the run id is escaped into the note", () => {
  const n = cutOffNote({ type: "onboarding-qa", draftId: "a<b>", payload: { tedTaskId: "5" } }, AT);
  assert.ok(n.html.includes("a&lt;b&gt;") && !n.html.includes("a<b>"));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
