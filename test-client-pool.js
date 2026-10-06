// Does every run land under the client it belongs to?
//
// The client pool is keyed on the build target, and two separate gaps meant a
// whole job type never reached it:
//
//   1. POOL_TYPES listed "pages", which is not a type any job is created with.
//      The real one is "services". Twenty-eight service-page runs were dropped.
//   2. A services job carried no repo and no liveUrl, so even once the type
//      matched, poolSiteKey() fell through to `draft:<id>` and the run became a
//      client of its own instead of joining the build it came from.
//
// Both are the kind of mistake that reads fine and rots quietly, so they are
// pinned here against the source rather than against a running server: the
// functions are pure, and requiring server.js would start one.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const SRC = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
const fn = (name) => new RegExp("function " + name + "\\([\\s\\S]*?\\r?\\n\\}").exec(SRC)[0];

// poolTarget normalizes the repo; the real one strips a github.com prefix and a
// .git suffix, which is all these cases need.
const normalizeRepo = (r) => (r ? String(r).replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "") : null);
const TED_CLIENT = require("./lib/ted-client-id");
eval(fn("poolTarget"));
eval(fn("poolSiteKey"));
eval(fn("poolPageCounts"));

const REPO = "G99agency/contourmedicalaesthetics";
const URL_ = "https://contourmedicalaesthetics.gogroth.com/";

const buildJob = {
  type: "build", draftId: "contour-266-1790672160", businessName: "Contour Medical Aesthetics",
  repo: REPO, liveUrl: URL_, planTotals: { total: 4, built: 4, pending: 0 }, payload: {},
};
const servicesJob = {
  type: "services", draftId: "svc-contour-266-1790672160-1790673055742",
  businessName: "Contour Medical Aesthetics", repo: REPO, liveUrl: URL_,
  payload: { parentDraftId: "contour-266-1790672160", betaSiteRepo: REPO, betaSiteUrl: URL_ },
};

console.log("\nwhich job types reach the pool");

t("the set names types that jobs are really created with", () => {
  const set = /const POOL_TYPES = new Set\(\[([^\]]*)\]\)/.exec(SRC)[1];
  const listed = set.split(",").map((x) => x.trim().replace(/^"|"$/g, "")).filter(Boolean);
  for (const type of listed) {
    assert.ok(
      new RegExp('type: "' + type + '"').test(SRC),
      `POOL_TYPES lists "${type}", but no job is ever created with that type`
    );
  }
});

t("service-page runs are accepted", () => {
  const set = /const POOL_TYPES = new Set\(\[([^\]]*)\]\)/.exec(SRC)[1];
  assert.match(set, /"services"/, "service-page runs are dropped from the client pool");
});

console.log("\nwhich client a run is filed under");

t("a services job lands on the same client as its build", () => {
  assert.strictEqual(poolSiteKey(buildJob), REPO);
  assert.strictEqual(poolSiteKey(servicesJob), poolSiteKey(buildJob));
});

t("a services job with no target would be an orphan — so it must carry one", () => {
  const stripped = { ...servicesJob, repo: null, liveUrl: null, payload: { parentDraftId: "x" } };
  assert.match(poolSiteKey(stripped), /^draft:/, "the fallback this change exists to avoid");
  // and the constructor is what prevents it
  const ctor = fn("newServicesJob");
  assert.match(ctor, /repo: payload\.betaSiteRepo/);
  assert.match(ctor, /liveUrl: payload\.betaSiteUrl/);
});

t("every caller hands the services job its parent's target", () => {
  const calls = SRC.split("enqueueServicesJob({").slice(1);
  assert.ok(calls.length >= 2, "expected both call sites");
  for (const c of calls) {
    const args = c.slice(0, 500);
    assert.match(args, /betaSiteRepo:/, "a caller enqueues a services job with no repo");
    assert.match(args, /betaSiteUrl:/, "a caller enqueues a services job with no beta URL");
  }
});

t("a services row never blanks the build's page counts", () => {
  // The pool merge copies non-null fields only, so these must all be null:
  // a services run knows nothing about page coverage and must not claim zero.
  const counts = poolPageCounts(servicesJob);
  for (const [k, v] of Object.entries(counts)) {
    assert.strictEqual(v, null, `${k} would overwrite the build's own figure`);
  }
});

console.log("\nwhich kind of work a run is");

const REC = require("./lib/history/record");

t("every job type the code creates has a category", () => {
  // A type with no category falls to "other" and shows up in a section of its own
  // rather than vanishing — but it should be a deliberate choice, not a surprise.
  // `type:` on its own, never post_type / content_type / a JSON-schema "type".
  const created = [...SRC.matchAll(/(?<![\w_])type: "([a-z-]+)"/g)].map((m) => m[1]);
  const SCHEMA = ["string", "array", "object", "integer", "text", "jpeg", "number", "boolean"];
  const real = [...new Set(created)].filter((x) => !SCHEMA.includes(x));
  const missing = real.filter((x) => REC.categoryOf(x) === "other");
  assert.deepStrictEqual(missing, [], `no category for: ${missing.join(", ")}`);
});

t("the categories are the four people name", () => {
  assert.strictEqual(REC.categoryOf("build"), "beta");
  assert.strictEqual(REC.categoryOf("services"), "service-pages");
  assert.strictEqual(REC.categoryOf("feedback"), "content");
  assert.strictEqual(REC.categoryOf("edit"), "revision");
});

t("an unknown type is filed, not dropped", () => {
  assert.strictEqual(REC.categoryOf("something-new"), "other");
  assert.strictEqual(REC.categoryOf(undefined), "other");
});

t("every listed run carries its category", () => {
  // Both screens read job.category instead of deriving it, so if slimJob stops
  // attaching it the filters quietly fall back to raw type names.
  const slim = REC.slimJob({ draftId: "x", type: "services", payload: {} }, [], []);
  assert.strictEqual(slim.category, "service-pages");
});

// One TED client = one row, whatever repository its runs used (lib/ted-client-id.js).
t("a run that knows its TED client is filed under that client, not its repo", () => {
  assert.strictEqual(poolSiteKey({ ...buildJob, payload: { tedClientId: "2338" } }), "ted:2338");
  // The same client's run on the shared team site lands on the same row.
  assert.strictEqual(poolSiteKey({ type: "build", draftId: "331", repo: "G99agency/prodteam.gogroth.com", payload: { tedClientId: 2338 } }), "ted:2338");
});
t("a run started from TED carries the client only in siteId ted-<id>; that is enough", () => {
  assert.strictEqual(poolSiteKey({ type: "perform-pr", draftId: "perform-pr-1", payload: { siteId: "ted-2264", githubRepo: "G99agency/prodteam.gogroth.com" } }), "ted:2264");
});
t("a run tied to no TED client keeps its repository row", () => {
  assert.strictEqual(poolSiteKey(buildJob), REPO);
  assert.strictEqual(poolSiteKey({ type: "build", draftId: "x", payload: { siteId: "man-prodteam" }, repo: "G99agency/prodteam.gogroth.com" }), "G99agency/prodteam.gogroth.com");
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
