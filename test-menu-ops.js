"use strict";
// node test-menu-ops.js — menu items removed / renamed / relinked by name (lib/gitops/menu-ops.js),
// through the same menus.json::doc view and writer a model's edit goes through.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GJ = require("./gitops-json");
const MO = require("./lib/gitops/menu-ops");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n      ", e.message); } };

// Gig Harbor (TED 95343) as it is: a header menu with an "Injectables" item holding
// "BBL and Moxi Laser", the same service again under "Skin Rejuvenation and Laser",
// and a separate menu NAMED "INJECTABLES" that does not have it at all.
let sid = 0;
const item = (title, parent = 0, url = "") => ({ source_id: ++sid, parent_source_id: parent, menu_order: sid, title, url: url || `{{SITE_URL}}/${title.toLowerCase().replace(/[^a-z]+/g, "-")}/`, type: "custom", object: "custom", target: "" });
function site() {
  sid = 0;
  const inj = item("Injectables");
  const skin = item("Skin Rejuvenation and Laser");
  const desktop = [inj, item("Botox® &#038; Dysport®", inj.source_id), item("BBL and Moxi Laser", inj.source_id, "{{SITE_URL}}/bbl-moxi-laser/"),
    item("Fillers", inj.source_id), item("Underarm Botox® for Hyperhidrosis", inj.source_id),
    skin, item("BBL® HERO™", skin.source_id), item("BBL &amp; Moxi Laser", skin.source_id, "{{SITE_URL}}/bbl-moxi-laser/"), item("MOXI™ Laser Treatment", skin.source_id)];
  const injMenu = [item("Botox® &#038; Dysport®"), item("Fillers"), item("Sculptra®")];
  const skinMenu = [item("BBL® HERO™"), item("BBL &#038; Moxi Laser"), item("MOXI™ Laser Treatment")];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "menu-ops-"));
  fs.mkdirSync(path.join(root, "resources"));
  fs.writeFileSync(path.join(root, "resources", "site.json"), "{}");
  fs.writeFileSync(path.join(root, "resources", "menus.json"), JSON.stringify({ menus: [
    { name: "Desktop Menu", slug: "desktop-menu", items: desktop },
    { name: "INJECTABLES", slug: "injectables", items: injMenu },
    { name: "SKIN REJUVENATION AND LASER", slug: "skin-rejuvenation-and-laser", items: skinMenu },
  ] }, null, 2));
  return root;
}
const VIEW = "resources/menus.json::doc";
const titles = (root, slug) => JSON.parse(fs.readFileSync(path.join(root, "resources", "menus.json"), "utf8")).menus.find((m) => m.slug === slug).items.map((i) => i.title);

t("Gig Harbor: 'remove BBL Moxi from the injectables menu' removes it under Injectables only", () => {
  const root = site();
  const r = MO.editMenuView(GJ.readVirtual(root, VIEW), { op: "remove", label: "BBL Moxi", menu: "injectables" });
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.changed, [{ menu: "Desktop Menu", title: "BBL and Moxi Laser", under: "Injectables" }]);
  GJ.writeVirtual(root, VIEW, r.content);
  assert.ok(!titles(root, "desktop-menu").includes("BBL and Moxi Laser"));
  assert.ok(titles(root, "desktop-menu").includes("BBL &amp; Moxi Laser"), "the one under Skin Rejuvenation stays");
  assert.ok(titles(root, "skin-rejuvenation-and-laser").includes("BBL &#038; Moxi Laser"), "the other menu is untouched");
});

t("the same with the parent given as 'under'", () => {
  const r = MO.editMenuView(GJ.readVirtual(site(), VIEW), { op: "remove", label: "BBL Moxi", under: "Injectables" });
  assert.deepStrictEqual(r.changed.map((c) => c.under), ["Injectables"]);
});

t("an item in two places with nothing saying which: asks, changes nothing", () => {
  const r = MO.editMenuView(GJ.readVirtual(site(), VIEW), { op: "remove", label: "BBL Moxi" });
  assert.ok(r.error && /more than once/.test(r.error), r.error);
  assert.ok(!r.content);
});

t("an exact label wins over a partial one ('Fillers' never takes another item)", () => {
  const r = MO.editMenuView(GJ.readVirtual(site(), VIEW), { op: "rename", label: "Fillers", menu: "Desktop Menu", to: "Dermal Fillers" });
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.changed.map((c) => c.title), ["Fillers"]);
});

t("rename and relink are written through the same view", () => {
  const root = site();
  let r = MO.editMenuView(GJ.readVirtual(root, VIEW), { op: "rename", label: "MOXI Laser Treatment", under: "Skin Rejuvenation", to: "Moxi Laser" });
  GJ.writeVirtual(root, VIEW, r.content);
  assert.ok(titles(root, "desktop-menu").includes("Moxi Laser"));
  r = MO.editMenuView(GJ.readVirtual(root, VIEW), { op: "relink", label: "Moxi Laser", under: "Skin Rejuvenation and Laser", to: "{{SITE_URL}}/moxi/" });
  GJ.writeVirtual(root, VIEW, r.content);
  const it = JSON.parse(fs.readFileSync(path.join(root, "resources", "menus.json"), "utf8")).menus[0].items.find((i) => i.title === "Moxi Laser");
  assert.strictEqual(it.url, "{{SITE_URL}}/moxi/");
});

t("an item that is not there says what is, and changes nothing", () => {
  const r = MO.editMenuView(GJ.readVirtual(site(), VIEW), { op: "remove", label: "Hydrafacial", under: "Injectables" });
  assert.ok(r.error && /no menu item "Hydrafacial"/.test(r.error), r.error);
});

t("a rename with no new label is refused", () => {
  const r = MO.editMenuView(GJ.readVirtual(site(), VIEW), { op: "rename", label: "Fillers", menu: "Desktop Menu" });
  assert.ok(/not given/.test(r.error));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
