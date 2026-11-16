// Live check for two false "still missing" verdicts (Gentle Giant Care,
// edit-1794806648873, 16 Nov): a menu item removed from one dropdown, and a
// service-card list whose words changed while the widget stayed put.
// Snapshots are built by hand in the shape lib/browser/inspector.js reads.
"use strict";
const assert = require("assert");
const V = require("./lib/browser/verify");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
};

const HEADER = { type: "header", id: "338" };
const PAGE = { type: "wp-page", id: "34033" };
let n = 0;
const link = (text, visible, doc = HEADER) => ({ i: n++, tag: "a", id: "nav", ids: ["nav"], text, href: "/x/", visible, doc, fold: "", box: { x: 0, y: visible ? 10 : 0, w: visible ? 80 : 0, h: visible ? 20 : 0 }, style: {} });
// A desktop header: top-level links visible, dropdown links hidden until hover,
// then the phone copy of the whole menu, hidden on desktop.
function menu(tree) {
  const els = [];
  for (const [top, kids] of tree) { els.push(link(top, true)); for (const k of kids) els.push(link(k, false)); }
  for (const [top, kids] of tree) { els.push(link(top, false)); for (const k of kids) els.push(link(k, false)); }
  return { views: { desktop: { elements: els } } };
}
const BEFORE = [
  ["Wellness", ["Peptide Therapy", "Peptide Dosage Calculator", "Hormone Replacement Therapy", "Weight Loss"]],
  ["Regenerative Medicine", ["Peptide Therapy", "Peptide Dosage Calculator", "Exosome Nebulizer & IV", "Stem Cell IV"]],
  ["Sexual Health", ["Penis Enhancement"]],
];
const AFTER = [
  ["Wellness", ["Hormone Replacement Therapy", "Peptide Therapy", "Weight Loss"]],
  ["Regenerative Medicine", ["Exosome Nebulizer & IV", "Stem Cell IV"]],
  ["Sexual Health", ["Penis Enhancement"]],
];
const removal = (label, under) => ({ kind: "menu", quote: "Also remove the peptides here", literal: "", pages: ["header"], menu: { op: "remove", label, under } });

t("removed from one dropdown, still in another: done", () => {
  const r = V.verifyItem(removal("Peptide Therapy", "Regenerative Medicine"), menu(BEFORE), menu(AFTER));
  assert.strictEqual(r.status, "done", r.note);
});
t("second label removed from the same dropdown: done", () => {
  const r = V.verifyItem(removal("Peptide Dosage Calculator", "Regenerative Medicine"), menu(BEFORE), menu(AFTER));
  assert.strictEqual(r.status, "done", r.note);
});
t("still under the named parent: not done", () => {
  const r = V.verifyItem(removal("Peptide Therapy", "Regenerative Medicine"), menu(BEFORE), menu(BEFORE));
  assert.strictEqual(r.status, "not_done", r.note);
  assert.match(r.note, /still has "Peptide Therapy" under Regenerative Medicine/);
});
t("taken from the wrong dropdown: not done", () => {
  const wrong = [["Wellness", ["Peptide Dosage Calculator", "Hormone Replacement Therapy"]], BEFORE[1], BEFORE[2]];
  const r = V.verifyItem(removal("Peptide Therapy", "Regenerative Medicine"), menu(BEFORE), menu(wrong));
  assert.strictEqual(r.status, "not_done", r.note);
});
t("no parent named: fewer copies than before is done, same count is not", () => {
  assert.strictEqual(V.verifyItem(removal("Peptide Therapy", ""), menu(BEFORE), menu(AFTER)).status, "done");
  assert.strictEqual(V.verifyItem(removal("Peptide Therapy", ""), menu(BEFORE), menu(BEFORE)).status, "not_done");
});
t("a move still uses the order check", () => {
  const item = { kind: "menu", quote: "Move HRT as the 1st", menu: { op: "move", label: "Hormone Replacement Therapy", under: "Wellness" },
    menuOrder: { m: ["Wellness", "Regenerative Medicine", "Sexual Health"] }, moved: ["Wellness"] };
  assert.strictEqual(V.verifyItem(item, menu(BEFORE), menu(AFTER)).status, "done");
});

// The client's sentence is never a menu label (Beauty Co footer, 14 Oct; swaps, 13 Oct).
t("no label recorded: the client's short sentence is not looked for", () => {
  const item = { kind: "menu", quote: "arrange the menu order the same as the header", literal: "", pages: ["header"] };
  const r = V.verifyItem(item, menu(BEFORE), menu(AFTER));
  assert.notStrictEqual(r.status, "not_done", r.note);
});
const move = (label, under) => ({ kind: "menu", quote: "Move HRT as the 1st on the list", literal: "", pages: ["header"], menu: { op: "move", label, under } });
t("dropdown move with no recorded order: new place is done", () => {
  const r = V.verifyItem(move("Hormone Replacement Therapy", "Wellness"), menu(BEFORE), menu(AFTER));
  assert.strictEqual(r.status, "done", r.note);
});
t("dropdown move with no recorded order: same place is not done", () => {
  const r = V.verifyItem(move("Hormone Replacement Therapy", "Wellness"), menu(BEFORE), menu(BEFORE));
  assert.strictEqual(r.status, "not_done", r.note);
});
t("dropdown move with only top-level orders recorded still reads the dropdown", () => {
  const item = { ...move("Hormone Replacement Therapy", "Wellness"), menuOrder: { m: ["Wellness", "Regenerative Medicine", "Sexual Health"] }, moved: ["Hormone Replacement Therapy"] };
  assert.strictEqual(V.verifyItem(item, menu(BEFORE), menu(BEFORE)).status, "not_done");
  assert.strictEqual(V.verifyItem(item, menu(BEFORE), menu(AFTER)).status, "done");
});
t("add: the recorded label must show", () => {
  const item = { kind: "menu", quote: "add stem cell IV", literal: "", pages: ["header"], menu: { op: "add", label: "Stem Cell IV", under: "Regenerative Medicine" } };
  assert.strictEqual(V.verifyItem(item, menu(BEFORE), menu(AFTER)).status, "done");
  const gone = [BEFORE[0], ["Regenerative Medicine", ["Exosome Nebulizer & IV"]], BEFORE[2]];
  assert.strictEqual(V.verifyItem(item, menu(BEFORE), menu(gone)).status, "not_done");
});

// Service cards: the edited list widget keeps its place, its words change.
const card = (items) => ({ views: { desktop: { elements: [
  { i: 0, tag: "div", id: "1c71584", ids: ["1c71584", "sec"], kind: "widget", widget: "text-editor", visible: true, doc: PAGE, fold: "", box: { x: 100, y: 900, w: 300, h: 200 }, style: {} },
  ...items.map((x, k) => ({ i: k + 1, tag: "a", id: "1c71584", ids: ["1c71584", "sec"], text: x, href: "/s/", visible: true, doc: PAGE, fold: "", box: { x: 100, y: 900 + k * 20, w: 200, h: 20 }, style: {} })),
] } } });
const section = { kind: "section", quote: "Also remove peptides here:", literal: "", pages: ["/master-all-services/"], ids: { changed: ["1c71584"], removed: [], added: [] } };
t("card list whose words changed in place: done", () => {
  const r = V.verifyItem(section, card(["Peptide Therapy", "Peptide Dosage Calculator", "Stem Cell IV"]), card(["Peptide Dosage Calculator", "Stem Cell IV"]));
  assert.strictEqual(r.status, "done", r.note);
});
t("card list unchanged: still not done", () => {
  const r = V.verifyItem(section, card(["Peptide Therapy", "Stem Cell IV"]), card(["Peptide Therapy", "Stem Cell IV"]));
  assert.strictEqual(r.status, "not_done", r.note);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
