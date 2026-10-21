// Stop ends a job's Claude CLI process at once (TED feedback 2026-10-13: a cancelled
// tone change kept the page busy 20+ minutes because the running call had to finish).
"use strict";
process.env.CLAUDE_BIN = process.execPath;   // node stands in for the CLI
const assert = require("assert");
const C = require("./lib/llm/claude-call.js");

(async () => {
  let current = "job-A";
  C.setTagSource(() => current);
  const longRun = ["-e", "setTimeout(() => {}, 60000)"];
  const a = C._runForTest(longRun, "", process.env, 120000);
  current = "job-B";
  const b = C._runForTest(longRun, "", process.env, 120000);

  const t0 = Date.now();
  assert.strictEqual(C.killTagged("job-A"), 1, "kills only job A's process");
  await assert.rejects(a, /claude exited/);
  assert.ok(Date.now() - t0 < 5000, "job A ends at once, not after its 60s call");

  let bDone = false; b.then(() => { bDone = true; }, () => { bDone = true; });
  await new Promise((r) => setTimeout(r, 500));
  assert.strictEqual(bDone, false, "job B keeps running");
  assert.strictEqual(C.killTagged("job-B"), 1);
  await assert.rejects(b);
  assert.strictEqual(C.killTagged("job-A"), 0, "nothing left to kill");
  assert.strictEqual(C.killTagged(null), 0, "an untagged stop kills nothing");
  console.log("ok test-claude-stop (4 checks)");
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
