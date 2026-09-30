// Do job runs survive the container they ran in?
//
// The bug: a job existed only in memory, mirrored to jobs.json on the
// container's own disk. Every deploy erased it, so /jobs answered
// "0 runs recorded" and /job?id=… answered "job not found" for runs that had
// really happened — including one that had shipped a pull request. The
// generation-history tables survived, because they are in Postgres, but they
// record what a generation PRODUCED, not what the run DID.
//
// Two things decide whether the fix is right, and both are pure:
//
//   1. the merge precedence. Stored runs give the list its breadth; the live
//      map gives a running job its freshness. Get it backwards and either a
//      build stops updating on screen, or the durable rows never appear.
//   2. the dirty-detection in saveJobs(). It compares each job against what was
//      last persisted, because sixty-odd call sites do not know which job they
//      touched. If that comparison is wrong, either every flush rewrites all
//      sixty rows or — far worse — a change is never written at all.
//
// The database round-trip needs the VPC-private RDS through an SSH tunnel, so
// it is not attempted here; PLAN.md row 8 records the live proof.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const REC = require("./lib/history/record");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const job = (draftId, createdAt, extra = {}) => ({ draftId, createdAt, ...extra });

console.log("\nmerge precedence");

t("a stored run appears even with nothing in memory", () => {
  const out = REC.mergeJobRuns([job("a", "2026-09-01T10:00:00Z")], new Map());
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].draftId, "a");
});

t("the live copy wins for a job that is in both", () => {
  const stored = [job("a", "2026-09-01T10:00:00Z", { status: "running", currentStep: 2 })];
  const live = new Map([["a", job("a", "2026-09-01T10:00:00Z", { status: "done", currentStep: 9 })]]);
  const out = REC.mergeJobRuns(stored, live);
  assert.strictEqual(out.length, 1, "the same run must not appear twice");
  // The stored row is always a little behind — debounced, unawaited. If this
  // ever flips, a build stops advancing on screen while it is still running.
  assert.strictEqual(out[0].status, "done");
  assert.strictEqual(out[0].currentStep, 9);
});

t("live-only and stored-only runs both survive the merge", () => {
  const out = REC.mergeJobRuns(
    [job("old", "2026-09-01T10:00:00Z")],
    new Map([["new", job("new", "2026-09-02T10:00:00Z")]]));
  assert.deepStrictEqual(out.map((j) => j.draftId), ["new", "old"]);
});

t("newest first", () => {
  const out = REC.mergeJobRuns([
    job("mid", "2026-09-02T10:00:00Z"),
    job("oldest", "2026-09-01T10:00:00Z"),
    job("newest", "2026-09-03T10:00:00Z"),
  ], new Map());
  assert.deepStrictEqual(out.map((j) => j.draftId), ["newest", "mid", "oldest"]);
});

t("an undated record sorts last, not first", () => {
  // Sorting it first would bury the run somebody is actually watching.
  const out = REC.mergeJobRuns([job("nodate", undefined), job("dated", "2026-09-01T10:00:00Z")], new Map());
  assert.deepStrictEqual(out.map((j) => j.draftId), ["dated", "nodate"]);
});

t("junk in either side is dropped, not thrown on", () => {
  const out = REC.mergeJobRuns(
    [null, {}, job("real", "2026-09-01T10:00:00Z")],
    [undefined, { createdAt: "2026-09-02T10:00:00Z" }]);
  assert.deepStrictEqual(out.map((j) => j.draftId), ["real"]);
});

t("empty in, empty out", () => {
  assert.deepStrictEqual(REC.mergeJobRuns([], new Map()), []);
  assert.deepStrictEqual(REC.mergeJobRuns(null, null), []);
});

t("an array of live jobs works as well as the Map", () => {
  const out = REC.mergeJobRuns([], [job("a", "2026-09-01T10:00:00Z")]);
  assert.strictEqual(out.length, 1);
});

console.log("\ndirty detection (the rule saveJobs uses)");

// The same comparison saveJobs makes: whatever no longer matches what was last
// stored is what changed. Reproduced here rather than imported because it lives
// inside a debounced timer in server.js.
function changedSince(saved, jobs) {
  const out = [];
  for (const [id, j] of jobs) {
    let snap;
    try { snap = JSON.stringify(j); } catch (e) { continue; }
    if (saved.get(id) === snap) continue;
    saved.set(id, snap);
    out.push(j);
  }
  return out;
}

t("a new job is written", () => {
  const saved = new Map();
  const jobs = new Map([["a", job("a", "2026-09-01T10:00:00Z")]]);
  assert.strictEqual(changedSince(saved, jobs).length, 1);
});

t("an unchanged job is not written again", () => {
  const saved = new Map();
  const jobs = new Map([["a", job("a", "2026-09-01T10:00:00Z")]]);
  changedSince(saved, jobs);
  assert.strictEqual(changedSince(saved, jobs).length, 0, "would rewrite every row on every flush");
});

t("a mutation nobody announced is still caught", () => {
  // This is the whole reason for comparing rather than being told: 63 of the 64
  // saveJobs() call sites pass no argument.
  const saved = new Map();
  const j = job("a", "2026-09-01T10:00:00Z", { status: "running" });
  const jobs = new Map([["a", j]]);
  changedSince(saved, jobs);
  j.status = "done";
  const out = changedSince(saved, jobs);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].status, "done");
});

t("only the job that moved is written", () => {
  const saved = new Map();
  const a = job("a", "2026-09-01T10:00:00Z");
  const b = job("b", "2026-09-02T10:00:00Z");
  const jobs = new Map([["a", a], ["b", b]]);
  changedSince(saved, jobs);
  b.currentStep = 3;
  assert.deepStrictEqual(changedSince(saved, jobs).map((j) => j.draftId), ["b"]);
});

t("a record that cannot be serialized is skipped, never thrown on", () => {
  const saved = new Map();
  const circular = job("bad", "2026-09-01T10:00:00Z");
  circular.self = circular;
  const jobs = new Map([["bad", circular], ["good", job("good", "2026-09-02T10:00:00Z")]]);
  assert.deepStrictEqual(changedSince(saved, jobs).map((j) => j.draftId), ["good"]);
});

t("a failed write is retried on the next flush", () => {
  // saveJobs rolls the snapshot back on failure. Without that, a job that
  // failed to write once would be considered saved forever.
  const saved = new Map();
  const j = job("a", "2026-09-01T10:00:00Z");
  const jobs = new Map([["a", j]]);
  changedSince(saved, jobs);
  saved.delete("a");                       // what the .catch does
  assert.strictEqual(changedSince(saved, jobs).length, 1);
});

console.log("\nmigration");

t("002 creates job_runs and is safe to re-run", () => {
  const sql = fs.readFileSync(path.join(__dirname, "migrations", "002-job-runs.sql"), "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS job_runs/);
  assert.match(sql, /draft_id\s+text PRIMARY KEY/);
  assert.match(sql, /record\s+jsonb\s+NOT NULL/);
  // Every statement must tolerate a second run: migrate() records what it
  // applied, but a half-applied migration must not wedge the next boot.
  const creates = sql.match(/^\s*CREATE (TABLE|INDEX)/gim) || [];
  const guarded = sql.match(/IF NOT EXISTS/g) || [];
  assert.ok(guarded.length >= creates.length, `${creates.length} CREATEs but only ${guarded.length} guarded`);
  // A run that fails before its beta URL is known has no client. Losing that
  // record is exactly the wrong trade.
  assert.ok(!/client_id\s+integer[^,]*NOT NULL/.test(sql), "client_id must stay nullable");
});

t("003 promotes the flat fields, and is safe to re-run", () => {
  const sql = fs.readFileSync(path.join(__dirname, "migrations", "003-job-run-columns.sql"), "utf8");
  // engine is the whole point: it lives on payload.engine, so "count the
  // designgen runs" could not be a plain WHERE before this column.
  assert.match(sql, /ADD COLUMN IF NOT EXISTS engine\s+text/);
  // Every ADD COLUMN and CREATE must tolerate a second run.
  const adds = sql.match(/ADD COLUMN/g) || [];
  const guardedAdds = sql.match(/ADD COLUMN IF NOT EXISTS/g) || [];
  assert.strictEqual(adds.length, guardedAdds.length, "an unguarded ADD COLUMN would break a re-run");
  const creates = sql.match(/^\s*CREATE (TABLE|INDEX)/gim) || [];
  const guarded = sql.match(/CREATE (TABLE|INDEX) IF NOT EXISTS/g) || [];
  assert.strictEqual(creates.length, guarded.length, "an unguarded CREATE would break a re-run");
  assert.match(sql, /CREATE OR REPLACE VIEW job_stats/, "the view must be replaceable, not create-once");
  // job_steps has to disappear with its run rather than dangle.
  assert.match(sql, /REFERENCES job_runs\(draft_id\) ON DELETE CASCADE/);
});

t("the steps writer does NOT use a data-modifying CTE", () => {
  // A real bug, caught in the logs: `WITH del AS (DELETE ...) INSERT ...` raised
  // "duplicate key value violates unique constraint job_steps_pkey" on every
  // re-save, because every sub-statement of a data-modifying CTE runs against
  // the SAME snapshot — so the INSERT cannot see the DELETE. It has to be two
  // statements in a transaction. This guards the seductive one-liner from
  // coming back.
  const src = fs.readFileSync(path.join(__dirname, "lib", "history", "db.js"), "utf8");
  // The comment above saveJobSteps quotes the broken statement on purpose, as
  // the record of why it is not used. Only real code counts.
  const code = src.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
  assert.ok(!/WITH\s+\w+\s+AS\s*\(\s*DELETE/i.test(code), "the CTE delete-then-insert is back");
  assert.match(code, /BEGIN[\s\S]{0,400}DELETE FROM job_steps[\s\S]{0,900}COMMIT/,
    "the delete and insert must sit inside one explicit transaction");
});

t("a step with no key falls back to its label", () => {
  // build steps carry a stable key; feedback and edit runs describe themselves
  // in prose and have label only — 168 of 492 stored steps. Without the
  // fallback a third of the rows land keyless and "which step fails most
  // often" quietly excludes them.
  const src = fs.readFileSync(path.join(__dirname, "lib", "history", "db.js"), "utf8");
  assert.match(src, /COALESCE\(NULLIF\(s->>'key', ''\), s->>'label', ''\)/);
});

t("the boot path does not race the flush", () => {
  // Two loops writing the same 60 jobs into a four-connection pool produced 57
  // "timeout exceeded when trying to connect" errors in one startup. There is
  // one writer now, and it is sequential.
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  assert.ok(!/HISTORY_DB\.saveJobRuns\(/.test(src), "the second backfill loop is back");
  assert.match(src, /for \(const job of changed\) \{\s*\n\s*try \{ await DB\.saveJobRun\(job\); \}/,
    "job writes must be sequential, not fired in parallel");
});

// ---- slimming the list payload -------------------------------------------
// The Activity list was 3,085,450 bytes because it sent whole job records for
// twenty-five rows. The fix is a deny-list, applied in Postgres for the stored
// half and here for the live half — and the two halves must agree, or the
// payload is small except for whichever jobs happen to be running, which is a
// slow page exactly when somebody is watching a build.

t("slimJob drops the listed fields and keeps the rest", () => {
  const out = REC.slimJob({ draftId: "d1", status: "done", type: "build", mockups: [1, 2], steps: [{ key: "a" }] },
    ["mockups", "steps"]);
  // Two fields are ADDED on the way out rather than carried on the job:
  // `category` names the kind of work so no screen derives it (categoryOf), and
  // `progressPct` stands in for the `steps` this call drops, which the Activity
  // list's progress bar is computed from.
  assert.deepStrictEqual(Object.keys(out).sort(),
    ["category", "draftId", "progressPct", "status", "type"]);
  assert.strictEqual(out.draftId, "d1");
  assert.strictEqual(out.category, "beta");
  assert.strictEqual(out.progressPct, 0);   // one step, not done
});

t("slimJob strips payload sub-keys without touching the job it was given", () => {
  // The live job is the RUNNING build's own object. Deleting a key here would
  // delete it from the build, so the copy has to be a copy all the way down to
  // the payload.
  const job = { draftId: "d1", payload: { prompt: "p", notes: "long", answers: { a: 1 } } };
  const out = REC.slimJob(job, [], ["notes", "answers"]);
  assert.deepStrictEqual(Object.keys(out.payload), ["prompt"]);
  assert.deepStrictEqual(Object.keys(job.payload).sort(), ["answers", "notes", "prompt"],
    "slimJob mutated the job it was handed");
});

t("slimJob leaves a job with no payload alone", () => {
  // The SQL half guards this with a jsonb_typeof CASE; the JS half must agree,
  // or one path invents `payload: {}` on a run that never had one.
  const out = REC.slimJob({ draftId: "d1" }, [], ["notes"]);
  assert.ok(!("payload" in out), "invented a payload key");
  assert.strictEqual(REC.slimJob({ draftId: "d", payload: null }, [], ["notes"]).payload, null);
});

t("the deny-list covers the fields that were measured as heavy", () => {
  const DB = require("./lib/history/db");
  // Measured on a real 25-row page: these were 83% of it, and every one is
  // rendered only by the job detail page, which fetches its job by id.
  for (const f of ["mockups", "steps", "homeContent", "answers", "_lastReportedSig", "feedbackItems"]) {
    assert.ok(DB.LIST_OMIT.includes(f), f + " is missing from LIST_OMIT");
  }
  for (const f of ["notes", "answers"]) {
    assert.ok(DB.PAYLOAD_OMIT.includes(f), f + " is missing from PAYLOAD_OMIT");
  }
  // payload itself must NOT be denied — the list reads the prompt and the repo
  // out of it, and dropping it would blank every row's title.
  assert.ok(!DB.LIST_OMIT.includes("payload"), "payload cannot be in LIST_OMIT");
});

t("the live half of the list is slimmed the same way as the stored half", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  assert.match(src, /HISTORY\.slimJob\(j, HISTORY_DB\.LIST_OMIT, HISTORY_DB\.PAYLOAD_OMIT\)/,
    "the in-memory jobs are not stripped with both lists");
});

t("the slim SQL only rewrites payload when there is one", () => {
  const src = fs.readFileSync(path.join(__dirname, "lib", "history", "db.js"), "utf8");
  // NULL minus an array is NULL, and jsonb_build_object would then hand the
  // browser `payload: null` for a run that never had a payload.
  assert.match(src, /jsonb_typeof\(record->'payload'\) = 'object'/,
    "the payload rewrite is unguarded");
});

t("the db module exposes the job-run api", () => {
  const DB = require("./lib/history/db");
  for (const fn of ["saveJobRun", "saveJobRuns", "listJobRuns", "readJobRun", "jobRunsExist"]) {
    assert.strictEqual(typeof DB[fn], "function", fn + " is not exported");
  }
});

t("with no database configured, every job-run call is a no-op", async () => {
  // The tool ran for months without a database and must still do so: history is
  // a record OF the build, never a participant IN it.
  const DB = require("./lib/history/db");
  if (DB.enabled()) { console.log("       (skipped the off-path — a database IS configured here)"); return; }
  assert.strictEqual(await DB.saveJobRun({ draftId: "x" }), false);
  assert.deepStrictEqual(await DB.listJobRuns(), []);
  assert.strictEqual(await DB.readJobRun("x"), null);
  assert.strictEqual((await DB.jobRunsExist(["x"])).size, 0);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
