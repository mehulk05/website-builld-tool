// Onboarding QA wiring: which TED tasks start a run, and the subtasks it makes.
// A fake TED - real credentials and the real TED are never touched (the
// variables are set before server.js reads .env, which never overrides them).
process.env.TED_API_TOKEN = "test-token";
process.env.TED_AI_API_KEY = "test-ai-key";
process.env.TED_SUBTASK_POLL_MS = "0";
// A failed run tells Slack; never from a test.
process.env.SLACK_WEBHOOK_URL = "";
// Jobs this test starts go to a temp file, never the real jobs.json.
process.env.JOBS_FILE = require("path").join(require("os").tmpdir(), "g99-test-jobs-" + process.pid + ".json");

const assert = require("assert");
const http = require("http");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

// The fake TED: a few tasks, subtask creation and listing, recorded calls.
const TASKS = {
  "500": { id: "500", title: "QA Onboarding", clientId: "2264", clientName: "Beauty Co", aiAssigned: true, parentId: null, description: "<p>1. What is the Business Name? - BeautyCo</p>" },
  "501": { id: "501", title: "QA Onboarding - second site", clientId: "2264", clientName: "Beauty Co", aiAssigned: false, parentId: null },
  "502": { id: "502", title: "QA: Responsive - Phone, Tablet & Computer Layout Check", clientId: "2264", aiAssigned: true, parentId: "500" },
  "503": { id: "503", title: "Complete website pre-release development", clientId: "2264", aiAssigned: true, parentId: null },
  "504": { id: "504", title: "QA Onboarding 2", clientId: "9999", clientName: "No Pre-Release Yet", aiAssigned: true, parentId: null },
  "505": { id: "505", title: "QA Onboarding", clientId: "2264", clientName: "Beauty Co", aiAssigned: true, parentId: null },
};
// Each client's workflow: Beauty Co's pre-release subtasks hang off release.pre_dev (62716).
const WORKFLOWS = {
  "2264": { steps: [{ templateKey: "beta_site.release_approval", taskId: "62712" }, { templateKey: "release.pre_dev", taskId: "62716" }, { templateKey: "release.qa_pre", taskId: "62718" }] },
  "9999": { steps: [{ templateKey: "release.pre_dev", taskId: null, status: "Missing" }] },
};
const SUBS = {
  "500": [{ id: "601", title: "QA: Responsive - Phone, Tablet & Computer Layout Check" }],
  "62716": [
    { id: "85704", title: "Pre-Release: Missing Pages Check - Live vs Beta", status: "Completed" },
    { id: "85705", title: "Pre-Release: Favicon Check", status: "Completed" },
  ],
  // The manual QA checklist is not a pre-release task and never holds the run back.
  "62718": [{ id: "90001", title: "Check for smaller resolution screen", status: "To Do" }],
};
const calls = [];
let nextId = 700;
const ted = http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  calls.push({ method: req.method, url: req.url, body });
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  let m;
  if (req.method === "GET" && (m = req.url.match(/^\/api\/tasks\/(\d+)$/))) return TASKS[m[1]] ? send(200, TASKS[m[1]]) : send(404, { error: "no" });
  if (req.method === "GET" && (m = req.url.match(/^\/api\/tasks\/(\d+)\/subtasks/))) return send(200, SUBS[m[1]] || []);
  if (req.method === "GET" && (m = req.url.match(/^\/api\/clients\/(\d+)\/workflow/))) return send(200, WORKFLOWS[m[1]] || { steps: [] });
  if (req.method === "GET" && /^\/api\/clients(?:\?|$)/.test(req.url)) return send(200, [{ id: 2264, name: "Beauty Co", isTest: false }]);
  if (req.method === "POST" && /subtasks|\/api\/tasks$/.test(req.url)) return send(200, { id: String(nextId++) });
  if (req.method === "PUT" && /^\/api\/tasks\/\d+$/.test(req.url)) return send(200, { ok: true });
  return send(200, { ok: true });
});

let S;
t("the title decides: only a title starting 'QA Onboarding' starts a run", async () => {
  for (const s of ["QA Onboarding", "QA Onboarding 2", "qa onboarding - Beauty Co", "  QA  Onboarding: second round"]) assert.ok(S.ONBOARDING_QA_TITLE.test(s), s);
  for (const s of ["Onboarding QA", "Pre-Release: QA", "QA: Responsive - Phone", "Complete QA pre-release testing", "Onboarding", "QA Onboardings", "New QA Onboarding"]) assert.ok(!S.ONBOARDING_QA_TITLE.test(s), s);
});
t("refused, without a run: a subtask, a task not assigned to AI, a task with another title", async () => {
  for (const [id, re] of [["502", /subtask/], ["501", /not assigned to AI/], ["503", /not an Onboarding QA task/]]) {
    await assert.rejects(S.startOnboardingQaFromTed(id), (e) => e.ignore && re.test(e.message), id);
  }
});
t("an Onboarding QA task assigned to AI starts one run; a second event while it runs is the same run", async () => {
  const a = await S.startOnboardingQaFromTed("500", { dryRun: true });
  assert.ok(/^onboarding-qa-dry-/.test(a.jobId), JSON.stringify(a));
  const b = await S.startOnboardingQaFromTed("500", { dryRun: true });
  assert.ok(b.dedupe && b.jobId === a.jobId, JSON.stringify(b));
});
t("not before pre-release: an open Pre-Release task stops the run, and the QA task is told which", async () => {
  SUBS["62716"][1].status = "In Progress";
  try {
    const before = calls.length;
    await assert.rejects(S.startOnboardingQaFromTed("505"),
      (e) => e.ignore && /waiting for pre-release: 1 of 2 Pre-Release tasks are not Completed/.test(e.message) && e.preRelease.open[0].title === "Favicon Check");
    const said = calls.slice(before).filter((c) => c.method === "POST" && /^\/api\/tasks\/505\/comments/.test(c.url));
    assert.strictEqual(said.length, 1, JSON.stringify(calls.slice(before).map((c) => c.method + " " + c.url)));
    // Why (with the open tasks under it) and what to do, in plain words (user, 29 Oct 2026).
    assert.ok(said[0].body.includes("<strong>Why:</strong> 1 of 2 pre-release tasks are not Completed yet.</p><ul><li>Favicon Check - In Progress")
      && /back to Not Started, then to In Progress again/.test(said[0].body), said[0].body.slice(0, 400));
    // A dry run is held back the same way but posts nothing.
    const mark = calls.length;
    await assert.rejects(S.startOnboardingQaFromTed("505", { dryRun: true }), (e) => e.ignore && /waiting for pre-release/.test(e.message));
    assert.ok(!calls.slice(mark).some((c) => c.method === "POST"), "a dry run posted to TED");
    // A manual run (force) is for testing and is not held back.
    const forced = await S.startOnboardingQaFromTed("505", { dryRun: true, force: true });
    assert.ok(/^onboarding-qa-dry-/.test(forced.jobId), JSON.stringify(forced));
  } finally { SUBS["62716"][1].status = "Completed"; }
});
t("not before pre-release: a client whose pre-release never ran is told so", async () => {
  await assert.rejects(S.startOnboardingQaFromTed("504", { dryRun: true }), (e) => e.ignore && /pre-release has not run for this client yet/.test(e.message));
});
t("TED's events: only a move to In Progress asks for a run", async () => {
  const skip = (data, extra = {}) => S.qaWebhookSkip({ event: "TASK_UPDATED", data: { id: "86945", ...data }, ...extra });
  // What TED sends when the status is changed on the task page.
  assert.strictEqual(skip({ changedFields: ["status"], status: "In Progress", aiAssigned: true }), "");
  assert.strictEqual(skip({ changedFields: ["status"], status: "in_progress" }), "");
  assert.ok(/moved to Completed/.test(skip({ changedFields: ["status"], status: "Completed" })));
  assert.ok(/only description changed/.test(skip({ changedFields: ["description"], status: "In Progress" })));
  assert.strictEqual(skip({ aiAssigned: false, changedFields: ["status"], status: "In Progress" }), "not assigned to AI");
  // TED's "Test webhook" dialog: the status under trigger, no list of changed fields.
  assert.strictEqual(S.qaWebhookSkip({ event: "TASK_UPDATED", trigger: { taskId: "86945", newStatus: "In Progress" } }), "");
  // Nothing said about the status: TED's own record of the task decides.
  assert.strictEqual(skip({}), "");
});
t("TED's record decides: a task that is not In Progress does not run", async () => {
  TASKS["506"] = { id: "506", title: "QA Onboarding 4", clientId: "2264", clientName: "Beauty Co", aiAssigned: true, parentId: null, status: "Not Started" };
  await assert.rejects(S.startOnboardingQaFromTed("506", { dryRun: true, requireInProgress: true }),
    (e) => e.ignore && /the task is Not Started - QA starts when it is moved to In Progress/.test(e.message));
  TASKS["506"].status = "In Progress";
  const ok = await S.startOnboardingQaFromTed("506", { dryRun: true, requireInProgress: true });
  assert.ok(/^onboarding-qa-dry-/.test(ok.jobId), JSON.stringify(ok));
});
t("a real run says it was picked up at once, then why it did not run, in plain words (user, 29 Oct 2026)", async () => {
  TASKS["507"] = { id: "507", title: "QA Onboarding 5", clientId: "2264", clientName: "Beauty Co", aiAssigned: true, parentId: null, status: "In Progress" };
  const before = calls.length;
  const said = () => calls.slice(before).filter((c) => c.method === "POST" && /^\/api\/tasks\/507\/comments/.test(c.url)).map((c) => JSON.parse(c.body).text || "");
  const { jobId } = await S.startOnboardingQaFromTed("507", { force: true });
  for (let i = 0; i < 100 && !(said().length >= 2 && ["error", "done"].includes((S.JOBS.get(jobId) || {}).status)); i++) await new Promise((r) => setTimeout(r, 50));
  // Picked up first, then why it did not run.
  assert.ok(/the onboarding QA for <strong>Beauty Co<\/strong> has been picked up by Growth99 Studio/.test(said()[0] || "")
    && said()[0].includes(`/job?id=${jobId}`) && /Estimated time: \d+ to \d+ mins, depending on the queue/.test(said()[0]), JSON.stringify(said()));
  const notRun = said()[1] || "";
  assert.ok(notRun.includes("<strong>Onboarding QA for Beauty Co did not run.</strong>")
    && notRun.includes("<strong>Why:</strong> The client&#39;s TED profile has no GitHub repo.".replace("&#39;", "'"))
    && notRun.includes("<strong>To fix:</strong> Add the GitHub repo to the client in TED, then move this task back to Not Started, then to In Progress again.")
    && notRun.includes(`/job?id=${jobId}`), JSON.stringify(said()));
  assert.ok(!said().some((x) => /automated/.test(x)));
});
t("pre-release too: picked up at once, then why it did not run (the team's test repo, not the client's)", async () => {
  const before = calls.length;
  const said = () => calls.slice(before).filter((c) => c.method === "POST" && /^\/api\/tasks\/508\/comments/.test(c.url)).map((c) => JSON.parse(c.body).text || "");
  const job = S.enqueuePerformPrJob({ jobId: "perform-pr-" + Date.now(), siteId: "ted-2264", businessName: "Beauty Co", githubRepo: "G99agency/prodteam",
    themeSlug: "beauty-co", themePath: "resources", muPath: "", liveUrl: "https://prodteam.gogroth.com", tedTaskId: "508" });
  for (let i = 0; i < 100 && !(said().length >= 2 && ["error", "done"].includes(job.status)); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(/^<p>Hi, the pre-release checks for <strong>Beauty Co<\/strong> have been picked up by Growth99 Studio\. Watch the progress here: <a href="[^"]*\/job\?id=perform-pr-\d+">Open job<\/a><\/p><p>Each check will post its result on its own subtask\. No action needed from you\.<\/p><p>Estimated time: \d+ to \d+ mins/.test(said()[0] || ""), JSON.stringify(said()));
  assert.ok((said()[1] || "").startsWith("<p><strong>Pre-release checks for Beauty Co did not run.</strong></p><p><strong>Why:</strong> The GitHub repo in TED (G99agency/prodteam) is the team's test site, not this client's.</p>"
    + "<p><strong>To fix:</strong> Add the client's own GitHub repo in TED, then mark this task Completed again to re-run the checks.</p><p>Details: <a "), JSON.stringify(said()));
});
t("subtasks: the existing 'QA: Responsive ...' is reused, the other checks are created under the task", async () => {
  const job = { businessName: "Beauty Co", qaSubtasks: {} };
  const before = calls.length;
  const made = await S.createOnboardingQaSubtasks(job, "500", S.ONBOARDING_QA_CHECKLIST);
  assert.strictEqual(made.responsive, "601");
  assert.deepStrictEqual(Object.keys(made).sort(), ["client-info", "forms", "images", "readability", "responsive"]);
  const created = calls.slice(before).filter((c) => c.method === "POST");
  assert.strictEqual(created.length, 4, JSON.stringify(calls.slice(before).map((c) => c.method + " " + c.url)));
  assert.ok(created.some((c) => /QA: Readability &(amp;)? Visibility/.test(c.body)), "the fifth check gets its own subtask");
  assert.ok(created.every((c) => /QA: /.test(c.body)), "titled 'QA: <check>'");
});

(async () => {
  await new Promise((r) => ted.listen(0, "127.0.0.1", r));
  process.env.TED_BASE = `http://127.0.0.1:${ted.address().port}`;
  S = require("./server.js");
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message.slice(0, 600)}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
