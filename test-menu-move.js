"use strict";
// node test-menu-move.js - a menu item MOVED in code (lib/gitops/menu-ops.js), in every
// menu that has it, through the same menus.json::doc view and writer a model's edit uses.
//
// Gentle Giant Care (edit-1794905382178, 17 Nov): "In the WELLNESS menu, move Weight
// Loss to the top of the list, in every menu (Master, Atlanta and Beverly Hills)". The
// model handed the whole view reordered the Master Menu only; the WordPress check
// failed the run. Same on 16 Nov with HRT (PR #35).
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GJ = require("./gitops-json");
const MO = require("./lib/gitops/menu-ops");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n      ", e.message); } };

let sid = 0;
const item = (title, parent = 0) => ({ source_id: ++sid, parent_source_id: parent, menu_order: sid, title, url: `{{SITE_URL}}/${title.toLowerCase().replace(/[^a-z]+/g, "-")}/`, type: "custom", object: "custom", target: "" });
function menuItems(wellness, regen) {
  const loc = item("Locations"), atl = item("Atlanta GA", loc.source_id);
  const w = item("Wellness");
  const wk = wellness.map((x) => item(x, w.source_id));
  const r = item("Regenerative Medicine");
  const rk = regen.map((x) => item(x, r.source_id));
  const c = item("Concierge Medicine");
  return [loc, atl, w, ...wk, r, ...rk, c];
}
function site() {
  sid = 0;
  const regen = ["Exosome Nebulizer &#038; IV", "Stem Cell IV"];
  const master = menuItems(["Hormone Replacement Therapy", "Peptide Therapy", "Peptide Dosage Calculator", "Weight Loss", "Infrared Sauna"], regen);
  const atlanta = menuItems(["Hormone Replacement Therapy", "Peptide Therapy", "Weight Loss", "Infrared Sauna"], regen);
  const beverly = menuItems(["Hormone Replacement Therapy", "Peptide Therapy", "Weight Loss"], regen);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "menu-move-"));
  fs.mkdirSync(path.join(root, "resources"));
  fs.writeFileSync(path.join(root, "resources", "site.json"), "{}");
  fs.writeFileSync(path.join(root, "resources", "menus.json"), JSON.stringify({ menus: [
    { name: "Master Menu", slug: "master-menu", items: master },
    { name: "Atlanta Menu", slug: "atlanta-menu", items: atlanta },
    { name: "Beverly Hill Menu", slug: "beverly-hill-menu", items: beverly },
    { name: "migration menu", slug: "migration-menu", items: [] },
  ] }, null, 2));
  return root;
}
const VIEW = "resources/menus.json::doc";
const menus = (root) => JSON.parse(fs.readFileSync(path.join(root, "resources", "menus.json"), "utf8")).menus;
// A parent's children in menu order, as the plugin rebuilds them.
const under = (root, slug, parent) => {
  const m = menus(root).find((x) => x.slug === slug);
  const p = m.items.find((i) => i.title === parent);
  return m.items.filter((i) => i.parent_source_id === p.source_id).sort((a, b) => a.menu_order - b.menu_order).map((i) => i.title);
};
const top = (root, slug) => { const m = menus(root).find((x) => x.slug === slug); return m.items.filter((i) => !i.parent_source_id).sort((a, b) => a.menu_order - b.menu_order).map((i) => i.title); };
const move = (root, want) => {
  const r = MO.editMenuView(GJ.readVirtual(root, VIEW), { op: "move", ...want });
  if (!r.error) GJ.writeVirtual(root, VIEW, r.content);
  return r;
};

// ---- where, from the words ---------------------------------------------------------------
t("movePlace reads the sender's words", () => {
  assert.deepStrictEqual(MO.movePlace('In the WELLNESS menu, move "Weight Loss" to the top of the list, in every menu'), { at: "first" });
  assert.deepStrictEqual(MO.movePlace("Move HRT as the 1st on the list for all pages and locations"), { at: "first" });
  assert.deepStrictEqual(MO.movePlace("put Blog last"), { at: "last" });
  assert.deepStrictEqual(MO.movePlace("move it to the bottom of the dropdown"), { at: "last" });
  assert.deepStrictEqual(MO.movePlace('move Weight Loss after "Peptide Therapy" in the menu'), { at: "after", ref: "Peptide Therapy" });
  assert.deepStrictEqual(MO.movePlace("put Infrared Sauna above Weight Loss."), { at: "before", ref: "Weight Loss" });
  assert.strictEqual(MO.movePlace("swap the menu items around please"), null);
  // The quote decides; the instruction only when the quote does not say.
  assert.deepStrictEqual(MO.movePlace("move weight loss please", "make it the FIRST item in the Wellness dropdown"), { at: "first" });
});

// ---- the Gentle Giant case ------------------------------------------------------------
t("Gentle Giant: Weight Loss to the top under Wellness - in all three menus", () => {
  const root = site();
  const r = move(root, { label: "Weight Loss", under: "Wellness", place: { at: "first" } });
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.changed.map((c) => c.menu), ["Master Menu", "Atlanta Menu", "Beverly Hill Menu"]);
  assert.deepStrictEqual(under(root, "master-menu", "Wellness"), ["Weight Loss", "Hormone Replacement Therapy", "Peptide Therapy", "Peptide Dosage Calculator", "Infrared Sauna"]);
  assert.deepStrictEqual(under(root, "atlanta-menu", "Wellness"), ["Weight Loss", "Hormone Replacement Therapy", "Peptide Therapy", "Infrared Sauna"]);
  assert.deepStrictEqual(under(root, "beverly-hill-menu", "Wellness"), ["Weight Loss", "Hormone Replacement Therapy", "Peptide Therapy"]);
});
t("nothing else moves: top level, other dropdowns, parents", () => {
  const root = site();
  move(root, { label: "Weight Loss", under: "Wellness", place: { at: "first" } });
  for (const slug of ["master-menu", "atlanta-menu", "beverly-hill-menu"]) {
    assert.deepStrictEqual(top(root, slug), ["Locations", "Wellness", "Regenerative Medicine", "Concierge Medicine"]);
    assert.deepStrictEqual(under(root, slug, "Regenerative Medicine"), ["Exosome Nebulizer &#038; IV", "Stem Cell IV"]);
    assert.deepStrictEqual(under(root, slug, "Locations"), ["Atlanta GA"]);
  }
});
t("last, after and before", () => {
  let root = site();
  move(root, { label: "Hormone Replacement Therapy", under: "Wellness", place: { at: "last" } });
  assert.deepStrictEqual(under(root, "beverly-hill-menu", "Wellness"), ["Peptide Therapy", "Weight Loss", "Hormone Replacement Therapy"]);
  root = site();
  move(root, { label: "Weight Loss", under: "Wellness", place: { at: "after", ref: "Hormone Replacement Therapy" } });
  assert.deepStrictEqual(under(root, "atlanta-menu", "Wellness"), ["Hormone Replacement Therapy", "Weight Loss", "Peptide Therapy", "Infrared Sauna"]);
  root = site();
  move(root, { label: "Infrared Sauna", under: "Wellness", place: { at: "before", ref: "Peptide Therapy" } });
  assert.deepStrictEqual(under(root, "master-menu", "Wellness"), ["Hormone Replacement Therapy", "Infrared Sauna", "Peptide Therapy", "Peptide Dosage Calculator", "Weight Loss"]);
  assert.deepStrictEqual(under(root, "beverly-hill-menu", "Wellness"), ["Hormone Replacement Therapy", "Peptide Therapy", "Weight Loss"], "Beverly Hills has no Infrared Sauna: untouched");
});
t("a top-level item moves with its whole dropdown", () => {
  const root = site();
  const r = move(root, { label: "Regenerative Medicine", place: { at: "first" } });
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(top(root, "master-menu"), ["Regenerative Medicine", "Locations", "Wellness", "Concierge Medicine"]);
  assert.deepStrictEqual(under(root, "master-menu", "Regenerative Medicine"), ["Exosome Nebulizer &#038; IV", "Stem Cell IV"]);
  assert.deepStrictEqual(under(root, "master-menu", "Wellness")[0], "Hormone Replacement Therapy");
});
t("already in place everywhere: nothing to write, said so", () => {
  const r = MO.editMenuView(GJ.readVirtual(site(), VIEW), { op: "move", label: "Hormone Replacement Therapy", under: "Wellness", place: { at: "first" } });
  assert.ok(!r.error, r.error);
  assert.strictEqual(r.changed.length, 0);
  assert.strictEqual(r.already.length, 3);
});
t("no place, or a neighbour that is not there: an error, nothing guessed", () => {
  assert.ok(/where to move/.test(MO.editMenuView(GJ.readVirtual(site(), VIEW), { op: "move", label: "Weight Loss", under: "Wellness" }).error));
  assert.ok(/there is no "Botox"/.test(MO.editMenuView(GJ.readVirtual(site(), VIEW), { op: "move", label: "Weight Loss", under: "Wellness", place: { at: "after", ref: "Botox" } }).error));
});
t("remove, rename and relink still behave as before", () => {
  const root = site();
  const r = MO.editMenuView(GJ.readVirtual(root, VIEW), { op: "remove", label: "Peptide Therapy", under: "Wellness" });
  assert.strictEqual(r.changed.length, 3);
  assert.ok(/not given/.test(MO.editMenuView(GJ.readVirtual(root, VIEW), { op: "rename", label: "Weight Loss" }).error));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
