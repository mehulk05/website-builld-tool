// The job queue's rules (lib/job-scheduler.js): which job types run together, which run alone,
// same repo / same client blocks, the caps, and the memory guard (15 Oct 2026: the team saw one
// QA check running and everything else queued behind it).
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const S = require("./lib/job-scheduler");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const SIDE = new Set(["services", "restyle", "build-pages"]);
const laneOf = (j) => (j && SIDE.has(j.type) ? "side" : "build");
let n = 0;
const job = (type, extra = {}) => ({ type, draftId: `${type}-${++n}`, repo: extra.repo || "", payload: { ...(extra.payload || {}) } });
// The same keys server.js uses, cut down to what these jobs carry.
const ctx = (env = {}, usedMb = null, jobs = new Map()) => ({
  s: S.settings(env), usedMb,
  repoKeys: (j) => [j.repo, j.payload.githubRepo, j.payload.siteId && "site:" + j.payload.siteId].filter(Boolean).map((x) => String(x).toLowerCase()),
  clientOf: (j) => (j.type === "build" ? String(j.payload.tedClientId || "") : ""),
  tedClientOf: (j) => String(j.payload.tedClientId || ""),
  parentBusy: (j) => j.type === "services" && ["running", "queued"].includes((jobs.get(j.payload.parentDraftId) || {}).status),
});
const run = (...jobs) => jobs.map((j) => ({ lane: laneOf(j), job: j }));
// One scheduler pass, then "start" each picked job and pass again, like fillLane on every job end.
const startAll = (queue, running, c) => S.plan(queue, "build", running, c, laneOf);

t("the busy types are parallel-safe; the audited unsafe ones are not", () => {
  for (const ty of ["build", "pre-release", "perform-pr", "onboarding-qa", "edit", "content-plan", "seo", "restore", "restyle-ship"]) assert.ok(S.parallelSafe({ type: ty, payload: {} }, {}), ty);
  for (const ty of ["enrich", "enhancement", "wireframe-audit", "mockup-capture", "blog-migrate", "product-migrate", "pre-release-videos", "something-new"]) assert.ok(!S.parallelSafe({ type: ty, payload: {} }, {}), ty);
});
t("an edit on a local checkout, and a dry SEO run, stay alone", () => {
  assert.ok(!S.parallelSafe({ type: "edit", payload: {} }, { EDIT_LOCAL_REPO: "C:/x" }));
  assert.ok(!S.parallelSafe({ type: "edit", payload: { localApply: true } }, {}));
  assert.ok(!S.parallelSafe({ type: "seo", payload: { dryRun: true } }, {}));
});
t("pre-release, QA and an edit on three repos start together beside a build", () => {
  const b = job("build", { repo: "g/a", payload: { tedClientId: 1 } });
  const q = [job("pre-release", { payload: { githubRepo: "g/b" } }), job("onboarding-qa", { payload: { githubRepo: "g/c" } }), job("edit", { payload: { githubRepo: "g/d" } })];
  const { start, waits } = startAll(q, run(b), ctx({ MAX_PARALLEL_JOBS: "4", JOB_MEMORY_BUDGET_MB: "3200" }));
  assert.deepStrictEqual(start.map((j) => j.type), ["pre-release", "onboarding-qa", "edit"]);
  assert.strictEqual(waits.size, 0);
  // With the 2600 MB default QA (350 + 900 + 500 = 1750, + 1100) waits for memory; the light edit still fits.
  const d = startAll(q, run(b), ctx({ MAX_PARALLEL_JOBS: "4" }));
  assert.deepStrictEqual(d.start.map((j) => j.type), ["pre-release", "edit"]);
  assert.match(d.waits.get(q[1]), /^waiting for memory/);
});
t("MAX_PARALLEL_JOBS caps the lane (default 3) and says so", () => {
  const q = [1, 2, 3, 4].map((i) => job("edit", { payload: { githubRepo: "g/r" + i } }));
  const { start, waits } = startAll(q, [], ctx());
  assert.strictEqual(start.length, 3);
  assert.match(waits.get(q[3]), /3 jobs running \(MAX_PARALLEL_JOBS=3\)/);
});
t("MAX_PARALLEL_BUILDS still caps full builds", () => {
  const q = [1, 2, 3].map((i) => job("build", { repo: "g/b" + i, payload: { tedClientId: 10 + i } }));
  const { start, waits } = startAll(q, [], ctx({ MAX_PARALLEL_JOBS: "5" }));
  assert.strictEqual(start.length, 2);
  assert.match(waits.get(q[2]), /MAX_PARALLEL_BUILDS=2/);
});
t("an exclusive type waits for the lane to empty, then runs alone", () => {
  const e = job("enrich", { payload: { githubRepo: "g/x" } });
  let r = startAll([e], run(job("edit", { payload: { githubRepo: "g/y" } })), ctx());
  assert.strictEqual(r.start.length, 0);
  assert.match(r.waits.get(e), /waiting to run alone: enrich is not parallel-safe/);
  r = startAll([e, job("edit", { payload: { githubRepo: "g/z" } })], [], ctx());
  assert.deepStrictEqual(r.start.map((j) => j.type), ["enrich"]);   // and the edit behind it does not join it
  assert.match([...r.waits.values()][0], /enrich is running and must run alone/);
});
t("nothing overtakes an exclusive job waiting for the lane", () => {
  const e = job("enhancement"), later = job("edit", { payload: { githubRepo: "g/q" } });
  const r = startAll([e, later], run(job("pre-release", { payload: { githubRepo: "g/p" } })), ctx());
  assert.strictEqual(r.start.length, 0);
  assert.match(r.waits.get(later), /waiting behind enhancement, which must run alone/);
});
t("same repo blocks across types, and across lanes", () => {
  const a = job("pre-release", { payload: { githubRepo: "G/Same" } });
  const r = startAll([a], run(job("edit", { payload: { githubRepo: "g/same" } })), ctx());
  assert.strictEqual(r.start.length, 0);
  assert.match(r.waits.get(a), /same repo\/site \(g\/same\) has a edit running/);
  const svc = { lane: "side", job: { type: "services", repo: "g/same", payload: {} } };
  assert.match(S.canStart(a, "build", [svc], ctx()).reason, /same repo/);
});
t("two jobs on one TED site block even before the repo is known", () => {
  const a = job("onboarding-qa", { payload: { siteId: "ted-7" } });
  assert.ok(!S.canStart(a, "build", run(job("edit", { payload: { siteId: "ted-7" } })), ctx()).ok);
});
t("never two builds of one client; and no other job of that client beside its build", () => {
  const b2 = job("build", { payload: { tedClientId: 5 } });
  let v = S.canStart(b2, "build", run(job("build", { payload: { tedClientId: 5 } })), ctx());
  assert.match(v.reason, /a build of the same client is running/);
  v = S.canStart(job("edit", { payload: { tedClientId: 5, githubRepo: "g/e" } }), "build", run(job("build", { payload: { tedClientId: 5 } })), ctx());
  assert.match(v.reason, /a build of the same client is running/);
  v = S.canStart(job("edit", { payload: { tedClientId: 5, githubRepo: "g/e" } }), "build", run(job("pre-release", { payload: { tedClientId: 5, githubRepo: "g/f" } })), ctx());
  assert.ok(v.ok, "two non-build jobs of one client on different repos may share");
});
t("side lane: still one at a time, and services waits for its parent build", () => {
  const jobs = new Map([["p1", { status: "running" }]]);
  const s1 = { type: "services", draftId: "s1", repo: "", payload: { parentDraftId: "p1" } };
  assert.match(S.canStart(s1, "side", [], ctx({}, null, jobs)).reason, /parent build is still running/);
  const s2 = { type: "restyle", draftId: "r1", repo: "", payload: {} };
  assert.match(S.canStart(s2, "side", [{ lane: "side", job: { type: "build-pages", payload: {} } }], ctx()).reason, /side lane runs one at a time/);
});
t("memory guard: a job that would not fit waits with the numbers, the first job always starts", () => {
  const env = { JOB_MEMORY_BUDGET_MB: "1500", JOB_MEMORY_BASE_MB: "300" };
  const qa = job("onboarding-qa", { payload: { githubRepo: "g/q" } });
  assert.ok(S.canStart(job("build", { payload: { tedClientId: 1 } }), "build", [], ctx({ JOB_MEMORY_BUDGET_MB: "10" }, 9999)).ok);
  const v = S.canStart(qa, "build", run(job("build", { repo: "g/b" })), ctx(env));
  // 300 base + 900 build = 1200 in use, + 1100 for QA > 1500
  assert.strictEqual(v.kind, "memory");
  assert.match(v.reason, /^waiting for memory: ~1200 MB in use \+ ~1100 MB for this job > 1500 MB budget/);
  assert.ok(S.canStart(job("edit", { payload: { githubRepo: "g/e" } }), "build", run(job("build", { repo: "g/b" })), ctx(env)).ok, "a light edit still fits");
});
t("memory guard reads the measured usage when it is higher than the estimates", () => {
  const v = S.canStart(job("edit", { payload: { githubRepo: "g/e" } }), "build", run(job("content-plan", { payload: { githubRepo: "g/c" } })), ctx({}, 2500));
  assert.match(v.reason, /~2500 MB in use \+ ~300 MB/);
});
t("memory guard: the waiting job starts once the running one ends", () => {
  const env = { JOB_MEMORY_BUDGET_MB: "1500", JOB_MEMORY_BASE_MB: "300" };
  const b = job("build", { repo: "g/b" }), qa = job("onboarding-qa", { payload: { githubRepo: "g/q" } });
  assert.strictEqual(startAll([qa], run(b), ctx(env)).start.length, 0);
  assert.deepStrictEqual(startAll([qa], [], ctx(env)).start, [qa]);
});
t("JOB_MEMORY_COST_MB overrides a type's estimate", () => {
  assert.deepStrictEqual(S.parseCosts("build=1200, edit=150,junk"), { build: 1200, edit: 150 });
  assert.strictEqual(S.memCostOf({ type: "edit", payload: {} }, S.parseCosts("edit=150")), 150);
});
t("settings defaults: 2 builds, 3 jobs, 2600 MB budget", () => {
  const s = S.settings({});
  assert.deepStrictEqual([s.maxBuilds, s.maxJobs, s.budgetMb, s.baseMb], [2, 3, 2600, 350]);
});
t("cgroup v2 usage, minus inactive file cache; v1; none", () => {
  const files = { "/sys/fs/cgroup/memory.current": String(1500 * 1048576), "/sys/fs/cgroup/memory.stat": "anon 1\ninactive_file " + 500 * 1048576 + "\n" };
  assert.strictEqual(S.readUsedMb((f) => { if (f in files) return files[f]; throw new Error("ENOENT"); }), 1000);
  const v1 = { "/sys/fs/cgroup/memory/memory.usage_in_bytes": String(800 * 1048576), "/sys/fs/cgroup/memory/memory.stat": "total_inactive_file 0\n" };
  assert.strictEqual(S.readUsedMb((f) => { if (f in v1) return v1[f]; throw new Error("ENOENT"); }), 800);
  assert.strictEqual(S.readUsedMb(() => { throw new Error("ENOENT"); }), null);
});
// Per-job temp folders (server.js): two jobs started in the same tick must not share a clone dir.
t("no temp folder in server.js is named by Date.now() alone any more", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const left = src.split(/\r?\n/).filter((l) => /os\.tmpdir\(\)[^;]*Date\.now\(\)/.test(l));
  assert.deepStrictEqual(left, []);
  const line = src.split(/\r?\n/).find((l) => /^const uniqueStamp = /.test(l));
  const uniqueStamp = new Function("crypto", line.replace(/^const uniqueStamp = /, "return ") + ";")(require("crypto"));
  const seen = new Set(Array.from({ length: 2000 }, () => uniqueStamp()));
  assert.strictEqual(seen.size, 2000);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
