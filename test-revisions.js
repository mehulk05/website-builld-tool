// Does the Revisions screen put each run in the right channel?
//
// Activity lists every run the tool makes. Revisions lists only beta-site
// changes, split by where the request came from: email, a TED sub-task, Edit
// with AI, or a content-review link. The rule is written twice — JavaScript for
// runs in memory, SQL for runs in job_runs — and the list is paged in the
// database, so a wrong WHERE is not a cosmetic bug: it hides revisions.
//
// No network and no real database: `pg` is replaced with a stand-in that
// records the SQL it is sent, which is what the paging and parameter numbering
// depend on.

const assert = require("assert");
const Module = require("module");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// ---- a stand-in pg ---------------------------------------------------------
const SENT = [];
let ROWS = [];
class FakePool {
  on() {}
  async query(sql, params) { SENT.push({ sql, params }); return { rows: ROWS }; }
}
const realLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === "pg") return { Pool: FakePool };
  return realLoad.call(this, req, ...rest);
};
process.env.BUILDTOOL_DATABASE_URL = "postgres://test/test?sslmode=disable";

const REV = require("./lib/history/revisions");
const DB = require("./lib/history/db");

const edit = (source, extra = {}) => ({ type: "edit", draftId: "e", payload: source ? { source } : {}, ...extra });

(async () => {
  console.log("\nthe channel rule");

  await t("an email edit is Email", () => assert.strictEqual(REV.revisionSource(edit("email")), "email"));
  await t("a TED sub-task edit is TED", () => assert.strictEqual(REV.revisionSource(edit("ted-subtask")), "ted"));
  await t("a content-review edit is Content review", () => assert.strictEqual(REV.revisionSource(edit("content-review")), "review"));
  await t("a design-note run from the review widget is Content review too", () =>
    assert.strictEqual(REV.revisionSource({ type: "feedback", payload: {} }), "review"));
  await t("an edit with no source came from the Studio chat: Edit with AI", () =>
    assert.strictEqual(REV.revisionSource(edit("")), "studio"));
  await t("an edit tagged studio is Edit with AI", () => assert.strictEqual(REV.revisionSource(edit("studio")), "studio"));
  await t("an undo is a revision, in no channel of its own", () =>
    assert.strictEqual(REV.revisionSource({ type: "restore", payload: { undo: true } }), "undo"));
  await t("a snapshot restore is not a revision", () =>
    assert.strictEqual(REV.revisionSource({ type: "restore", payload: {} }), null));
  for (const type of ["build", "enrich", "seo", "pre-release", "perform-pr", "enhancement", "wireframe-audit"]) {
    await t(`a ${type} run is not a revision`, () => assert.strictEqual(REV.revisionSource({ type, payload: { source: "email" } }), null));
  }
  await t("a run with no payload does not throw", () => {
    assert.strictEqual(REV.revisionSource({ type: "edit" }), "studio");
    assert.strictEqual(REV.revisionSource(null), null);
  });

  console.log("\nfiltering and counting");

  const pool = [
    edit("email"), edit("email"), edit("ted-subtask"), edit(""), edit("content-review"),
    { type: "feedback", payload: {} }, { type: "restore", payload: { undo: true } },
    { type: "build", payload: {} }, { type: "restore", payload: {} },
  ];
  await t("All holds every revision and nothing else", () =>
    assert.strictEqual(pool.filter((j) => REV.matches(j, "all")).length, 7));
  await t("a channel holds only its own", () => {
    assert.strictEqual(pool.filter((j) => REV.matches(j, "email")).length, 2);
    assert.strictEqual(pool.filter((j) => REV.matches(j, "review")).length, 2);
    assert.strictEqual(pool.filter((j) => REV.matches(j, "studio")).length, 1);
  });
  await t("the counts agree with the filter", () =>
    assert.deepStrictEqual(REV.countBy(pool), { all: 7, email: 2, ted: 1, studio: 1, review: 2, undo: 1 }));
  await t("an unknown channel in the URL shows everything, not nothing", () => {
    assert.strictEqual(REV.normaliseChannel("nonsense"), "all");
    assert.strictEqual(REV.normaliseChannel("TED"), "ted");
    assert.strictEqual(REV.normaliseChannel(""), "all");
    assert.strictEqual(REV.normaliseChannel("undo"), "all", "undo has no tab of its own");
  });

  console.log("\nthe SQL half says the same thing");

  await t("every source the JS rule knows appears in the SQL rule", () => {
    for (const lit of ["'feedback'", "'restore'", "'edit'", "'email'", "'ted-subtask'", "'content-review'", "'studio'", "'undo'", "'review'", "'ted'"]) {
      assert.ok(REV.SOURCE_SQL.includes(lit), `SOURCE_SQL is missing ${lit}`);
    }
  });

  await t("Activity's listing is unchanged when no revision filter is asked for", async () => {
    SENT.length = 0; ROWS = [];
    await DB.listJobRuns({ limit: 25, offset: 0, slim: true });
    assert.ok(!/CASE\s+WHEN COALESCE/.test(SENT[0].sql), "Activity must not pay for the revision rule");
    assert.strictEqual(SENT[0].params.length, 4, "LIST_OMIT, PAYLOAD_OMIT, limit, offset");
  });

  await t("All filters to revisions with no extra parameter", async () => {
    SENT.length = 0;
    await DB.listJobRuns({ limit: 25, offset: 0, slim: true, revision: "all" });
    assert.match(SENT[0].sql, /WHERE \(CASE[\s\S]*END\) IS NOT NULL/);
    assert.strictEqual(SENT[0].params.length, 4);
    assert.match(SENT[0].sql, /LIMIT \$3 OFFSET \$4/);
  });

  await t("one channel is a bound parameter, numbered after the slim ones", async () => {
    SENT.length = 0;
    await DB.listJobRuns({ limit: 25, offset: 50, slim: true, revision: "ted" });
    assert.match(SENT[0].sql, /END\) = \$3/);
    assert.match(SENT[0].sql, /LIMIT \$4 OFFSET \$5/);
    assert.deepStrictEqual(SENT[0].params.slice(2), ["ted", 25, 50]);
  });

  await t("a channel and a client together still number correctly", async () => {
    SENT.length = 0;
    await DB.listJobRuns({ limit: 10, offset: 0, slim: false, clientKey: "Beauty Co", revision: "email" });
    assert.match(SENT[0].sql, /client_key = \$1 AND \(CASE[\s\S]*END\) = \$2/);
    assert.strictEqual(SENT[0].params[1], "email");
  });

  await t("the channel counts are read into every tab, zero included", async () => {
    SENT.length = 0;
    ROWS = [{ src: "email", n: 4 }, { src: "ted", n: 2 }, { src: "undo", n: 1 }];
    const c = await DB.revisionCounts();
    assert.deepStrictEqual(c, { all: 7, email: 4, ted: 2, studio: 0, review: 0, undo: 1 });
    assert.match(SENT[0].sql, /GROUP BY 1/);
  });

  await t("a database that does not answer gives null counts, not zeroes", async () => {
    const orig = FakePool.prototype.query;
    FakePool.prototype.query = async () => { throw new Error("tunnel dropped"); };
    const errWas = console.error; console.error = () => {};
    try { assert.strictEqual(await DB.revisionCounts(), null); }
    finally { FakePool.prototype.query = orig; console.error = errWas; }
  });

  Module._load = realLoad;
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
