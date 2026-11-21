// The @TED Content Agent's build-tool half.
//
// TED owns the request, the approval and the conversation. This file does the
// two things only the build tool can:
//
//   plan  — clone the client's site, let Claude read it and write down exactly
//           which text changes where (or ask a question), and report that back.
//           Nothing is changed. The planning knowledge lives in PLAN.md, not in
//           code — improve the plans by editing that file.
//   apply — once a person approved the plan in TED, hand its before -> after
//           pairs to the ordinary edit job as a work order. That job already
//           swaps text in code, opens the PR, waits for CI, merges and deploys.
//
// TED's webhook carries only a request id. The work itself is read back from
// TED with this tool's API token, so a forged webhook can at most start work a
// person already queued or approved in TED — never supply an instruction.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { applyOutcome, resultSummary } = require("./outcome");
const GUIDES = require("./guidelines");
const WRITER = require("./writer-pass");
const LIVE = require("./live-pages");
const { pageKey } = require("../../gitops/revised-pages");

const KIT = __dirname;
const PLAN_STEPS = ["Pull the latest site", "Read the pages", "Find the changes (Claude)", "Check the plan"];
// A page's text is read whole; this caps the site handed to Claude so a site with
// hundreds of posts cannot become an unbounded prompt. Pages come first (see
// gitops-json TIERS), so the cap only ever drops the least likely content.
const MAX_SITE_BYTES = 3000000;
const PLAN_TIMEOUT_MS = 900000;
// TED fails a request it hears nothing about for 15 minutes while planning, 45 while applying. A job
// waiting behind another on the same site, or sitting in one long step (Claude, CI, the deploy wait),
// sent nothing all that time: Contour (2026-11-19) had four re-plans wait behind other jobs, TED failed
// them at 15 minutes, then they ran here and TED ignored the plans. Every live job says so this often.
const HEARTBEAT_MS = 5 * 60 * 1000;
// Long enough for TED to have recorded the webhook's answer (it marks the request sent only then).
const FIRST_QUEUE_NOTE_MS = 30 * 1000;
// Downloaded guideline files, by hash. Only saves downloads: TED's list decides what is used.
const GUIDELINE_CACHE = path.join(os.tmpdir(), "g99-content-guidelines");

/**
 * @param {object} d  collaborators from server.js
 * @param {string}   d.tedBase          TED's origin; every TED call and callback must be on it
 * @param {Function} d.tedFetchJson     (path, init) => Promise<object>, authenticated as this tool
 * @param {Function} d.tedFetchRaw      (path) => Promise<{status, body: Buffer}>, authenticated GET; never throws on HTTP status
 * @param {Function} d.resolveSite      (clientId, clientName) => Promise<{site, target}>
 * @param {Function} d.resolveDeployBranch, d.cloneDeployBranch
 * @param {Function} d.jobStep, d.saveJobs
 * @param {Function} d.queueJob         (job) => job — adds a prepared job to the queue
 * @param {Function} d.enqueueEditJob   (payload) => job
 * @param {Function} d.findJob          (predicate) => job|undefined
 * @param {Function} [d.fetch]          WHATWG fetch; with it, a plan reads the named pages off the beta site (live-pages.js)
 * @param {Function} [d.listJobs]       () => job[] — every job; with it, live jobs report a heartbeat to TED
 * @param {Function} [d.queueInfo]      (job) => {ahead} — jobs on the same site running or queued before it
 * @param {Function} d.claude           (parts, opts) => Promise<string>
 * @param {object}   d.GJ               gitops-json
 * @param {Function} d.literalPresent   (text, haystack) => boolean
 * @param {RegExp}   d.TEXTUAL          which theme files are text
 * @param {Function} d.undoUrl          (job) => string|null
 */
function createContentAgent(d) {
  const tedOrigin = new URL(d.tedBase).origin;

  // ── TED ─────────────────────────────────────────────────────────────────

  // One chain of reports per job. Progress is reported fire-and-forget from
  // jobStep(), so two quick step changes used to race: "running" could reach
  // TED after "done" and leave the card showing a finished step as running.
  const chains = new Map();
  function report(job, event) {
    const prev = chains.get(job.draftId) || Promise.resolve();
    const next = prev.then(() => send(job, event));
    chains.set(job.draftId, next);
    next.then(() => { if (chains.get(job.draftId) === next) chains.delete(job.draftId); });
    return next;
  }

  async function send(job, event) {
    const ca = job.payload && job.payload.contentAgent;
    if (!ca) return;
    // The callback comes from TED's own answer, but it is still checked: this
    // token must never be sent anywhere that is not TED.
    if (new URL(ca.callbackUrl).origin !== tedOrigin) {
      console.warn(`content-agent: refused callback ${ca.callbackUrl} — not on ${tedOrigin}`);
      return;
    }
    const pathPart = new URL(ca.callbackUrl).pathname;
    // This tool's TED token is shared with every other TED call it makes, and TED
    // rate-limits per token (429 "Retry after Ns"). Request 8 on prod lost its plan
    // to a single 429 and sat in "planning" for good. So a busy or restarting TED is
    // waited out: briefly for a progress step (a later step supersedes it), for up
    // to about two minutes for the outcome a person is waiting on.
    const outcome = event.type !== "progress";
    const attempts = outcome ? 8 : 3;
    for (let n = 1; n <= attempts; n++) {
      try {
        await d.tedFetchJson(pathPart, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jobId: job.draftId, ...event }),
        });
        return;
      } catch (e) {
        const msg = String(e.message || e);
        const status = Number((msg.match(/^HTTP (\d{3})/) || [])[1]) || 0;
        // 4xx other than 429 is TED refusing this report (a late event, a bad field): retrying cannot help.
        const retryable = status === 429 || status >= 500 || status === 0;
        if (!retryable || n === attempts) {
          console.warn(`content-agent: TED ${event.type} report for request ${ca.requestId} failed after ${n} attempt(s): ${msg}`);
          return;
        }
        const hinted = Number((msg.match(/Retry after (\d+)s/i) || [])[1]);
        const waitMs = Math.min(30000, Math.max(hinted ? hinted * 1000 : 0, 1000 * 2 ** (n - 1)));
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }

  // ── Waiting and long steps ──────────────────────────────────────────────

  function queueLabel(job) {
    const q = d.queueInfo ? d.queueInfo(job) : null;
    const ahead = q && q.ahead > 0 ? q.ahead : 0;
    return ahead ? `Waiting for ${ahead} other job${ahead === 1 ? "" : "s"} on this site to finish`
      : "Waiting for a free slot in the build tool";
  }

  /** A queued job of this agent: TED shows where it is in line, and its clock restarts. */
  function reportQueued(job) {
    if (!job.payload || !job.payload.contentAgent || job.status !== "queued") return;
    job.contentAgentQueued = true;
    report(job, { type: "progress", step: `${job.type}-queue`, label: queueLabel(job), stepStatus: "running" });
  }

  /** Every queued or running job of this agent says it is alive (see HEARTBEAT_MS). */
  function heartbeat() {
    for (const job of d.listJobs ? d.listJobs() : []) {
      if (!job.payload || !job.payload.contentAgent || !Array.isArray(job.steps)) continue;
      if (job.status === "queued") { reportQueued(job); continue; }
      if (job.status !== "running") continue;
      const i = job.steps.findIndex((s) => s.status === "running");
      if (i >= 0) report(job, { type: "progress", step: `${job.type}-${i}`, label: job.steps[i].label, stepStatus: "running" });
    }
  }
  if (d.listJobs) {
    const timer = setInterval(heartbeat, HEARTBEAT_MS);
    if (timer.unref) timer.unref();
  }

  /** Called from jobStep() for every job; reports only this agent's jobs, once per step state. */
  function onStep(job, i, status) {
    if (!job.payload || !job.payload.contentAgent || !job.steps[i]) return;
    const state = status === "error" ? "failed" : status;
    if (!["running", "done", "failed", "skipped"].includes(state)) return;
    // Its turn came: the waiting line on TED's card is finished, before the first step shows as running.
    if (job.contentAgentQueued) {
      job.contentAgentQueued = false;
      report(job, { type: "progress", step: `${job.type}-queue`, label: "Waited for its turn", stepStatus: "done" });
    }
    job.contentAgentReported = job.contentAgentReported || {};
    const key = `${job.type}-${i}`;
    if (job.contentAgentReported[key] === state) return;
    job.contentAgentReported[key] = state;
    report(job, { type: "progress", step: key, label: job.steps[i].label, stepStatus: state });
  }

  /** Called once when any job finishes; reports the outcome of an apply. */
  function onFinished(job) {
    const P = job.payload || {};
    if (!P.contentAgent || job.type !== "edit") return;
    if (job.status === "done") {
      const plan = P.contentAgent.plan || {};
      // What the job's own check found, change by change - never the whole plan on faith.
      const outcome = applyOutcome(plan, job.verification);
      if (outcome.allMissed) {
        report(job, { type: "failed", error: `None of the ${outcome.missed.length} change(s) could be made on the page. ${outcome.notApplied.filter((n) => n.startsWith("Not made")).slice(0, 3).join(" ")}` });
        return;
      }
      const first = (plan.changes || [])[0];
      const preview = P.liveUrl && first && first.page ? P.liveUrl.replace(/\/$/, "") + first.page : P.liveUrl || null;
      report(job, {
        type: "done",
        result: {
          // The approved plan's own words, which the person already read — the edit job's
          // summary names internal files ("elementor.json::doc"). A rehearsal says so, because
          // "done" must never read as "live" when nothing was published.
          // "Nothing needed changing" and "not checked yet" are said, not reported as a plain done.
          summary: resultSummary(plan, outcome, { noChange: !!job.noChange, rehearsal: /^local rehearsal/i.test(job.editSummary || ""), editSummary: job.editSummary }),
          changes: job.noChange ? [] : [...outcome.made, ...outcome.unchecked],
          notApplied: outcome.notApplied,
          previewUrl: preview,
          prUrl: job.prUrl || null,
          undoUrl: d.undoUrl(job),
        },
      });
      // The edit went to the repository, not through the page history, so the content registry
      // would not know the page changed. Let the server re-read the pages it touched.
      if (d.onApplied) Promise.resolve(d.onApplied({ job, plan, tell: (e) => report(job, e) })).catch((e) => console.warn("content-agent: page refresh after apply failed:", e.message));
    } else if (job.status === "error" || job.status === "cancelled") {
      report(job, { type: "failed", error: job.error || `The edit job was ${job.status}.` });
    }
  }

  // ── The webhook ─────────────────────────────────────────────────────────

  /**
   * TED says request N has work. Reads the work from TED, resolves the site and
   * queues the job. Returns {jobId}; throws with .status for the HTTP answer.
   */
  async function accept(body) {
    const requestId = Number(body && body.requestId);
    if (!Number.isInteger(requestId) || requestId <= 0) throw Object.assign(new Error("requestId is required"), { status: 400 });
    let work = await d.tedFetchJson(`/api/content-agent/requests/${requestId}/work`);
    if (!work || !work.action) throw Object.assign(new Error(`TED returned no work for request ${requestId}`), { status: 409 });
    if (new URL(work.callbackUrl).origin !== tedOrigin) {
      throw Object.assign(new Error(`request ${requestId} names a callback off ${tedOrigin}`), { status: 409 });
    }
    // Discarded in TED while it runs here: stop it now instead of letting it finish (TED feedback
    // 2026-10-13: a cancelled request kept running and held the page for 20+ minutes).
    if (work.action === "cancel") {
      const stopped = d.stopJobs ? d.stopJobs((j) => j.payload && j.payload.contentAgent
        && j.payload.contentAgent.requestId === requestId && (j.status === "queued" || j.status === "running")) : [];
      console.log(`content agent: request ${requestId} discarded in TED — stopped ${stopped.length ? stopped.join(", ") : "nothing (no run in progress)"}`);
      return { stopped };
    }
    // One live job per request and action: TED retries a send it did not see answered.
    const existing = d.findJob((j) => j.payload && j.payload.contentAgent
      && j.payload.contentAgent.requestId === requestId && j.payload.contentAgent.action === work.action
      && (j.status === "queued" || j.status === "running"));
    if (existing) return { jobId: existing.draftId, dedupe: true };

    const { site, target } = await d.resolveSite(work.clientId, work.clientName);
    // Approved content is locked by the content team: no agent edits until someone unapproves it.
    // lockCheck refuses a request whose every page is approved; the approved pages of a wider request
    // are kept here so the plan leaves them out (NUVO, 2026-10-09: an edit changed the approved /about/).
    const locked = (d.lockCheck && await d.lockCheck(work, site)) || [];
    const lockedPages = locked.filter((l) => l && l.whole).map((l) => pageKey(l.slug));
    const contentAgent = { requestId, action: work.action, callbackUrl: work.callbackUrl, taskId: work.taskId, lockedPages };
    if (work.action === "apply" && work.approvedPlan && lockedPages.length) {
      // Approved in TED after this plan was approved: those changes wait until the page is unapproved.
      const split = splitLocked(work.approvedPlan.changes || [], lockedPages);
      if (!split.kept.length) throw Object.assign(new Error(split.refused.join(" ")), { status: 409 });
      work = { ...work, approvedPlan: { ...work.approvedPlan, changes: split.kept } };
    }
    // A job that has to wait says so once TED has taken the answer, then on every heartbeat.
    const noteIfQueued = (job) => { const t = setTimeout(() => reportQueued(job), FIRST_QUEUE_NOTE_MS); if (t.unref) t.unref(); return job; };
    if (work.action === "plan") {
      const job = noteIfQueued(d.queueJob(newPlanJob(work, site, target, contentAgent)));
      return { jobId: job.draftId };
    }
    if (work.action === "apply") {
      if (!work.approvedPlan || !(work.approvedPlan.changes || []).length) {
        throw Object.assign(new Error(`request ${requestId} has no approved changes to apply`), { status: 409 });
      }
      const job = noteIfQueued(d.enqueueEditJob(applyPayload(work, site, target, { ...contentAgent, plan: work.approvedPlan })));
      return { jobId: job.draftId };
    }
    throw Object.assign(new Error(`unknown action "${work.action}"`), { status: 400 });
  }

  // ── Plan ────────────────────────────────────────────────────────────────

  function newPlanJob(work, site, target, contentAgent) {
    return {
      type: "content-plan",
      draftId: `cplan-${work.requestId}-${Date.now()}`, businessId: null,
      businessName: site.businessName,
      status: "queued", currentStep: 0,
      steps: PLAN_STEPS.map((label) => ({ label, status: "pending", detail: "" })),
      payload: {
        contentAgent, work,
        siteId: site.siteId, githubRepo: site.githubRepo, liveUrl: site.liveUrl || "",
        // The run is filed under its client by the beta site (history db saveJobRun reads
        // betaSiteUrl, not liveUrl); without it the client screen never lists it.
        betaSiteUrl: site.liveUrl || "",
        kind: target.kind, themePath: target.themePath,
      },
      error: null, cost: { gemini: 0, stitch: 0 }, cancelRequested: false,
      createdAt: new Date().toISOString(), startedAt: null, finishedAt: null,
    };
  }

  async function runPlanJob(job) {
    job.status = "running";
    job.startedAt = new Date().toISOString();
    const P = job.payload;
    const tmp = path.join(os.tmpdir(), `g99-content-${job.draftId}`);
    const work = path.join(os.tmpdir(), "g99-content-agent", job.draftId).replace(/\\/g, "/");
    try {
      d.jobStep(job, 0, "running", `Cloning ${P.githubRepo}`);
      const base = await d.resolveDeployBranch(P.githubRepo);
      await d.cloneDeployBranch(P.githubRepo, tmp, base);
      d.jobStep(job, 0, "done", `Latest content from ${base}`);

      d.jobStep(job, 1, "running", "Reading the pages…");
      const site = siteText(tmp, P);
      if (!site.length) throw new Error("no page content found in the site's repository");
      // The client's own words about how they sound and what they do (onboarding), so new
      // wording matches them and not a generic voice. Missing answers leave the section out.
      const voice = d.clientVoice ? await d.clientVoice((P.work && P.work.betaSiteUrl) || P.betaSiteUrl).catch(() => null) : null;
      writeWorkFolder(work, P.work, site, voice);
      // The named pages as visitors see them (after redirects), so the plan edits the copy that is live and can
      // check the live wording. Read only when server.js hands a fetch; a page that cannot be read changes nothing.
      const livePages = d.fetch ? await LIVE.readLivePages(P.work.pageUrls, { betaSiteUrl: P.work.betaSiteUrl, fetchImpl: d.fetch }) : [];
      const liveRead = LIVE.writeLiveFolder(work, livePages);
      // The guidelines that are on in TED right now, as files Claude opens itself.
      const guides = await GUIDES.prepareGuidelines({
        work: P.work, fetchRaw: d.tedFetchRaw, cacheDir: GUIDELINE_CACHE, workDir: work,
      }).catch((e) => ({ files: [], missing: [], note: `Guidelines not loaded: ${String(e.message || e).slice(0, 120)}. This plan was made without them.`, pruned: 0 }));
      job.guidelines = { given: guides.files.map((f) => f.name), missing: guides.missing, note: guides.note, pruned: guides.pruned };
      d.jobStep(job, 1, "done", `${site.length} page section(s) read`
        + (livePages.length ? ` · ${liveRead} of ${livePages.length} live page(s)` : "")
        + (guides.files.length ? ` · ${guides.files.length} guideline(s)` : "") + (guides.note ? " · " + guides.note : ""));

      d.jobStep(job, 2, "running", "Claude is reading the pages and the request…");
      const reply = await d.claude([{ text: brief(work) }], {
        tools: "Read,Glob,Grep,Write",   // reads the site, writes only out/result.json — no Bash, no web
        permissionMode: "acceptEdits",
        addDir: work,
        timeoutMs: PLAN_TIMEOUT_MS,
      });
      let result;
      try {
        result = JSON.parse(fs.readFileSync(path.join(work, "out", "result.json"), "utf8"));
      } catch (e) {
        throw new Error(`Claude did not write a readable plan (${e.message}). Reply: ${String(reply).slice(0, 200)}`);
      }
      if (!result || typeof result !== "object") {
        throw new Error(`Claude wrote no plan or question. Reply: ${String(reply).slice(0, 200)}`);
      }
      // Long requests: code measures which points of the request the plan accounts for, and Claude gets
      // repair turns (in parts) for the ones it skipped. Whatever is still missing is listed, never dropped silently.
      if (result.type === "plan" && result.plan) {
        const pts = requestPoints([P.work && P.work.instruction, P.work && P.work.fileText].filter(Boolean).join("\n"));
        let missing = uncoveredPoints(pts, result.plan);
        for (let turn = 0; pts.length >= LONG_REQUEST_POINTS && missing.length && turn < 4; turn++) {
          const part = missing.slice(0, 20);
          d.jobStep(job, 2, "running", `Long request: ${pts.length - missing.length} of ${pts.length} points planned — planning ${part.length} more…`);
          fs.writeFileSync(path.join(work, "out", "MISSING.md"), ["# Points of the request the plan does not cover yet", "",
            ...part.map((p, i) => `${i + 1}. ${p}`), ""].join("\n"));
          await d.claude([{ text: repairBrief(work) }], { tools: "Read,Glob,Grep,Write", permissionMode: "acceptEdits", addDir: work, timeoutMs: PLAN_TIMEOUT_MS });
          try {
            const next = JSON.parse(fs.readFileSync(path.join(work, "out", "result.json"), "utf8"));
            if (next && next.type === "plan" && next.plan && (next.plan.changes || []).length >= (result.plan.changes || []).length) result = next;
          } catch (e) { console.warn(`content-agent: repair turn left no readable plan: ${e.message}`); }
          const still = uncoveredPoints(pts, result.plan);
          if (still.length >= missing.length) { missing = still; break; }
          missing = still;
        }
        if (pts.length >= LONG_REQUEST_POINTS && missing.length) {
          result.plan.notApplied = [...(result.plan.notApplied || []),
            ...missing.map((p) => `Not planned — please check: "${p.slice(0, 160)}"`)];
        }
        if (pts.length >= LONG_REQUEST_POINTS) job.coverage = { points: pts.length, missing: missing.length };
      }
      d.jobStep(job, 2, "done", result.type === "question" ? "Needs one detail" : `${((result.plan || {}).changes || []).length} change(s) proposed`
        + (job.coverage ? ` · ${job.coverage.points - job.coverage.missing} of ${job.coverage.points} request points covered` : ""));

      d.jobStep(job, 3, "running", "Checking every change is really on the page…");
      const asked = [P.work && P.work.instruction, ...((P.work && P.work.conversation) || []).map((e) => e && e.message)].filter(Boolean).join("\n");
      const checked = check(result, site, guides, (P.contentAgent || {}).lockedPages, asked);
      // The person may have answered while this run was planning (tedtest request 59, 2026-10-22: a run that
      // started 6 s before the answer posted its question again). TED has queued a new run with the answer;
      // this run's question is stale and is not posted.
      if (checked.type === "question" && P.work && P.work.requestId) {
        if (await answeredSince(P.work, (path) => d.tedFetchJson(path))) {
          job.contentAgentResult = { type: "superseded" };
          d.jobStep(job, 3, "done", "Answered meanwhile — a new run plans with the answer");
          job.status = "done";
          job.finishedAt = new Date().toISOString();
          d.saveJobs();
          console.log(`content-agent: ${job.draftId} question not posted — request ${P.work.requestId} was answered during the run`);
          return;
        }
      }
      // Writing agent chosen in TED: Claude (default) or our G99 Writer for the new words.
      job.writer = { requested: WRITER.writerOf(P.work) };
      if (checked.type === "plan" && job.writer.requested === "g99-writer" && d.writer) {
        d.jobStep(job, 3, "running", "G99 Writer is writing the new words…");
        let rules = "";
        try { rules = fs.readFileSync(path.join(work, "guidelines", "INSTRUCTIONS.md"), "utf8"); } catch { /* no instructions given */ }
        job.writer = await WRITER.writerPass(checked.plan, { writerCall: d.writer.writerCall, available: d.writer.available, asked, rules });
        checked.plan.writer = job.writer;
      } else if (checked.type === "plan") {
        checked.plan.changes.forEach((c) => { if (c.after) c.writtenBy = "claude"; });
        checked.plan.writer = { requested: "claude", used: 0, kept: 0, notes: [] };
      }
      job.contentAgentResult = checked;
      d.jobStep(job, 3, "done", checked.type === "question" ? "Asking the requester" : `${checked.plan.changes.length} change(s) confirmed`
        + (job.writer.requested === "g99-writer" ? ` · G99 Writer wrote ${job.writer.used}, Claude kept ${job.writer.kept}` : ""));
      job.status = "done";
      job.finishedAt = new Date().toISOString();
      d.saveJobs();
      await report(job, checked);
    } catch (e) {
      job.status = "error";
      job.error = String(e.message || e);
      job.finishedAt = new Date().toISOString();
      const i = job.steps.findIndex((s) => s.status === "running");
      if (i >= 0) d.jobStep(job, i, "error", job.error);
      d.saveJobs();
      console.warn(`content-agent: plan ${job.draftId} failed: ${job.error}`);
      await report(job, { type: "failed", error: `Could not plan this change: ${job.error}` });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  /** The site as readable text: [{rel, content}], one entry per page section. */
  function siteText(root, P) {
    if (d.GJ.isGitopsRoot(root)) {
      return d.GJ.expandResources(root, { prompt: P.work.instruction, maxBytes: MAX_SITE_BYTES }).source;
    }
    const out = [];
    let used = 0;
    const walk = (abs, rel) => {
      for (const f of fs.readdirSync(abs)) {
        const a = path.join(abs, f), r = `${rel}/${f}`;
        const st = fs.statSync(a);
        if (st.isDirectory()) { if (!/^(node_modules|vendor|\.git)$/.test(f)) walk(a, r); continue; }
        if (!d.TEXTUAL.test(f) || /\.(css|js)$/i.test(f) || st.size > 400000 || used + st.size > MAX_SITE_BYTES) continue;
        used += st.size;
        out.push({ rel: r, content: fs.readFileSync(a, "utf8") });
      }
    };
    const theme = path.join(root, P.themePath || "");
    if (fs.existsSync(theme)) walk(theme, P.themePath);
    return out;
  }

  function writeWorkFolder(work, w, site, voice) {
    fs.mkdirSync(path.join(work, "site"), { recursive: true });
    fs.mkdirSync(path.join(work, "out"), { recursive: true });
    fs.copyFileSync(path.join(KIT, "PLAN.md"), path.join(work, "PLAN.md"));
    fs.copyFileSync(path.join(KIT, "TRADEMARKS.md"), path.join(work, "TRADEMARKS.md"));
    const index = ["# Site content", "", "| file | page / part |", "|---|---|"];
    site.forEach((s, n) => {
      const file = `${String(n + 1).padStart(3, "0")}-${s.rel.replace(/[^a-z0-9._-]+/gi, "_").slice(-90)}.txt`;
      fs.writeFileSync(path.join(work, "site", file), s.content);
      index.push(`| ${file} | ${s.rel} |`);
    });
    fs.writeFileSync(path.join(work, "site", "INDEX.md"), index.join("\n") + "\n");
    const convo = (w.conversation || []).map((e) => `- **${e.kind}** (${e.author || "agent"}): ${e.message || ""}`);
    fs.writeFileSync(path.join(work, "REQUEST.md"), [
      "# The request",
      "",
      `Client: ${w.clientName || "?"} · beta site ${w.betaSiteUrl || "?"}`,
      `Requested by: ${w.requestedBy || "?"}`,
      "",
      w.scope === "all_pages" ? "Scope: **all pages**" : `Pages (only these):\n${(w.pageUrls || []).map((u) => `- ${u}`).join("\n")}`,
      "",
      "## What they asked",
      "",
      w.instruction || "",
      "",
      ...(w.fileText ? ["## Text from the attached file(s)", "", `Files: ${(w.fileNames || []).join(", ")}`, "", w.fileText, ""] : []),
      // TED's client context (facts, voice, SEO keywords, pricing, KOC notes, guidelines on, past requests) when it
      // sends one: it is what the request's "Context used" shows, so it replaces the voice-only section below.
      ...(w.clientContext ? [String(w.clientContext).slice(0, 30000), ""] : voiceSection(voice)),
      ...(convo.length ? ["## Said so far on this request (oldest first — newest wins)", "", ...convo, ""] : []),
    ].join("\n"));
  }

  /** Tone sliders are 0–100 between two words (0 = the first, as the brand guide reads them). */
  function voiceSection(v) {
    if (!v) return [];
    const TONE = [["tone_clinical_warm", "clinical", "warm"], ["tone_lux_approachable", "luxurious", "approachable"],
      ["tone_bold_understated", "bold", "understated"], ["tone_playful_serious", "playful", "serious"]];
    const lines = [];
    for (const [k, l, r] of TONE) {
      const n = parseInt(v[k], 10);
      if (n >= 0 && n <= 100) lines.push(`- ${l} ←→ ${r}: ${n}/100${n <= 35 ? ` (leans ${l})` : n >= 65 ? ` (leans ${r})` : " (in between)"}`);
    }
    const TEXT = [["business_description", "What they do"], ["why_patients_choose", "Why patients choose them"],
      ["ideal_patient", "Their ideal patient"], ["brand_aesthetic", "Brand aesthetic"]];
    for (const [k, label] of TEXT) {
      const t = typeof v[k] === "string" ? v[k].replace(/\s+/g, " ").trim() : "";
      if (t) lines.push(`- ${label}: ${t.slice(0, 600)}`);
    }
    if (!lines.length) return [];
    return ["## The client's voice (their onboarding answers)", "",
      "New wording sounds like this, unless a guideline or the request says otherwise.", "", ...lines, ""];
  }

  function brief(work) {
    return `You are the Content Agent planning a content change on a client's website.

Working folder: ${work}

1. Read ${work}/PLAN.md completely. It is the specification — follow it exactly.
2. Read ${work}/REQUEST.md and ${work}/site/INDEX.md, then the page files you need under ${work}/site/.
   If ${work}/live/INDEX.md exists, read it and the live page files it lists: they are the pages as visitors see them now.
   If ${work}/guidelines/INDEX.md exists, read it and every guideline that applies before you write any wording.
   If ${work}/guidelines/INSTRUCTIONS.md exists, read it FIRST: it is how the team wants every piece of content written.
3. Write your plan or question to ${work}/out/result.json. Change nothing else.`;
  }

  function repairBrief(work) {
    return `You are the Content Agent. You already wrote a plan in ${work}/out/result.json for the request in ${work}/REQUEST.md
(rules: ${work}/PLAN.md). It misses the points listed in ${work}/out/MISSING.md.

For EACH listed point: add the change(s) it needs to the plan (same rules — "before" copied exactly from the page files
under ${work}/site/, in page order), or add one line to "notApplied" saying which point it is and why it cannot be done.
Keep every change already in the plan. Rewrite ${work}/out/result.json with the complete plan. Change nothing else.`;
  }

  /**
   * A change is kept only if its "before" is really in the site's text: the apply
   * step swaps text literally, and a before that is not there would either do
   * nothing or, worse, let the fallback planner change something else.
   */
  function check(result, site, guides, lockedPages, asked = "") {
    if (result && result.type === "question" && result.question && result.question.text) {
      return { type: "question", question: { text: String(result.question.text), options: (result.question.options || []).map(String).slice(0, 4) } };
    }
    const plan = (result && result.plan) || {};
    const hay = site.map((s) => s.content).join("\n");
    const kept = [], dropped = [];
    for (const c of plan.changes || []) {
      const action = ["add", "remove", "add_section"].includes(c.action) ? c.action : "replace";
      if (action === "add_section") {
        // Its "before" is the section it follows: it must be on the page ("" = the top of the page).
        if (c.before && !d.literalPresent(c.before, hay)) {
          dropped.push(`The new section was to go after "${String(c.before).slice(0, 80)}", which is not on ${c.page || "the page"}, so it was left out.`);
          continue;
        }
        if (!c.after || !c.heading) continue;
        // A section with [PLACEHOLDERS] the person did not ask for is not finished: ask for the facts instead
        // (tedtest /ipl-photofacial, 2026-10-22: an offer shipped with [OFFER PRICE] and [OFFER END DATE]).
        const holes = [...new Set([...`${c.after} ${c.image || ""}`.matchAll(/\[([A-Z][A-Z0-9 _/-]{2,40})\]/g)].map((m) => m[1]))];
        if (holes.length && !/placeholder|draft|dummy|for now/i.test(asked)) {
          return { type: "question", question: {
            text: `To build "${c.heading}" I need real details, not placeholders: ${holes.map((h) => h.toLowerCase()).join(", ")}. Please reply with them (for example: "$199, regular $299, ends 30 Nov 2026, new patients only").`,
            options: [] } };
        }
        kept.push({ page: c.page || null, section: c.section || "New section", action, before: c.before || null, after: c.after,
          heading: String(c.heading), image: c.image ? String(c.image) : null });
        continue;
      }
      if (action !== "add" && !(c.before && d.literalPresent(c.before, hay))) {
        dropped.push(`"${String(c.before || "").slice(0, 80)}" could not be found on ${c.page || "the page"}, so it was left out.`);
        continue;
      }
      if (action !== "remove" && !c.after) continue;
      kept.push({ page: c.page || null, section: c.section || null, action, before: action === "add" ? null : c.before, after: action === "remove" ? null : c.after });
    }
    // A new FAQ question needs its answer: PLAN.md asks for the pair, and a question added
    // alone shipped as an unanswered FAQ (Drip Docx /botox-dysport, 2026-10-19).
    const unanswered = unansweredFaqQuestions(kept);
    for (const c of unanswered) {
      kept.splice(kept.indexOf(c), 1);
      dropped.push(`FAQ question "${String(c.after).slice(0, 80)}" came without an answer, so it was left out.`);
    }
    // Approved pages are locked: their changes are listed, not planned (splitLocked).
    const lock = splitLocked(kept, lockedPages);
    kept.splice(0, kept.length, ...lock.kept);
    const notApplied = (plan.notApplied || []).map(String).concat(dropped, lock.refused);
    if (!kept.length && lock.refused.length) {
      return { type: "question", question: { text: `Every change asked for is on an approved page. ${lock.refused.join(" ")}`, options: [] } };
    }
    // Only answerless FAQ questions were left out: ask for the answer, not for "the exact text".
    if (!kept.length && unanswered.length && dropped.length === unanswered.length) {
      const qs = unanswered.map((c) => `"${String(c.after).slice(0, 120)}"`);
      return { type: "question", question: { text: `What should the answer to the FAQ question ${qs.join(" and ")} say? I add a question only together with its answer.`, options: [] } };
    }
    if (!kept.length) {
      return {
        type: "question",
        question: {
          // The page already says it: say so plainly, not "point me to the exact text" (tedtest request 76, 2026-10-22).
          text: notApplied.length && /\balready (reads|says|shows|is|has)\b|nothing to change/i.test(notApplied.join(" "))
            ? `Nothing to change — ${notApplied.join(" ")}`
            : notApplied.length
            ? `I couldn't place this on the page: ${notApplied[0]} Can you point me to the exact text or section?`
            : "I couldn't find anything on the page that matches this request. Can you point me to the exact text or section?",
          options: [],
        },
      };
    }
    const g = guides || { files: [], note: null };
    // Values the agent chose itself (PLAN.md rule 7): they are said up front, and the person can reply to change them.
    const assumed = (plan.assumed || []).map(String).filter(Boolean).slice(0, 8);
    let summary = plan.summary || `${kept.length} change(s) found.`;
    if (assumed.length && !/going with/i.test(summary)) summary = `Going with: ${assumed.join("; ").replace(/[.\s]+$/, "")}. ${summary}`;
    if (assumed.length && !/reply with changes/i.test(summary)) summary = `${summary.replace(/\s+$/, "")} Reply with changes and I'll update it.`;
    return { type: "plan", plan: {
      summary, changes: kept, notApplied: assumed.map((a) => `Assumed (reply to change): ${a}`).concat(notApplied),
      guidelinesUsed: GUIDES.filterUsed(plan.guidelinesUsed, g.files || []),
      guidelinesNote: g.note || null,
      ...(complianceOf(plan.compliance, g.files || []) ? { compliance: complianceOf(plan.compliance, g.files || []) } : {}),
    } };
  }

  /**
   * Adds that are FAQ questions with no answer after them. A question is an add in an FAQ
   * section whose text ends in "?"; its answer is the next add on the same page that is not
   * itself a question. A question and answer written as one add ("Q? A.") is not a question.
   */
  function unansweredFaqQuestions(changes) {
    const isFaq = (c) => /faq|question/i.test(String(c.section || ""));
    const isQuestion = (c) => c.action === "add" && isFaq(c) && /\?\s*(<\/[a-z0-9]+>\s*)*$/i.test(String(c.after || "").trim());
    return changes.filter((c, i) => {
      if (!isQuestion(c)) return false;
      const next = changes[i + 1];
      return !(next && next.action === "add" && next.page === c.page && !isQuestion(next) && String(next.after || "").trim());
    });
  }

  // ── Apply ───────────────────────────────────────────────────────────────

  /**
   * The approved plan as an edit-job work order. Replacements carry the exact
   * pairs, which applyTextSwaps() settles in code with no model involved — the
   * same path a content-review correction takes. Adds and removes have no pair to
   * swap and go to the edit job's planner, pinned to what was approved.
   */
  function applyPayload(work, site, target, contentAgent) {
    const changes = work.approvedPlan.changes.map((c) => {
      if (c.action === "replace" && c.before && c.after) {
        return { what: `Replace "${c.before.slice(0, 70)}" with "${c.after.slice(0, 70)}"`, where: c.page || "", replaces: c.before, literal: c.after, variants: [c.before], scope: "all", nth: 0, sawOccurrences: 0,
          // A site-wide request was approved for every copy of the text.
          ...(work.scope === "all_pages" ? { everywhere: true } : {}) };
      }
      if (c.action === "remove") return { what: `Remove "${String(c.before).slice(0, 120)}" from ${c.section || "the page"}`, where: c.page || "", replaces: c.before };
      if (c.action === "add_section") {
        return {
          what: `Add ONE NEW SECTION ${c.before ? `right after the section whose heading is "${String(c.before).slice(0, 120)}"` : "at the top of the page"}. `
            + `In the page's ::doc view, insert a single <!--G99 new html--> ... <!--/G99 new--> block directly after the last block of that section. `
            + `Write it as clean semantic HTML (section > headings, paragraphs, lists, a link styled as the site's button) that looks like the `
            + `rest of this page: read the page's ::style view and custom CSS and reuse its colours, fonts, sizes and spacing; give the section the `
            + `same width and padding as the page's other sections. Its content, word for word:\n${c.after}`
            + (c.image ? `\nImage: ${c.image}. For "a sample mockup graphic" draw it as inline SVG in the page's colours, labelled "Sample — `
              + `replace with final artwork". Never a stock, AI or invented image URL.` : ""),
          where: c.page || "", literal: c.heading,
          // Placed in code by the edit job (lib/ted/content-agent/new-section.js placePlannedSection).
          newSection: { page: c.page || "", anchor: c.before || "", heading: c.heading, content: c.after, image: c.image || "" },
        };
      }
      return { what: `Add to ${c.section || "the page"}: "${String(c.after).slice(0, 300)}"`, where: c.page || "", literal: c.after };
    });
    return {
      localApply: null,
      jobId: `edit-cagent-${work.requestId}-${Date.now()}`,
      siteId: site.siteId, businessName: site.businessName, githubRepo: site.githubRepo,
      kind: target.kind, themeSlug: target.themeSlug, themePath: target.themePath, muPath: target.muPath,
      // Read by people (PR body, Slack, job page); the work order is what runs.
      prompt: `Content Agent request ${work.requestId} (TED task ${work.taskId}), approved in TED:\n`
        + work.approvedPlan.changes.map((c, i) => `${i + 1}. ${c.page || ""} · ${c.section || ""}: ${c.before ? `"${c.before}" → ` : ""}${c.after ? `"${c.after}"` : "(removed)"}`).join("\n"),
      workOrder: { summary: work.approvedPlan.summary || "Approved content changes", changes, constraints: ["Change only what is listed. Leave every other text exactly as it is."], unclear: [] },
      // A person already approved exactly these changes in TED.
      forceApproval: false,
      source: "ted-content", requestedBy: work.requestedBy || "TED Content Agent",
      // What the person asked, for the job page (the plan above is what runs).
      request: { requestId: work.requestId, taskId: work.taskId, instruction: work.instruction || "", fileNames: work.fileNames || [],
        requestedBy: work.requestedBy || "", pageUrls: work.pageUrls || [], conversation: work.conversation || [] },
      liveUrl: site.liveUrl || "",
      betaSiteUrl: site.liveUrl || "",
      contentAgent,
    };
  }

  return { accept, runPlanJob, onStep, onFinished, check, heartbeat };
}

/**
 * Changes on a page the content team approved in TED are refused: the approved copy is locked until someone
 * unapproves it (NUVO, 2026-10-09: a Content Agent edit changed the approved /about/ and its approval reset).
 * @param {object[]} changes      plan changes ({page, ...})
 * @param {string[]} lockedPages  wholly approved page slugs (registry.lockedSlugs, whole)
 * @returns {{kept: object[], refused: string[]}}  refused = one notApplied line per locked page
 */
function splitLocked(changes, lockedPages) {
  const locked = new Set((lockedPages || []).map(pageKey));
  const kept = [], pages = [];
  for (const c of changes || []) {
    const p = pageKey(c && c.page);
    if (c && c.page && locked.has(p)) { if (!pages.includes(p)) pages.push(p); } else kept.push(c);
  }
  return { kept, refused: pages.map((p) => `/${p === "home" ? "" : p + "/"}: approved — unapprove it in TED first.`) };
}

/** A request with this many separate points is "long": its plan is measured point by point. */
const LONG_REQUEST_POINTS = 8;
const STOP = new Set("the and for with that this from your our you are was were will have has into onto also than then them they their there here what when which while about after before over under page section please change make".split(" "));
const words = (t) => (String(t || "").toLowerCase().match(/[a-z0-9$%][a-z0-9$%'.-]*/g) || []).map((w) => w.replace(/[.']+$/, "")).filter((w) => w.length >= 3 && !STOP.has(w));

/** The separate points of a request: each line, bullet or paragraph with real words (headings of 2 words count). */
function requestPoints(text) {
  const out = [], seen = new Set();
  for (const raw of String(text || "").split(/\r?\n/)) {
    const t = raw.replace(/^\s*(?:[-*•]|\d+[.)]|#+)\s*/, "").replace(/\s+/g, " ").trim();
    if (words(t).length < 2 || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

/** Points none of the plan's changes or notApplied lines cover (under half of the point's words appear there). */
function uncoveredPoints(points, plan) {
  const p = plan || {};
  const bag = new Set(words([...(p.changes || []).flatMap((c) => [c.before, c.after, c.section, c.heading]), ...(p.notApplied || []), ...(p.assumed || [])].join(" ")));
  return points.filter((pt) => {
    const w = [...new Set(words(pt))];
    return w.filter((x) => bag.has(x)).length / w.length < 0.5;
  });
}

/** How many answers / feedback messages from people a conversation holds. */
function answersIn(conversation) {
  return (conversation || []).filter((e) => e && /^(answer|feedback|comment)$/i.test(String(e.kind || ""))).length;
}

/**
 * True when the person answered after this run read its work: TED's conversation for the request now holds more
 * answers than the run saw. Such a run's question is stale (a newer run plans with the answer). Never throws.
 */
async function answeredSince(work, fetchJson) {
  if (!work || !work.requestId) return false;
  const now = await Promise.resolve().then(() => fetchJson(`/api/content-agent/requests/${work.requestId}/work`)).catch(() => null);
  return !!now && answersIn(now.conversation) > answersIn(work.conversation);
}

/**
 * The plan's compliance check (PLAN.md Guidelines rule 8), kept only when guidelines were given and the verdict is
 * one of the three the team uses; a made-up verdict is dropped, never shown as a pass.
 */
function complianceOf(c, files) {
  if (!c || typeof c !== "object" || !files.length) return null;
  const v = String(c.verdict || "").toUpperCase().replace(/\s+/g, " ").trim();
  if (!["PASS", "PROVISIONAL PASS", "BLOCK"].includes(v)) return null;
  const changes = (Array.isArray(c.changes) ? c.changes : []).map((x) => String(x).replace(/\s+/g, " ").trim().slice(0, 240)).filter(Boolean).slice(0, 12);
  return { verdict: v, changes };
}

module.exports = { createContentAgent, PLAN_STEPS, splitLocked, answeredSince, requestPoints, uncoveredPoints, complianceOf };
