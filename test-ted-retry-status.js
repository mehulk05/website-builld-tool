// TED 91736 (Solara Aevum, 9 Nov): both changes were on the beta site, and the
// Run Automation page said "Not done", 0 of 2.
//
//   1. "Change AESTHETICS to BIOHACKING": the label already read "Biohacking" (a
//      WP admin edit on 4 Nov). The editor said so, but as G99-CHECKED, which is
//      "needs clarification", so the item was not counted as done.
//   2. "Align the Conditions menu titles": the first pass failed ("min-height is
//      not an Elementor setting name"), the retry made the change and the diff
//      confirmed it, but the retry's write named no item, so the first failure
//      stayed on the item and it read "not done".
//
// No network, no model.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const V = require("./lib/ted/verification");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const FIRST_FAIL = { status: "not_done", note: 'could not change resources/templates/elementor-header-15/elementor.json: "min-height" on 577e6e4 is not an Elementor setting name' };

console.log("1. a retry that made the change replaces the first pass's failure");

t("an item with no result takes the verdict", () => {
  assert.strictEqual(V.takesVerdict({ n: 1 }, { n: 1, done: false }), true);
});
t("a retried item whose first pass failed takes a confirmed verdict", () => {
  const it = { n: 2, retried: true, result: { ...FIRST_FAIL } };
  const verdict = { n: 2, done: true, how: "reviewed" };
  assert.strictEqual(V.takesVerdict(it, verdict), true);
  it.result = V.initialResult(verdict);
  assert.strictEqual(it.result.status, "done");
});
t("a retried item the diff still does not confirm keeps its failure", () => {
  assert.strictEqual(V.takesVerdict({ n: 2, retried: true, result: { ...FIRST_FAIL } }, { n: 2, done: false }), false);
  assert.strictEqual(V.takesVerdict({ n: 2, retried: true, result: { ...FIRST_FAIL } }, { n: 2, done: null }), false);
});
t("an item that was not retried keeps its result", () => {
  assert.strictEqual(V.takesVerdict({ n: 2, result: { ...FIRST_FAIL } }, { n: 2, done: true }), false);
});
t("a retried item that is not a failure is not overwritten", () => {
  assert.strictEqual(V.takesVerdict({ n: 1, retried: true, result: { status: "already", note: "x" } }, { n: 1, done: true }), false);
});

console.log("\n2. \"already the way they want it\" is done, not a question");

const HEADER_TEXT = JSON.stringify({ elements: [
  { settings: { title: "Aesthetics" } },
  { settings: { title: "Biohacking " } },
  { settings: { title: "Biohacking & Recovery" } },
] });
const label = () => ({ n: 1, action: "do", title: "Change 'AESTHETICS' label to 'BIOHACKING'", literal: "BIOHACKING", replaces: "AESTHETICS",
  files: ["resources/templates/elementor-header-15/elementor.json::doc"] });

t("the editor's already line is recognised, and is not a check-back", () => {
  const line = "G99-ALREADY: The label above Biohacking & Recovery already reads Biohacking.";
  const m = line.match(S.ALREADY_RE);
  assert.ok(m);
  assert.match(m[1], /^The label above/);
  assert.ok(!line.match(S.CHECKED_RE));
  assert.ok(!"<!-- G99 EDITABLE VIEW -->\n{}".match(S.ALREADY_RE), "a normal view is not an already line");
});
t("the editor is told to answer G99-ALREADY when it is already that way", () => {
  assert.match(S.CHECK_FIRST, /it is already the way they want it/);
  assert.match(S.CHECK_FIRST, /G99-ALREADY:/);
  assert.match(S.CHECK_FIRST, /G99-CHECKED:/);
});
t("already, with the asked-for words in the item's files, is recorded as already", () => {
  const it = { ...label(), alreadySeen: ["The label above Biohacking & Recovery already reads Biohacking."] };
  const r = S.editorCheckResult(it, HEADER_TEXT);
  assert.strictEqual(r.status, "already");
  assert.match(r.note, /already reads Biohacking/);
});
t("already, but the words are not in the files, goes to a person as checked", () => {
  const it = { ...label(), alreadySeen: ["It already reads Biohacking."] };
  const r = S.editorCheckResult(it, JSON.stringify({ elements: [{ settings: { title: "Aesthetics" } }] }));
  assert.strictEqual(r.status, "checked");
});
t("already for a style item (no words to look for) is taken as already", () => {
  const it = { n: 2, action: "do", literal: "", alreadySeen: ["All five titles already sit on one line."] };
  assert.strictEqual(S.editorCheckResult(it, "").status, "already");
});
t("a check-back stays checked, and an item that wrote something gets nothing here", () => {
  assert.strictEqual(S.editorCheckResult({ n: 3, checked: ["No setting makes one item bigger."] }, "").status, "checked");
  assert.strictEqual(S.editorCheckResult({ n: 3, wrote: 1, checked: ["x"] }, ""), null);
  assert.strictEqual(S.editorCheckResult({ n: 3, result: { status: "done" }, checked: ["x"] }, ""), null);
  assert.strictEqual(S.editorCheckResult({ n: 3 }, ""), null);
});

console.log("\n3. the Run Automation page counts both");

t("the Solara run reads 2 of 2 done", () => {
  const items = [
    { ...label(), result: S.editorCheckResult({ ...label(), alreadySeen: ["The label already reads Biohacking."] }, HEADER_TEXT) },
    { n: 2, action: "do", title: "Align column titles and lists in Conditions menu", retried: true, result: { ...FIRST_FAIL } },
  ];
  const verdict = { n: 2, done: true, how: "reviewed" };
  if (V.takesVerdict(items[1], verdict)) items[1].result = V.initialResult(verdict);
  const r = S.tedRunResult({ tedChecklist: { items } });
  assert.strictEqual(r.done, 2);
  assert.strictEqual(r.total, 2);
  assert.deepStrictEqual(r.open, []);
  assert.match(r.doneTitles[0], /\(already in place\)/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
