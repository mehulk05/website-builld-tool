// A list's rows move whole: an icon list's row is its words AND its link.
// Solara's footer (job edit-1796097886635, 1 Dec 2026) was "reordered" by
// rewriting each row's words in ::doc, so every label opened another page.
// Offline: the footer list as it was before that edit.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GJ = require("./gitops-json");
const LAYOUT = require("./gitops-layout");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok  " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
}

const tag = (post) => `[elementor-tag id="282e46f" name="internal-url" settings="${encodeURIComponent(JSON.stringify({ type: "post", post_id: String(post) }))}"]`;
const row = (_id, text, post) => ({ text, selected_icon: { value: "", library: "" }, _id, __dynamic__: { link: tag(post) } });
function footer() {
  return {
    elements: [{ id: "c1", elType: "container", settings: {}, elements: [
      { id: "h1", elType: "widget", widgetType: "heading", settings: { title: "Treatments" }, elements: [] },
      { id: "192dce3", elType: "widget", widgetType: "icon-list", settings: { icon_list: [
        row("5fedcbd", "Biohacking & Aesthetics", 1469),
        row("ce8ba98", "Restorative Skin & Hair Rituals", 4085),
        row("c98cf55", "Biohacking & Recovery", 4093),
        row("3427a06", "Precision Lift & Sculpt", 4070),
        { text: "Injectables", selected_icon: { value: "", library: "" }, _id: "beddf45", link: { url: "{{SITE_URL}}/injectables/" } },
        row("cbce546", "Body Sculpting", 4083),
        row("4d6e95e", "Personalized Consultations", 4276),
      ] }, elements: [] },
    ] }],
  };
}
const list = (doc) => doc.elements[0].elements[1].settings.icon_list;
const linkOf = (r) => (r.__dynamic__ ? decodeURIComponent(r.__dynamic__.link).match(/"post_id":"(\d+)"/)[1] : r.link.url);
const pairs = (doc) => list(doc).map((r) => `${r.text} -> ${linkOf(r)}`);
const view = (doc, labels) => labels.map((l, i) => `<!--G99 192dce3 icon_list.${i}.text-->${l}<!--/G99 192dce3-->`).join("\n");

const WANT = [
  "Personalized Consultation -> 4276",
  "Precision Lift & Sculpt -> 4070",
  "Injectables -> {{SITE_URL}}/injectables/",
  "Body Sculpting -> 4083",
  "Skin & Hair Rituals -> 4085",
  "Biohacking & Recovery -> 4093",
];

console.log("::doc — a reorder written as relabelled rows");
t("the exact Solara edit: rows move with their links, renames kept", () => {
  const doc = footer();
  // What the editor wrote: six labels in the new order, the removed one left last.
  const r = GJ.applyDoc(doc, view(doc, ["Personalized Consultation", "Precision Lift & Sculpt", "Injectables", "Body Sculpting", "Skin & Hair Rituals", "Biohacking & Recovery", "Biohacking & Aesthetics"]));
  assert.deepStrictEqual(pairs(doc), [...WANT, "Biohacking & Aesthetics -> 1469"]);
  assert.deepStrictEqual(r.reorderedLists, ["192dce3.icon_list"]);
  assert.deepStrictEqual(r.menuOrder["192dce3"].slice(0, 3), ["Personalized Consultation", "Precision Lift & Sculpt", "Injectables"]);
  assert.ok(r.moved.includes("Personalized Consultation"));
  assert.ok(r.changedIds.includes("192dce3"));
  assert.ok(list(doc).every((x, i, a) => a.findIndex((y) => y._id === x._id) === i), "every row once");
});
t("a plain rename stays a rename (the link does not move)", () => {
  const doc = footer();
  const labels = list(doc).map((x) => x.text);
  labels[6] = "Personalized Consultation";
  const r = GJ.applyDoc(doc, view(doc, labels));
  assert.strictEqual(pairs(doc)[6], "Personalized Consultation -> 4276");
  assert.strictEqual(r.reorderedLists, undefined);
});
t("one label copied onto another row is not taken for a reorder", () => {
  const doc = footer();
  const labels = list(doc).map((x) => x.text);
  labels[0] = "Body Sculpting";
  GJ.applyDoc(doc, view(doc, labels));
  assert.strictEqual(pairs(doc)[0], "Body Sculpting -> 1469");
});
t("a reorder that cannot be matched row for row is refused", () => {
  const doc = footer();
  assert.throws(() => GJ.applyDoc(doc, view(doc, ["Precision Lift & Sculpt", "Body Sculpting", "Alpha", "Beta", "Gamma", "Delta", "Epsilon"])), /ORDER 192dce3 ITEMS/);
});

console.log("::layout — ORDER and REMOVE ITEM on a plain list");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99-listrows-"));
const rel = "resources/templates/elementor-footer-45/elementor.json";
const reset = () => {
  fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), JSON.stringify(footer(), null, 4));
};
const read = () => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const layout = () => GJ.readVirtual(root, rel + "::layout");

t("the outline numbers the list's rows with where each goes", () => {
  reset();
  const v = layout();
  assert.ok(v.includes('item 1 "Biohacking & Aesthetics" -> page #1469'), v);
  assert.ok(v.includes('item 5 "Injectables" -> {{SITE_URL}}/injectables/'), v);
  assert.ok(v.includes("ORDER <list id> ITEMS"), "the header teaches ORDER");
});
t("REMOVE ITEM + ORDER do the Solara request in one go", () => {
  reset();
  const r = GJ.writeVirtual(root, rel + "::layout", layout() + '\nREMOVE 192dce3 ITEM 1 CONTAINING "Biohacking & Aesthetics"\nORDER 192dce3 ITEMS 7, 4, 5, 6, 2, 3\n');
  const doc = read();
  assert.deepStrictEqual(pairs(doc), [
    "Personalized Consultations -> 4276", "Precision Lift & Sculpt -> 4070", "Injectables -> {{SITE_URL}}/injectables/",
    "Body Sculpting -> 4083", "Restorative Skin & Hair Rituals -> 4085", "Biohacking & Recovery -> 4093",
  ]);
  assert.deepStrictEqual(r.removedText, ["Biohacking & Aesthetics"]);
  assert.deepStrictEqual(r.menuOrder["192dce3"][0], "Personalized Consultations");
  assert.ok(Array.isArray(r.movedLabels) && r.movedLabels.length >= 2);
  assert.ok(r.changedIds.includes("192dce3"));
  assert.deepStrictEqual(r.idsRemoved, [], "no element removed, only a row");
});
t("ORDER before REMOVE ITEM works the same", () => {
  reset();
  GJ.writeVirtual(root, rel + "::layout", layout() + '\nORDER 192dce3 ITEMS 7, 4, 5, 6, 2, 3\nREMOVE 192dce3 ITEM 1 CONTAINING "Biohacking & Aesthetics"\n');
  assert.strictEqual(list(read()).length, 6);
  assert.strictEqual(list(read())[0].text, "Personalized Consultations");
});
t("ORDER must name every row left, once", () => {
  reset();
  assert.throws(() => GJ.writeVirtual(root, rel + "::layout", layout() + "\nORDER 192dce3 ITEMS 7, 4, 5\n"), /item 1, 2, 3, 6 is missing/);
  assert.throws(() => GJ.writeVirtual(root, rel + "::layout", layout() + "\nORDER 192dce3 ITEMS 7, 7, 1, 2, 3, 4, 5\n"), /named twice/);
  assert.throws(() => GJ.writeVirtual(root, rel + "::layout", layout() + "\nORDER 192dce3 ITEMS 1, 2, 3, 4, 5, 6, 7, 8\n"), /has no item 8/);
  assert.throws(() => GJ.writeVirtual(root, rel + "::layout", layout() + "\nORDER 192dce3 ITEMS 1, 2, 3, 4, 5, 6, 7\n"), /already in that order/);
  assert.throws(() => GJ.writeVirtual(root, rel + "::layout", layout() + "\nORDER h1 ITEMS 1\n"), /h1 is not a list/);
  assert.strictEqual(list(read()).length, 7, "nothing written");
});
t("REMOVE ITEM checks the words and never empties the list", () => {
  reset();
  assert.throws(() => GJ.writeVirtual(root, rel + "::layout", layout() + '\nREMOVE 192dce3 ITEM 1 CONTAINING "Botox"\n'), /no single item/);
  const all = [1, 2, 3, 4, 5, 6, 7].map((n) => `REMOVE 192dce3 ITEM ${n} CONTAINING "${list(footer())[n - 1].text}"`).join("\n");
  assert.throws(() => GJ.writeVirtual(root, rel + "::layout", layout() + "\n" + all + "\n"), /no rows/);
  // The number is a hint; the words decide when only one row holds them.
  GJ.writeVirtual(root, rel + "::layout", layout() + '\nREMOVE 192dce3 ITEM 3 CONTAINING "Body Sculpting"\n');
  assert.ok(!list(read()).some((x) => x.text === "Body Sculpting"));
  assert.strictEqual(list(read()).length, 6);
});
fs.rmSync(root, { recursive: true, force: true });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
