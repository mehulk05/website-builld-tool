// gitops-merge.js: undoing a change after other edits landed on the same file.
// base = right after the change, ours = right before it, theirs = the file now.
"use strict";
const assert = require("assert");
const { merge } = require("./gitops-merge");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok  " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
}
const clone = (x) => JSON.parse(JSON.stringify(x));
const w = (id, title) => ({ id, elType: "widget", widgetType: "heading", settings: { title }, elements: [] });
const page = (...els) => ({ schema_version: 1, elements: els });

t("undo a heading change after an unrelated edit elsewhere on the page", () => {
  const before = page(w("a1", "Our Philosophy"), w("a2", "Book now"));
  const after = page(w("a1", "About Us"), w("a2", "Book now"));        // the change
  const now = page(w("a1", "About Us"), w("a2", "Book today"));        // someone edited since
  const m = merge(after, before, now);
  assert.deepStrictEqual(m.conflicts, []);
  assert.deepStrictEqual(m.merged, page(w("a1", "Our Philosophy"), w("a2", "Book today")));
});

t("the same value changed again since is a conflict, not a guess", () => {
  const before = page(w("a1", "Our Philosophy"));
  const after = page(w("a1", "About Us"));
  const now = page(w("a1", "About Our Team"));
  const m = merge(after, before, now);
  assert.strictEqual(m.merged, undefined);
  assert.match(m.conflicts[0], /elements\[a1\]\.settings\.title/);
});

t("elements are matched by id, so a section added above does not shift anything", () => {
  const before = page(w("a1", "One"), w("a2", "Two"));
  const after = page(w("a1", "One"), w("a2", "Deux"));
  const now = page(w("new", "Added above"), w("a1", "One"), w("a2", "Deux"));
  assert.deepStrictEqual(merge(after, before, now).merged, page(w("new", "Added above"), w("a1", "One"), w("a2", "Two")));
});

t("undoing a removal puts the element back after the one it followed", () => {
  const before = page(w("a1", "One"), w("gone", "Removed by the change"), w("a2", "Two"));
  const after = page(w("a1", "One"), w("a2", "Two"));
  const now = page(w("a1", "One (edited)"), w("a2", "Two"), w("a3", "Three"));
  assert.deepStrictEqual(merge(after, before, now).merged.elements.map((e) => e.id), ["a1", "gone", "a2", "a3"]);
});

t("undoing an addition takes it out, unless it was edited since", () => {
  const before = page(w("a1", "One"));
  const after = page(w("a1", "One"), w("x", "Added by the change"));
  assert.deepStrictEqual(merge(after, before, page(w("a1", "One!"), w("x", "Added by the change"))).merged, page(w("a1", "One!")));
  const m = merge(after, before, page(w("a1", "One"), w("x", "Added, then edited")));
  assert.strictEqual(m.merged, undefined);
});

t("menu items are matched by source_id (the Sage Blog undo)", () => {
  const item = (id, title, order) => ({ source_id: id, parent_source_id: 0, menu_order: order, title });
  const menus = (items) => ({ menus: [{ source_id: 9, slug: "left", items }] });
  const before = menus([item(36, "Blog", 1), item(40, "About", 2)]);
  const after = menus([item(40, "About", 2)]);
  const now = menus([item(1343, "About", 2), item(1344, "Contact", 3)]);   // the admin sync renumbered everything
  const m = merge(after, before, now);
  assert.deepStrictEqual(m.conflicts, []);
  assert.deepStrictEqual(m.merged.menus[0].items.map((i) => i.title), ["Blog", "About", "Contact"]);
});

t("a list without ids changed on both sides is a conflict", () => {
  const before = { classes: ["a", "b"] }, after = { classes: ["a"] }, now = { classes: ["a", "c"] };
  assert.match(merge(after, before, now).conflicts[0], /without ids/);
});

t("identical changes on both sides agree", () => {
  const before = page(w("a1", "Old")), after = page(w("a1", "New"));
  assert.deepStrictEqual(merge(after, before, clone(before)).merged, before);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
