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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
