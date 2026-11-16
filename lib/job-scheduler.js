"use strict";
/**
 * Which queued job may start now, and if not, why not.
 *
 * 15 Oct 2026, from the team: "we are running almost everything there — pre-release, QA checks and
 * beta-site changes all the time. I saw only 1 running and the other queued." Every type other than
 * a full build ran alone ("written for single concurrency"), so one QA check held up every edit.
 * The audit in docs/parallel-jobs.md went through each runner's shared state; the types it found
 * safe run beside each other and beside builds here, the rest still run alone.
 *
 * Prod is ONE ECS task with 3 GB that cannot be raised, so the job count is not the only limit:
 * a job only starts beside others if the memory it is expected to need fits the budget.
 *
 * Pure: everything it needs is passed in, so the rules are unit-tested (test-job-scheduler.js)
 * without a server.
 */
const fs = require("fs");

// Per type: may it run beside other jobs, and a rough peak (MB) of what it adds to the task,
// child processes included (git, the claude CLI, Chromium). Estimates, deliberately on the high side;
// JOB_MEMORY_COST_MB overrides them ("build=900,onboarding-qa=700").
const POLICY = {
  build: { parallel: true, memMb: 900 },
  // Clone into their own temp folder, PR + merge through the API, report under reports/<draftId>.
  "pre-release": { parallel: true, memMb: 500 },
  "perform-pr": { parallel: true, memMb: 500 },
  restore: { parallel: true, memMb: 350 },
  // Playwright via lib/browser/inspector.js: one shared browser, one page at a time (QA_BROWSER_CONCURRENCY).
  // Measured on btyco's 105 pages (2026-11-05): peak ~910 MB at one page at a time (~1,460 MB at three).
  "onboarding-qa": { parallel: true, memMb: 1100 },
  // EDIT_LOCAL_REPO / localApply work in one fixed checkout on disk — those stay alone.
  edit: { parallel: (job, env) => !((job.payload || {}).localApply) && !String(env.EDIT_LOCAL_REPO || "").trim(), memMb: 300 },
  "content-plan": { parallel: true, memMb: 300 },
  // A dry run writes GEN/seo-preview/<themeSlug>, shared by every dry run of that theme.
  seo: { parallel: (job) => !((job.payload || {}).dryRun), memMb: 300 },
  // Assembles in exports/<draftId>/site and pushes with that siteDir, never GEN/site.
  "restyle-ship": { parallel: true, memMb: 500 },
  // Its own temp clone; the repo lock keeps it off a site another job is pushing to.
  "header-repair": { parallel: true, memMb: 300 },
  // Must stay serial (see docs/parallel-jobs.md for the evidence):
  enrich: { parallel: false, memMb: 900, why: "sets STITCH_KEY_OVERRIDE and rewrites GEN/.stitch-metadata.json" },
  enhancement: { parallel: false, memMb: 700, why: "replaces GEN/site and the shared GEN/.cro-*.json files" },
  "wireframe-audit": { parallel: false, memMb: 500, why: "not audited for parallel use" },
  "mockup-capture": { parallel: false, memMb: 700, why: "launches its own Chromium per capture" },
  "blog-migrate": { parallel: false, memMb: 600, why: "reads the previous run's exports folder" },
  "product-migrate": { parallel: false, memMb: 600, why: "reads the previous run's exports folder" },
  "blog-page": { parallel: false, memMb: 300, why: "its Push reads the dry run's exports folder" },
  "pre-release-videos": { parallel: false, memMb: 900, why: "records phone videos in a local Chromium" },
  // Side lane (one at a time, as before); listed for their memory estimate.
  services: { parallel: true, memMb: 700 },
  restyle: { parallel: true, memMb: 600 },
  "build-pages": { parallel: true, memMb: 600 },
  // Registered only with WBT_TEST_JOBS=1 (local proof / tests); payload.memMb sets its cost.
  "test-sleep": { parallel: (job) => !((job.payload || {}).exclusive), memMb: 200 },
};
const UNKNOWN = { parallel: false, memMb: 700, why: "type not in the parallel audit" };

const policyOf = (job) => POLICY[(job && job.type) || "build"] || UNKNOWN;
function parallelSafe(job, env = process.env) {
  const p = policyOf(job);
  return typeof p.parallel === "function" ? Boolean(p.parallel(job, env)) : p.parallel === true;
}

function parseCosts(spec) {
  const out = {};
  for (const part of String(spec || "").split(",")) {
    const m = /^\s*([\w-]+)\s*=\s*(\d+)\s*$/.exec(part);
    if (m) out[m[1]] = Number(m[2]);
  }
  return out;
}
function memCostOf(job, costs = {}) {
  const t = (job && job.type) || "build";
  const own = job && job.payload && Number(job.payload.memMb);
  if (t === "test-sleep" && own > 0) return own;
  if (costs[t] > 0) return costs[t];
  return policyOf(job).memMb;
}

function settings(env = process.env) {
  const num = (v, d) => (Number(v) > 0 ? Number(v) : d);
  return {
    maxBuilds: Math.max(1, num(env.MAX_PARALLEL_BUILDS, 2)),
    maxJobs: Math.max(1, num(env.MAX_PARALLEL_JOBS, 3)),
    budgetMb: num(env.JOB_MEMORY_BUDGET_MB, 2600),
    baseMb: num(env.JOB_MEMORY_BASE_MB, 350),
    costs: parseCosts(env.JOB_MEMORY_COST_MB),
    env,
  };
}

/**
 * What the task is using right now, in MB, or null when it cannot be read.
 * The container's cgroup counts the child processes too (Chromium, git, claude), which the Node
 * process's own rss does not; minus inactive file cache, which the kernel gives back under pressure.
 */
function readUsedMb(read = (f) => fs.readFileSync(f, "utf8")) {
  const tryRead = (f) => { try { return read(f); } catch (_) { return null; } };
  const stat = (txt, key) => { const m = new RegExp("^" + key + " (\\d+)$", "m").exec(txt || ""); return m ? Number(m[1]) : 0; };
  const v2 = tryRead("/sys/fs/cgroup/memory.current");
  if (v2 && /^\d+/.test(v2)) {
    const cache = stat(tryRead("/sys/fs/cgroup/memory.stat"), "inactive_file");
    return Math.round((Number(v2) - cache) / 1048576);
  }
  const v1 = tryRead("/sys/fs/cgroup/memory/memory.usage_in_bytes");
  if (v1 && /^\d+/.test(v1)) {
    const cache = stat(tryRead("/sys/fs/cgroup/memory/memory.stat"), "total_inactive_file");
    return Math.round((Number(v1) - cache) / 1048576);
  }
  return null;
}

/**
 * May `job` start in `lane` now?
 * @param job     the queued job
 * @param lane    "build" | "side"
 * @param running [{ lane, job }] — every running job, both lanes
 * @param ctx     { s: settings(), usedMb: number|null, repoKeys(job) → string[], clientOf(job) → string,
 *                  tedClientOf(job) → string, parentBusy(job) → bool }
 * @returns {{ ok: boolean, reason?: string, kind?: string }}
 */
function canStart(job, lane, running, ctx) {
  if (!job) return { ok: true };   // a dangling queue entry — let the runner clear it
  const s = ctx.s;
  const here = running.filter((r) => r.lane === lane);
  if (lane === "side") {
    if (here.length) return { ok: false, kind: "lane", reason: `waiting: the side lane runs one at a time (${here[0].job && here[0].job.type} running)` };
  } else {
    const blocker = here.find((r) => !parallelSafe(r.job, s.env));
    if (blocker) return { ok: false, kind: "exclusive", reason: `waiting: ${blocker.job.type} is running and must run alone` };
    if (here.length && !parallelSafe(job, s.env)) {
      return { ok: false, kind: "alone", reason: `waiting to run alone: ${job.type} is not parallel-safe (${here.length} job(s) running)` };
    }
    if (here.length >= s.maxJobs) return { ok: false, kind: "cap", reason: `waiting: ${here.length} jobs running (MAX_PARALLEL_JOBS=${s.maxJobs})` };
    if (job.type === "build") {
      const builds = here.filter((r) => r.job && r.job.type === "build").length;
      if (builds >= s.maxBuilds) return { ok: false, kind: "cap", reason: `waiting: ${builds} full builds running (MAX_PARALLEL_BUILDS=${s.maxBuilds})` };
    }
  }
  // A services job also waits for its own parent build to finish pushing.
  if (ctx.parentBusy && ctx.parentBusy(job)) return { ok: false, kind: "parent", reason: "waiting: its parent build is still running" };
  // Across both lanes: never two jobs on the same repo at once — two PRs on one branch base would conflict.
  const mine = ctx.repoKeys(job);
  for (const r of running) {
    const theirs = ctx.repoKeys(r.job);
    const hit = mine.find((k) => theirs.includes(k));
    if (hit) return { ok: false, kind: "repo", reason: `waiting: same repo/site (${hit}) has a ${r.job.type} running` };
  }
  // Never two builds of the same TED client (a build's repo is often only known once it runs).
  const client = ctx.clientOf(job);
  if (client && running.some((r) => ctx.clientOf(r.job) === client)) {
    return { ok: false, kind: "client", reason: "waiting: a build of the same client is running" };
  }
  // Now that builds share the lane with other types: a build whose repo is not resolved yet could
  // turn out to be this job's repo, so a job of the same TED client (either way round) waits for it.
  const ted = ctx.tedClientOf(job);
  if (ted) {
    const other = running.find((r) => ctx.tedClientOf(r.job) === ted && (r.job.type === "build" || job.type === "build"));
    if (other) return { ok: false, kind: "client", reason: `waiting: a ${other.job.type} of the same client is running` };
  }
  // Memory guard: the first job always starts (nothing to protect), anything beside it must fit.
  if (running.length) {
    const reserved = running.reduce((n, r) => n + memCostOf(r.job, s.costs), 0);
    const used = Math.max(Number(ctx.usedMb) || 0, s.baseMb + reserved);
    const need = memCostOf(job, s.costs);
    if (used + need > s.budgetMb) {
      return { ok: false, kind: "memory", reason: `waiting for memory: ~${used} MB in use + ~${need} MB for this job > ${s.budgetMb} MB budget (JOB_MEMORY_BUDGET_MB)` };
    }
  }
  return { ok: true };
}

/**
 * One pass over the queue for a lane: the jobs to start, in queue order, and why each other one waits.
 * FIFO, with one fairness rule: once a job that must run alone is waiting for the lane to empty,
 * nothing queued after it starts in that lane — otherwise a steady stream of parallel jobs would
 * keep it waiting for ever.
 */
function plan(queue, lane, running, ctx, laneOf) {
  const live = running.slice();
  const start = [], waits = new Map();
  let holdFor = null;
  for (const job of queue) {
    if (!job || laneOf(job) !== lane) continue;
    if (holdFor) { waits.set(job, `waiting behind ${holdFor.type}, which must run alone`); continue; }
    const v = canStart(job, lane, live, ctx);
    if (v.ok) { start.push(job); live.push({ lane, job }); continue; }
    waits.set(job, v.reason);
    if (lane === "build" && v.kind === "alone") holdFor = job;
  }
  return { start, waits };
}

module.exports = { POLICY, policyOf, parallelSafe, memCostOf, parseCosts, settings, readUsedMb, canStart, plan };
