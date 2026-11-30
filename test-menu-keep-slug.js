// keepExistingMenuSlugs: the shipped menu keeps the slug the site already uses for a menu of the same name
// (Aivi Aesthetics, 2026-11-30: g99-main vs the site's main-menu-growth99 → WordPress refused the deploy).
"use strict";
const assert = require("assert");
const { keepExistingMenuSlugs, menusDoc } = require("./lib/oneshot/chrome");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const shipped = () => new Map([["resources/menus.json", JSON.stringify(menusDoc([{ label: "Services", href: "/services/" }]), null, 4) + "\n"]]);
const siteMenus = (menus) => JSON.stringify({ schema_version: 1, menus });
const slugs = (files) => JSON.parse(files.get("resources/menus.json")).menus.map((m) => m.slug);

t("same name under another slug: the site's slug is kept, source_id and items untouched", () => {
  const files = shipped();
  const before = JSON.parse(files.get("resources/menus.json")).menus[0];
  const changed = keepExistingMenuSlugs(files, siteMenus([
    { slug: "g99-footer-links", name: "Footer: Links (Growth99)", items: [] },
    { slug: "main-menu-growth99", name: "Main menu (Growth99)", items: [] }]));
  assert.deepStrictEqual(changed, ["g99-main -> main-menu-growth99"]);
  const after = JSON.parse(files.get("resources/menus.json")).menus[0];
  assert.strictEqual(after.slug, "main-menu-growth99");
  assert.strictEqual(after.source_id, before.source_id);
  assert.deepStrictEqual(after.items, before.items);
});

t("site already has g99-main: nothing changes", () => {
  const files = shipped();
  assert.deepStrictEqual(keepExistingMenuSlugs(files, siteMenus([{ slug: "g99-main", name: "Main menu (Growth99)", items: [] }])), []);
  assert.deepStrictEqual(slugs(files), ["g99-main"]);
});

t("no menu of that name on the site: nothing changes", () => {
  const files = shipped();
  assert.deepStrictEqual(keepExistingMenuSlugs(files, siteMenus([{ slug: "header-right-nav", name: "Header Right Nav", items: [] }])), []);
  assert.deepStrictEqual(slugs(files), ["g99-main"]);
});

t("name match ignores case and spaces", () => {
  const files = shipped();
  keepExistingMenuSlugs(files, siteMenus([{ slug: "main-menu-growth99", name: "  main MENU (growth99) ", items: [] }]));
  assert.deepStrictEqual(slugs(files), ["main-menu-growth99"]);
});

t("no repo menus or bad JSON: nothing changes, nothing throws", () => {
  const files = shipped();
  assert.deepStrictEqual(keepExistingMenuSlugs(files, ""), []);
  assert.deepStrictEqual(keepExistingMenuSlugs(files, "{not json"), []);
  assert.deepStrictEqual(keepExistingMenuSlugs(new Map(), siteMenus([])), []);
  assert.deepStrictEqual(slugs(files), ["g99-main"]);
});

t("Aivi's real before/after menus.json", () => {
  const files = shipped();
  const aiviBefore = siteMenus([
    { slug: "g99-footer-links", name: "Footer: Links (Growth99)", source_id: 11, items: [] },
    { slug: "header-right-nav", name: "Header Right Nav", source_id: 13, items: [] },
    { slug: "main-menu-growth99", name: "Main menu (Growth99)", source_id: 4, locations: ["menu-1"], items: [] },
    { slug: "mobile-services-flat", name: "Mobile Services Flat", source_id: 14, items: [] }]);
  keepExistingMenuSlugs(files, aiviBefore);
  assert.deepStrictEqual(slugs(files), ["main-menu-growth99"]);
});

console.log(`${n} passed`);
