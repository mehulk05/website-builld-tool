// Does a pre-release run adopt only subtasks that can take its reports?
//
// The bug this covers: TED lists two kinds of row under a task. A real sub-task
// has a plain id ("62717"); a template checklist row is "sub_19206" and accepts
// no comments. The release_pre_dev template ships checklist rows titled exactly
// like ours ("Pre-Release: Sitemap & Page Check" ...), and the run adopted by
// title — so on QA client 2264's task 62716 every one of the thirteen reports
// would have been posted to a row that cannot hold it.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// The shape of GET /api/tasks/62716/subtasks on 2026-09-30, trimmed.
const listed = [
  { id: "62717", title: "Pre-Release: Sitemap & Page Check" },
  { id: "sub_19206", title: "Pre-Release: Sitemap & Page Check" },
  { id: "sub_19207", title: "Pre-Release: URL Structure" },
  { id: "sub_19208", title: "Pre-Release: Internal Links" },
];

console.log("\nadopting existing pre-release subtasks");

t("a checklist row is never adopted", () => {
  const m = S.reusableChecklistSubtasks(listed);
  assert.ok(![...m.values()].some((id) => id.startsWith("sub_")));
  assert.strictEqual(m.has("Pre-Release: URL Structure"), false, "so the run creates a real one");
});
t("a real sub-task with the same title as a checklist row is still adopted", () => {
  const m = S.reusableChecklistSubtasks(listed);
  assert.strictEqual(m.get("Pre-Release: Sitemap & Page Check"), "62717");
});
t("the same holds when the checklist row is listed first", () => {
  const m = S.reusableChecklistSubtasks([listed[1], listed[0]]);
  assert.strictEqual(m.get("Pre-Release: Sitemap & Page Check"), "62717");
});
t("titles are matched trimmed, and junk rows are ignored", () => {
  const m = S.reusableChecklistSubtasks([null, { id: "", title: "x" }, { id: "70001", title: "  Pre-Release: Favicon " }]);
  assert.deepStrictEqual([...m.entries()], [["Pre-Release: Favicon", "70001"]]);
});
t("nothing listed means nothing to adopt", () => {
  assert.strictEqual(S.reusableChecklistSubtasks(undefined).size, 0);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
