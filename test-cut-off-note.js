// A run cut off by a restart of the tool (lib/cut-off-note.js): which TED task hears
// about it, and how to start it again.
const assert = require("assert");
const { cutOffNote } = require("./lib/cut-off-note");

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
t("Onboarding QA: on the QA task, Not Started then In Progress", () => {
  const n = cutOffNote({ type: "onboarding-qa", draftId: "onboarding-qa-1", payload: { tedTaskId: "91709" } }, AT);
  assert.strictEqual(n.taskId, "91709");
  assert.ok(/Onboarding QA did not finish/.test(n.html) && /Not Started, then to In Progress/.test(n.html));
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
t("the run id is escaped into the note", () => {
  const n = cutOffNote({ type: "onboarding-qa", draftId: "a<b>", payload: { tedTaskId: "5" } }, AT);
  assert.ok(n.html.includes("a&lt;b&gt;") && !n.html.includes("a<b>"));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
