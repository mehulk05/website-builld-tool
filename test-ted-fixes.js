// The fixes that came out of TED 74635 (NUVO), in one place.
//
//   1. A JSON file keeps its own indentation. NUVO's home page was 2-space and
//      was written back at 4, so changing one heading was a 1,459-line diff.
//   2. "Change X to Y" is not attempted when X is not on the page. NUVO's files
//      had no "OUR PHILOSOPHY" (the beta site was showing another client's
//      content), and the planner changed a different heading instead.
//   3. The plan comment says what cannot be done as asked, instead of promising it.
//
// No network, no model.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const G = require("./gitops-json");
const R = require("./lib/ted/report");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

console.log("\n1. a JSON file keeps its own indentation");

const doc = { schema_version: 1, elements: [{ id: "h1", elType: "widget", widgetType: "heading", settings: { title: "Advanced Medical Aesthetics" }, elements: [] }] };
const roundTrip = (written) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gj-indent-"));
  const pg = path.join(dir, "resources", "pages", "home");
  fs.mkdirSync(pg, { recursive: true });
  fs.writeFileSync(path.join(pg, "elementor.json"), written);
  const rel = "resources/pages/home/elementor.json" + G.SEP + "doc";
  G.writeVirtual(dir, rel, G.readVirtual(dir, rel).replace("Advanced Medical Aesthetics", "Our philosophy"));
  const after = fs.readFileSync(path.join(pg, "elementor.json"), "utf8");
  return { after, changed: after.split("\n").filter((l, i) => l !== written.split("\n")[i]) };
};

t("a 2-space file stays 2-space: one heading, one changed line", () => {
  const { after, changed } = roundTrip(JSON.stringify(doc, null, 2));
  assert.strictEqual(changed.length, 1, `${changed.length} lines changed`);
  assert.match(after, /^\{\n  "schema_version"/);
});
t("a tab-indented file stays tab-indented", () => {
  const { after, changed } = roundTrip(JSON.stringify(doc, null, "\t"));
  assert.strictEqual(changed.length, 1);
  assert.match(after, /^\{\n\t"schema_version"/);
});
t("a one-line file stays on one line", () => {
  const { after } = roundTrip(JSON.stringify(doc));
  assert.ok(!after.trim().includes("\n"));
});
t("the exporter's 4 spaces are still 4", () => {
  const { changed } = roundTrip(JSON.stringify(doc, null, 4));
  assert.strictEqual(changed.length, 1);
});
t("indentOf reads what a file uses", () => {
  assert.strictEqual(G.indentOf('{\n  "a": 1\n}'), 2);
  assert.strictEqual(G.indentOf('{\n    "a": 1\n}'), 4);
  assert.strictEqual(G.indentOf('{\n\t"a": 1\n}'), "\t");
  assert.strictEqual(G.indentOf('{"a":1}'), 0);
});

console.log("\n2. the text to replace must be on the page");

// What NUVO's home page view looked like: the hero heading, no "philosophy" anywhere.
const nuvoView = `<!--G99 abc123 title-->Advanced<br><span style="color:#b3893f;text-transform:uppercase;">Medical Aesthetics</span><br>Designed Around You<!--/G99 abc123-->`;
t("text that is not there is not found (the NUVO case)", () => {
  assert.strictEqual(S.literalPresent("OUR PHILOSOPHY", nuvoView), false);
});
t("text that is there is found, whatever its case or markup", () => {
  assert.strictEqual(S.literalPresent("medical aesthetics", nuvoView), true);
  assert.strictEqual(S.literalPresent("MEDICAL AESTHETICS", nuvoView), true);
});

console.log("\n2b. wording that is already on the page (TED 86119, Sandpoint)");

// The page file as the exporter writes it: escaped quotes, a ’, markup.
const sandpoint = `{"editor": "<p>You\\u2019re tired of pencils.<\\/p>\\n<p>At Refined Aesthetics, our permanent makeup artist offers this microblading semi-permanent treatment for <strong>$400<\\/strong>, including your 6-week touch-up appointment.<\\/p>"}`;
const asked = { literal: "At Refined Aesthetics, our permanent makeup artist offers this microblading semi-permanent treatment for $400, including your 6-week touch-up appointment.", replaces: "", pages: ["/services/microblading/"] };
t("the exact new wording, already there, is 'already in place' through escapes and markup", () => {
  assert.strictEqual(S.alreadyInPlace(asked, sandpoint), true);
});
t("a different price, a short value, or old words still there are not", () => {
  assert.strictEqual(S.alreadyInPlace({ ...asked, literal: asked.literal.replace("$400", "$450") }, sandpoint), false);
  assert.strictEqual(S.alreadyInPlace({ ...asked, literal: "$400" }, sandpoint), false);
  assert.strictEqual(S.alreadyInPlace({ ...asked, replaces: "You’re tired of pencils." }, sandpoint), false);
  assert.strictEqual(S.alreadyInPlace({ ...asked, literal: "" }, sandpoint), false);
});

console.log("\n3. the plan says what cannot be done as asked");

const checklist = { items: [
  { n: 1, action: "do", title: "Change the philosophy heading", pages: ["/"], result: { status: "not_done", note: '"OUR PHILOSOPHY" is not on / in this site\'s files, so nothing was changed for it.' } },
  { n: 2, action: "do", title: "Rename a menu item", pages: ["header"] },
] };
const plan = R.planComment(checklist, { jobId: "edit-1", businessName: "NUVO", mention: { id: "15", name: "Apurva Ghute" } });
t("an impossible item is not promised", () => {
  assert.match(plan, /I will do \(1\)/);
  assert.doesNotMatch(plan, /I will do \(2\)/);
});
t("it is listed as cannot-do, with the reason, and the assignee is tagged", () => {
  assert.match(plan, /Cannot do as asked \(1\) <span data-member-id="15"/);
  assert.match(plan, /is not on \/ in this site&#39;s files|is not on \/ in this site's files/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
