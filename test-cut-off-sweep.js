// Runs cut off by a restart of the tool: the sweep in server.js closes them and their TED
// task hears how to start them again. A fake TED and a stubbed history table - the real
// TED and database are never touched (set before server.js reads .env).
// Run: node test-cut-off-sweep.js
process.env.TED_API_TOKEN = "test-token";
process.env.TED_AI_API_KEY = "test-ai-key";
process.env.TED_SUBTASK_POLL_MS = "0";
process.env.LOCAL_SAFE = "1";
process.env.JOBS_FILE = require("path").join(require("os").tmpdir(), "g99-test-jobs-cutoff-" + process.pid + ".json");

const assert = require("assert");
const http = require("http");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const posted = [];
const ted = http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  const m = req.url.match(/^\/api\/tasks\/(\d+)\/comments\/ai$/);
  if (req.method === "POST" && m) posted.push({ taskId: m[1], ...JSON.parse(body) });
  res.writeHead(200, { "content-type": "application/json" }); res.end("{}");
});

const HISTORY = require("./lib/history/db");
let S;
t("a pre-release run cut off by a deploy is closed, and its TED task hears how to start it again", async () => {
  const calls = [];
  HISTORY.interruptStaleRuns = async (liveIds, since, reason) => {
    calls.push({ liveIds, since, reason });
    return [{ type: "perform-pr", draftId: "perform-pr-1792735951775", status: "error", error: reason, businessName: "SmileCraft Dental",
      payload: { tedTaskId: "7657", businessName: "SmileCraft Dental" } }];
  };
  const since = new Date(Date.now() - 10 * 60000);
  await S.healInterruptedRuns(since, { scans: false });
  await new Promise((r) => setTimeout(r, 300));
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].since, since, "the recurring pass asks for runs quiet since then");
  assert.ok(/cut off by a restart of the tool/.test(calls[0].reason), calls[0].reason);
  const note = posted.find((p) => p.taskId === "7657");
  assert.ok(note, JSON.stringify(posted));
  assert.strictEqual(note.eventKey, "cut-off:perform-pr-1792735951775");
  assert.ok(/Pre-release checks did not finish/.test(note.text) && /Obtain beta site release approval/.test(note.text), note.text);
});
t("runs this server is still running are never closed, and nothing is posted", async () => {
  posted.length = 0;
  S.JOBS.set("onboarding-qa-live", { type: "onboarding-qa", draftId: "onboarding-qa-live", status: "running", payload: { tedTaskId: "91709" } });
  let asked = null;
  HISTORY.interruptStaleRuns = async (liveIds) => { asked = liveIds; return []; };
  await S.healInterruptedRuns(new Date(), { scans: false });
  assert.ok(asked.includes("onboarding-qa-live"), "this server's own runs are excluded");
  assert.strictEqual(posted.length, 0);
});

(async () => {
  await new Promise((r) => ted.listen(0, "127.0.0.1", r));
  process.env.TED_BASE = `http://127.0.0.1:${ted.address().port}`;
  S = require("./server.js");
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${String(e.message).slice(0, 600)}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
