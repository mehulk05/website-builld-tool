// Server-side run filters: category -> types, query parsing, in-memory matching, facet counts.
const assert = require("assert");
const RF = require("./lib/run-filters");
const { CATEGORY_OF, categoryOf } = require("./lib/history/record");
const DB = require("./lib/history/db");

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("ok -", name); };
const sp = (s) => new URLSearchParams(s);

test("category maps to its job types", () => {
  const f = RF.categoryFilter("service-pages", CATEGORY_OF);
  assert.deepStrictEqual(f.types.sort(), ["build-pages", "enrich", "services"]);
  assert.strictEqual(RF.categoryFilter("other", CATEGORY_OF).knownTypes.length, Object.keys(CATEGORY_OF).length);
  assert.deepStrictEqual(RF.categoryFilter("all", CATEGORY_OF), {});
});

test("query parsing ignores junk and only applies the channel to revisions", () => {
  const f = RF.parseRunFilters(sp("cat=revision&status=failed&q=%20faq%20&src=ted"), CATEGORY_OF);
  assert.strictEqual(f.category, "revision"); assert.strictEqual(f.status, "failed");
  assert.strictEqual(f.q, "faq"); assert.strictEqual(f.channel, "ted");
  const g = RF.parseRunFilters(sp("cat=content&status=bogus&src=ted"), CATEGORY_OF);
  assert.strictEqual(g.status, ""); assert.ok(!g.channel);
  assert.ok(RF.parseRunFilters(sp("cat=attention"), CATEGORY_OF).attention);
  assert.ok(!RF.isFiltered(RF.parseRunFilters(sp(""), CATEGORY_OF)));
});

test("in-memory runs match the same rules", () => {
  const f = RF.parseRunFilters(sp("cat=revision&status=running&q=hero"), CATEGORY_OF);
  assert.ok(RF.matchesRun({ category: "revision", status: "queued", editSummary: "Swap the HERO image" }, f));
  assert.ok(!RF.matchesRun({ category: "content", status: "queued", editSummary: "hero" }, f));
  assert.ok(!RF.matchesRun({ category: "revision", status: "done", editSummary: "hero" }, f));
  assert.ok(RF.matchesRun({ status: "done", awaitingApproval: true }, { attention: true }));
});

test("facets count categories, attention and the last day/week", () => {
  const s = RF.summarizeFacets([
    { type: "build", status: "done", n: 5, day: 1, week: 3 },
    { type: "build", status: "error", n: 2, day: 1, week: 2 },
    { type: "edit", source: "ted-content", status: "done", n: 4, week: 4 },
    { type: "edit", source: "", status: "running", n: 1, channel: "ted" },
    { type: "mystery", status: "done", awaiting: true, n: 3 },
  ], categoryOf);
  assert.strictEqual(s.all, 15);
  assert.strictEqual(s.categories.beta.runs, 7); assert.strictEqual(s.categories.beta.failed, 2);
  assert.strictEqual(s.categories.content.runs, 4); assert.strictEqual(s.categories.revision.runs, 1);
  assert.strictEqual(s.categories.other.runs, 3);
  assert.strictEqual(s.attention, 5); assert.strictEqual(s.running, 1);
  assert.strictEqual(s.failedDay, 1); assert.strictEqual(s.doneWeek, 7); assert.strictEqual(s.channels.ted, 1);
});

test("SQL conditions: content takes Content Agent edits, revision excludes them, search is escaped", () => {
  const p1 = [];
  const c1 = DB.runFilterConds(p1, { category: "content", types: ["content-plan"] });
  assert.ok(/OR \(type = 'edit' AND COALESCE/.test(c1[0]));
  const p2 = [];
  const c2 = DB.runFilterConds(p2, { category: "revision", types: ["edit"], status: "failed", q: "50%_off" });
  assert.ok(/AND NOT \(type = 'edit'/.test(c2[0]));
  assert.ok(c2.includes("status = 'error'"));
  assert.strictEqual(p2[1], "%50\\%\\_off%");
  const p3 = [];
  assert.ok(/NOT \(type = ANY/.test(DB.runFilterConds(p3, { category: "other", knownTypes: ["build"] })[0]));
});

test("Pre-release and Onboarding QA are their own tabs, off Revisions (2026-10-14)", () => {
  assert.deepStrictEqual(RF.categoryFilter("pre-release", CATEGORY_OF).types.sort(), ["perform-pr", "pre-release", "pre-release-videos"]);
  assert.deepStrictEqual(RF.categoryFilter("onboarding-qa", CATEGORY_OF).types, ["onboarding-qa"]);
  const rev = RF.categoryFilter("revision", CATEGORY_OF).types;
  for (const t of ["perform-pr", "pre-release", "onboarding-qa"]) assert.ok(!rev.includes(t), t);
  assert.strictEqual(RF.parseRunFilters(sp("cat=onboarding-qa"), CATEGORY_OF).category, "onboarding-qa");
  const f = RF.summarizeFacets([
    { type: "perform-pr", status: "done", n: 3 }, { type: "onboarding-qa", status: "error", n: 1 }, { type: "edit", status: "done", n: 5 },
  ], categoryOf);
  assert.strictEqual(f.categories["pre-release"].runs, 3);
  assert.strictEqual(f.categories["onboarding-qa"].runs, 1);
  assert.strictEqual(f.categories.revision.runs, 5);
  // A run stored when it was filed under Revisions takes its tab from its type.
  const { mergeJobRuns } = require("./lib/history/record");
  const [old] = mergeJobRuns([{ draftId: "perform-pr-1", type: "perform-pr", category: "revision", createdAt: "2026-10-01T00:00:00Z" }], []);
  assert.strictEqual(old.category, "pre-release");
});

console.log(`\n${passed} passed, 0 failed`);
