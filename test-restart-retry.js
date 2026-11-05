// A job cut off by a deploy (lib/restart-retry.js): which ones start again on the new task.
const assert = require("assert");
const { retryPayload, RESTART_RETRY_LIMIT } = require("./lib/restart-retry");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const build = (extra = {}) => ({ type: "build", draftId: "398", businessName: "White Orchid Spa", payload: { draftId: "398", businessName: "White Orchid Spa", ...extra } });

t("a client build starts again from its own payload, counted", () => {
  assert.deepStrictEqual(retryPayload(build()), { draftId: "398", businessName: "White Orchid Spa", restartRetries: 1 });
});
t("never a second time", () => {
  assert.strictEqual(RESTART_RETRY_LIMIT, 1);
  assert.strictEqual(retryPayload(build({ restartRetries: 1 })), null);
});
t("services jobs are not retried (their core pages were on the old container's disk)", () => {
  assert.strictEqual(retryPayload({ type: "services", payload: { parentDraftId: "398" } }), null);
});
t("edits, test runs, a switched-off retry and a job without payload are left alone", () => {
  assert.strictEqual(retryPayload({ type: "edit", payload: {} }), null);
  assert.strictEqual(retryPayload(build(), { testRun: true }), null);
  assert.strictEqual(retryPayload(build(), { enabled: false }), null);
  assert.strictEqual(retryPayload({ type: "build" }), null);
  assert.strictEqual(retryPayload(null), null);
});

// Onboarding QA (2026-11-05): carries on where it stopped, on the same QA task.
const qaJob = (extra = {}, qa = {}) => ({ type: "onboarding-qa", draftId: "onboarding-qa-1", businessName: "Beauty Co",
  payload: { jobId: "onboarding-qa-1", tedTaskId: "95500", tedClientId: "1495", videos: true, ...extra },
  qa: { intake: { given: [] }, pagePlan: {}, ...qa }, qaSubtasks: { responsive: "95501", images: "95502" } });
t("Onboarding QA starts again on the same task, keeping the checks it already posted", () => {
  const p = retryPayload(qaJob({}, { responsive: { verdict: "fail", posted: true }, images: { verdict: "Not run", error: "x" }, videos: { total: 30, attached: 30 } }));
  assert.ok(/^onboarding-qa-\d+$/.test(p.jobId) && p.jobId !== "onboarding-qa-1", "a new run id - the cut run's row stays as it is");
  assert.deepStrictEqual([p.tedTaskId, p.tedClientId, p.restartRetries, p.resumedFrom], ["95500", "1495", 1, "onboarding-qa-1"]);
  assert.deepStrictEqual(p.resume.done, ["responsive", "videos"], "only what reached TED is kept; a check that failed runs again");
  assert.deepStrictEqual(p.resume.qaSubtasks, { responsive: "95501", images: "95502" }, "its sub-tasks are reused, not made again");
  assert.deepStrictEqual(Object.keys(p.resume.qa), ["responsive", "videos"]);
});
t("Onboarding QA: twice at most, never a test run, nothing kept when nothing was posted", () => {
  assert.strictEqual(retryPayload(qaJob({ restartRetries: 1 })).restartRetries, 2);
  assert.strictEqual(retryPayload(qaJob({ restartRetries: 2 })), null);
  assert.strictEqual(retryPayload(qaJob({ dryRun: true })), null);
  assert.deepStrictEqual(retryPayload(qaJob()).resume.done, []);
  assert.deepStrictEqual(retryPayload(qaJob({}, { videos: { error: "no pages" } })).resume.done, [], "videos that failed are recorded again");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
