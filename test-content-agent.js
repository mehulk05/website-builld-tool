// The @TED Content Agent's build-tool half, end to end with stand-ins for TED,
// git and Claude: what the webhook accepts, what a plan run reports, what an
// approved plan becomes as an edit job, and what TED hears as it runs.
//
// No network, no git, no model: every collaborator is a fake handed to
// createContentAgent(), which is exactly the seam server.js uses.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GJ = require("./gitops-json");
const { createContentAgent, splitLocked } = require("./lib/ted/content-agent");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack}`); fail++; }
};

// Same rule as server.js's literalPresent, enough for these fixtures.
const literalPresent = (lit, hay) => String(hay).toLowerCase().includes(String(lit).toLowerCase().trim());

function harness({ work, claudeResult, locked, fetch }) {
  const posted = [], queued = [], edits = [];
  const seen = {};
  const jobs = new Map();
  const d = {
    tedBase: "https://ted.example",
    tedFetchJson: async (p, init) => {
      if (init && init.method === "POST") { posted.push({ path: p, body: JSON.parse(init.body) }); return {}; }
      if (/\/work$/.test(p)) return work;
      throw new Error("unexpected TED read " + p);
    },
    resolveSite: async () => ({
      site: { siteId: "ted-77", businessName: "NUVO", githubRepo: "g99/nuvo", liveUrl: "https://nuvo-beta.example" },
      target: { kind: "classic", themeSlug: "g99-nuvo", themePath: "web/app/themes/g99-nuvo", muPath: "" },
    }),
    resolveDeployBranch: async () => "main",
    cloneDeployBranch: async (repo, dir) => {
      const theme = path.join(dir, "web/app/themes/g99-nuvo");
      fs.mkdirSync(theme, { recursive: true });
      fs.writeFileSync(path.join(theme, "page-botox.php"), "<h1>Botox Treatments in Irvine</h1>\n<p>Book today.</p>");
    },
    jobStep: (job, i, status, detail) => {
      job.steps[i].status = status;
      if (detail != null) job.steps[i].detail = detail;
      api.onStep(job, i, status);
    },
    saveJobs: () => {},
    queueJob: (job) => { queued.push(job); jobs.set(job.draftId, job); return job; },
    enqueueEditJob: (payload) => { const job = { draftId: payload.jobId, type: "edit", payload, status: "queued" }; edits.push(job); return job; },
    findJob: (pred) => [...jobs.values()].find(pred),
    claude: async (parts, opts) => {
      // The agent is told its folder; it writes the result there, as Claude would.
      assert.ok(opts.tools.includes("Read") && !opts.tools.includes("Bash"), "planner must not get Bash");
      const work = opts.addDir;
      // What the planner was given to read, for the tests that check it.
      seen.brief = parts.map((p) => p.text).join("\n");
      seen.liveIndex = fs.existsSync(path.join(work, "live", "INDEX.md")) ? fs.readFileSync(path.join(work, "live", "INDEX.md"), "utf8") : null;
      assert.ok(fs.readFileSync(path.join(work, "REQUEST.md"), "utf8").includes("weekend"), "request reaches the agent");
      assert.ok(fs.existsSync(path.join(work, "PLAN.md")), "rules reach the agent");
      fs.writeFileSync(path.join(work, "out", "result.json"), JSON.stringify(claudeResult));
      return "wrote out/result.json";
    },
    GJ, literalPresent, TEXTUAL: /\.(php|html|css|js|txt|md)$/i,
    undoUrl: (job) => (job.prUrl ? "https://tool.example/undo?t=abc" : null),
    ...(locked ? { lockCheck: async () => locked } : {}),
    ...(fetch ? { fetch } : {}),
  };
  const api = createContentAgent(d);
  // d is the same object the agent holds: a test can add listJobs/queueInfo after creating it.
  return { api, posted, queued, edits, d, seen };
}

const planWork = {
  requestId: 42, action: "plan", taskId: 501, clientId: 77, clientName: "NUVO",
  betaSiteUrl: "https://nuvo-beta.example", scope: "pages",
  pageUrls: ["https://nuvo-beta.example/services/botox"],
  instruction: "Say we offer weekend appointments.", fileText: null, fileNames: [], conversation: [],
  approvedPlan: null, callbackUrl: "https://ted.example/api/content-agent/requests/42/events", requestedBy: "Priya",
};

(async () => {
  console.log("content agent");

  await t("webhook: a plan request queues a content-plan job built from TED's own answer", async () => {
    const h = harness({ work: planWork });
    const out = await h.api.accept({ requestId: 42, action: "apply", instruction: "forged — ignored" });
    assert.strictEqual(h.queued.length, 1);
    const job = h.queued[0];
    assert.strictEqual(job.type, "content-plan");
    assert.strictEqual(out.jobId, job.draftId);
    // The action came from TED, not the body.
    assert.strictEqual(job.payload.contentAgent.action, "plan");
    assert.strictEqual(job.payload.work.instruction, "Say we offer weekend appointments.");
  });

  await t("webhook: the same request twice while queued is one job", async () => {
    const h = harness({ work: planWork });
    const a = await h.api.accept({ requestId: 42 });
    const b = await h.api.accept({ requestId: 42 });
    assert.strictEqual(a.jobId, b.jobId);
    assert.strictEqual(h.queued.length, 1);
  });

  await t("webhook: a callback off TED's origin is refused", async () => {
    const h = harness({ work: { ...planWork, callbackUrl: "https://evil.example/x" } });
    await assert.rejects(() => h.api.accept({ requestId: 42 }), /callback off/);
  });

  await t("webhook: a missing request id is a 400", async () => {
    const h = harness({ work: planWork });
    await assert.rejects(() => h.api.accept({}), (e) => e.status === 400);
  });

  await t("plan: a real before is kept, an invented one is dropped and said so", async () => {
    const h = harness({
      work: planWork,
      claudeResult: {
        type: "plan",
        plan: {
          summary: "2 changes on /services/botox",
          changes: [
            { page: "/services/botox", section: "Intro", action: "replace", before: "Book today.", after: "Book today — weekend appointments available." },
            { page: "/services/botox", section: "Hero", action: "replace", before: "Text that is not there", after: "x" },
          ],
          notApplied: [],
        },
      },
    });
    await h.api.accept({ requestId: 42 });
    await h.api.runPlanJob(h.queued[0]);
    assert.strictEqual(h.queued[0].status, "done");
    const plan = h.posted.find((p) => p.body.type === "plan");
    assert.ok(plan, "a plan was reported");
    assert.strictEqual(plan.path, "/api/content-agent/requests/42/events");
    assert.strictEqual(plan.body.plan.changes.length, 1);
    assert.strictEqual(plan.body.plan.changes[0].before, "Book today.");
    assert.ok(plan.body.plan.notApplied[0].includes("could not be found"));
    // Progress went out once per step state, in order.
    const progress = h.posted.filter((p) => p.body.type === "progress");
    assert.strictEqual(progress.filter((p) => p.body.step === "content-plan-2" && p.body.stepStatus === "running").length, 1);
    assert.ok(progress.some((p) => p.body.step === "content-plan-3" && p.body.stepStatus === "done"));
  });

  await t("plan: nothing placeable becomes a question, not an empty plan", async () => {
    const h = harness({
      work: planWork,
      claudeResult: { type: "plan", plan: { changes: [{ action: "replace", before: "nowhere", after: "y", page: "/services/botox" }] } },
    });
    await h.api.accept({ requestId: 42 });
    await h.api.runPlanJob(h.queued[0]);
    const q = h.posted.find((p) => p.body.type === "question");
    assert.ok(q && /couldn't place/.test(q.body.question.text));
  });

  await t("plan: Claude's own question is passed through", async () => {
    const h = harness({
      work: planWork,
      claudeResult: { type: "question", question: { text: "Hero or footer?", options: ["Hero", "Footer", "Both"] } },
    });
    await h.api.accept({ requestId: 42 });
    await h.api.runPlanJob(h.queued[0]);
    const q = h.posted.find((p) => p.body.type === "question");
    assert.deepStrictEqual(q.body.question.options, ["Hero", "Footer", "Both"]);
  });

  await t("plan: no readable result is reported as failed", async () => {
    const h = harness({ work: planWork, claudeResult: null });
    await h.api.accept({ requestId: 42 });
    const job = h.queued[0];
    // Claude writes "null": valid JSON, but neither a plan nor a question.
    await h.api.runPlanJob(job);
    assert.strictEqual(job.status, "error");
    assert.ok(/wrote no plan or question/.test(h.posted.find((p) => p.body.type === "failed").body.error));
  });

  await t("apply: the approved plan becomes an exact-swap work order on an edit job", async () => {
    const approvedPlan = {
      summary: "1 change",
      changes: [
        { page: "/services/botox", section: "Intro", action: "replace", before: "Book today.", after: "Book today — weekends too." },
        { page: "/services/botox", section: "FAQ", action: "add", before: null, after: "Q: Weekends? A: Yes." },
      ],
      notApplied: [],
    };
    const h = harness({ work: { ...planWork, action: "apply", approvedPlan } });
    const out = await h.api.accept({ requestId: 42 });
    assert.strictEqual(h.edits.length, 1);
    const P = h.edits[0].payload;
    assert.strictEqual(out.jobId, P.jobId);
    assert.strictEqual(P.source, "ted-content");
    assert.strictEqual(P.forceApproval, false);
    assert.strictEqual(P.workOrder.changes[0].replaces, "Book today.");
    assert.strictEqual(P.workOrder.changes[0].literal, "Book today — weekends too.");
    assert.ok(!P.workOrder.changes[1].replaces && P.workOrder.changes[1].literal === "Q: Weekends? A: Yes.");
    // No TED task/subtask id: the ordinary TED outcome comment must stay silent.
    assert.ok(!P.tedTaskId && !P.tedSubtaskId);
  });

  await t("apply: finishing reports done with the PR and an undo link", async () => {
    const approvedPlan = { summary: "1 change", changes: [{ page: "/services/botox", action: "replace", before: "Book today.", after: "Now" }] };
    const h = harness({ work: { ...planWork, action: "apply", approvedPlan } });
    await h.api.accept({ requestId: 42 });
    const job = h.edits[0];
    Object.assign(job, { status: "done", prUrl: "https://github.com/g99/nuvo/pull/9", editSummary: "Swapped 1 text." });
    h.api.onFinished(job);
    await new Promise((r) => setImmediate(r));
    const done = h.posted.find((p) => p.body.type === "done");
    assert.strictEqual(done.body.result.previewUrl, "https://nuvo-beta.example/services/botox");
    assert.strictEqual(done.body.result.undoUrl, "https://tool.example/undo?t=abc");
  });

  await t("apply: a failed edit job reports failed with its error", async () => {
    const approvedPlan = { changes: [{ action: "replace", before: "a", after: "b" }] };
    const h = harness({ work: { ...planWork, action: "apply", approvedPlan } });
    await h.api.accept({ requestId: 42 });
    Object.assign(h.edits[0], { status: "error", error: "CI failed twice" });
    h.api.onFinished(h.edits[0]);
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(h.posted.find((p) => p.body.type === "failed").body.error, "CI failed twice");
  });

  await t("report: TED rate-limiting the plan twice does not lose it (prod request 8)", async () => {
    const h = harness({ work: planWork, claudeResult: { type: "question", question: { text: "Which one?", options: [] } } });
    await h.api.accept({ requestId: 42 });
    // A TED that answers 429 to the first two tries at the outcome, like prod did.
    const posted = h.posted;
    let refusals = 2;
    const job = h.queued[0];
    const realPush = posted.push.bind(posted);
    posted.push = (entry) => {
      if (entry.body.type === "question" && refusals-- > 0) {
        throw new Error('HTTP 429: {"error":"rate_limited","message":"API token request rate exceeded. Retry after 1s."}');
      }
      return realPush(entry);
    };
    await h.api.runPlanJob(job);
    assert.strictEqual(posted.filter((p) => p.body.type === "question").length, 1, "the question got through after two 429s");
  });

  // NUVO, 2026-10-09: a Content Agent edit changed the approved /about/ and every approval reset.
  await t("locked: changes on an approved page are refused with the reason; the rest are kept", async () => {
    const changes = [{ page: "/about/", action: "replace", before: "a", after: "b" }, { page: "https://nuvo-beta.example/services/botox", action: "replace", before: "c", after: "d" },
      { page: "/", action: "add", after: "e" }];
    const r = splitLocked(changes, ["about", "home"]);
    assert.deepStrictEqual(r.kept.map((c) => c.after), ["d"]);
    assert.deepStrictEqual(r.refused, ["/about/: approved — unapprove it in TED first.", "/: approved — unapprove it in TED first."]);
    assert.strictEqual(splitLocked(changes, []).kept.length, 3, "nothing locked keeps everything");
  });

  await t("locked: the plan lists an approved page under notApplied, not as a change", async () => {
    const h = harness({ work: planWork, locked: [{ slug: "services/botox", whole: true }, { slug: "contact", whole: false }] });
    await h.api.accept({ requestId: 42 });
    assert.deepStrictEqual(h.queued[0].payload.contentAgent.lockedPages, ["services/botox"], "only wholly approved pages are locked");
    const checked = h.api.check({ type: "plan", plan: { changes: [
      { page: "/services/botox", action: "replace", before: "Book today.", after: "x" }, { page: "/contact/", action: "add", after: "y" }] } },
      [{ content: "Book today." }], null, h.queued[0].payload.contentAgent.lockedPages);
    assert.strictEqual(checked.type, "plan");
    assert.deepStrictEqual(checked.plan.changes.map((c) => c.page), ["/contact/"]);
    assert.ok(checked.plan.notApplied.includes("/services/botox/: approved — unapprove it in TED first."), checked.plan.notApplied.join(" | "));
  });

  await t("locked: an approved plan whose only page was approved since is refused at apply", async () => {
    const approvedPlan = { summary: "1", changes: [{ page: "/about/", action: "replace", before: "a", after: "b" }] };
    const h = harness({ work: { ...planWork, action: "apply", approvedPlan }, locked: [{ slug: "about", whole: true }] });
    await assert.rejects(() => h.api.accept({ requestId: 42 }), (e) => e.status === 409 && /unapprove it in TED first/.test(e.message));
    assert.strictEqual(h.edits.length, 0);
  });

  await t("plan: the planner gets the named page as the beta site serves it (after redirects) and is told to read it", async () => {
    // Contour re-test (2026-11-21): two copies of /sciton-bbl/ in the files; the agent had to ask which one is live.
    const fetch = async (url) => {
      const p = new URL(url).pathname;
      if (p === "/services/botox") return { status: 301, ok: false, headers: { get: () => "/portfolio/botox/" }, text: async () => "" };
      if (p === "/portfolio/botox/") return { status: 200, ok: true, headers: { get: () => null }, text: async () => "<main><h1>Botox in Irvine</h1><p>Book today.</p></main>" };
      return { status: 404, ok: false, headers: { get: () => null }, text: async () => "" };
    };
    const h = harness({ work: planWork, fetch, claudeResult: { type: "plan", plan: { summary: "1", notApplied: [],
      changes: [{ page: "/services/botox", section: "Intro", action: "replace", before: "Book today.", after: "Book today — weekend appointments available." }] } } });
    await h.api.accept({ requestId: 42 });
    await h.api.runPlanJob(h.queued[0]);
    assert.strictEqual(h.queued[0].status, "done");
    assert.ok(h.seen.liveIndex && h.seen.liveIndex.includes("| /services/botox | /portfolio/botox/ | 200 |"), String(h.seen.liveIndex));
    assert.ok(h.seen.liveIndex.includes("is redirected to /portfolio/botox/"));
    assert.ok(/live\/INDEX\.md/.test(h.seen.brief), "the brief tells the planner to read it");
    assert.match(h.queued[0].steps[1].detail, /1 of 1 live page/);
  });

  await t("plan: without a fetch (or a page that cannot be read) the plan is made from the files as before", async () => {
    const h = harness({ work: planWork, claudeResult: { type: "plan", plan: { summary: "1", notApplied: [],
      changes: [{ page: "/services/botox", section: "Intro", action: "replace", before: "Book today.", after: "Book now." }] } } });
    await h.api.accept({ requestId: 42 });
    await h.api.runPlanJob(h.queued[0]);
    assert.strictEqual(h.queued[0].status, "done");
    assert.strictEqual(h.seen.liveIndex, null);
    assert.doesNotMatch(h.queued[0].steps[1].detail, /live page/);
  });

  await t("heartbeat: a queued job tells TED how many jobs are ahead, then marks the wait done when it starts", async () => {
    const h = harness({ work: planWork });
    await h.api.accept({ requestId: 42 });
    const job = h.queued[0];
    // Contour 2026-11-19: re-plans waited behind other jobs on the site and TED failed them for silence.
    h.d.listJobs = () => [job];
    h.d.queueInfo = (j) => (j === job ? { ahead: 2 } : { ahead: 0 });
    h.api.heartbeat();
    await new Promise((r) => setImmediate(r));
    const waiting = h.posted.find((p) => p.body.step === "content-plan-queue");
    assert.ok(waiting, "a queued job reports a waiting step");
    assert.strictEqual(waiting.body.type, "progress");
    assert.strictEqual(waiting.body.stepStatus, "running");
    assert.strictEqual(waiting.body.label, "Waiting for 2 other jobs on this site to finish");

    h.posted.length = 0;
    job.status = "running";
    h.d.jobStep(job, 0, "running", "Cloning");
    await new Promise((r) => setImmediate(r));
    assert.deepStrictEqual(h.posted.map((p) => `${p.body.step}:${p.body.stepStatus}`),
      ["content-plan-queue:done", "content-plan-0:running"], "the wait ends before the first step shows");
  });

  await t("heartbeat: a running job re-reports its current step so a long step is not read as silence", async () => {
    const h = harness({ work: planWork });
    await h.api.accept({ requestId: 42 });
    const job = h.queued[0];
    job.status = "running";
    h.d.jobStep(job, 0, "done");
    h.d.jobStep(job, 1, "done");
    h.d.jobStep(job, 2, "running");
    await new Promise((r) => setImmediate(r));
    h.posted.length = 0;
    // A finished job and a job that is not this agent's say nothing.
    h.d.listJobs = () => [job, { status: "running", steps: [{ status: "running", label: "x" }], payload: {} },
      { ...job, draftId: "done-1", status: "done" }];
    h.api.heartbeat();
    await new Promise((r) => setImmediate(r));
    assert.deepStrictEqual(h.posted.map((p) => `${p.body.step}:${p.body.stepStatus}`), ["content-plan-2:running"]);
    assert.strictEqual(h.posted[0].body.label, "Find the changes (Claude)");
  });

  await t("heartbeat: one job ahead reads in the singular; none ahead reads as a free slot", async () => {
    for (const [ahead, label] of [[1, "Waiting for 1 other job on this site to finish"], [0, "Waiting for a free slot in the build tool"]]) {
      const h = harness({ work: planWork });
      await h.api.accept({ requestId: 42 });
      h.d.listJobs = () => [h.queued[0]];
      h.d.queueInfo = () => ({ ahead });
      h.api.heartbeat();
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(h.posted.find((p) => p.body.step === "content-plan-queue").body.label, label);
    }
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
