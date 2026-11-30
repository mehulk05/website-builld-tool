// mergeExistingMenus: a ship's header menu merges with the site's menus (Aivi Aesthetics, 2026-11-30).
"use strict";
const assert = require("assert");
const { keepExistingMenuSlugs, mergeExistingMenus, menusDoc } = require("./lib/oneshot/chrome");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok   " + name); };
const it = (id, parent, title, path, order) => ({ source_id: id, parent_source_id: parent, menu_order: order, title, url: "{{SITE_URL}}" + path, object_slug: null });
// The site before the Nov 30 ship (Aivi's resources/menus.json on the beta branch, Nov 26).
const aiviBefore = JSON.stringify({ schema_version: 1, menus: [
  { slug: "g99-footer-links", name: "Footer: Links (Growth99)", source_id: 11, items: [it(201, 0, "Privacy", "/privacy/", 1)] },
  { slug: "header-right-nav", name: "Header Right Nav", source_id: 13, items: [it(301, 0, "About", "/about/", 1), it(302, 0, "Contact", "/contact/", 2), it(303, 0, "Shop", "/shop/", 3)] },
  { slug: "main-menu-growth99", name: "Main menu (Growth99)", source_id: 4, locations: ["menu-1"], items: [
    it(401, 0, "Services", "/services/", 1), it(402, 401, "Botox", "/botox-dysport/", 2), it(403, 0, "Concerns", "/concerns/", 3), it(404, 0, "Pricing", "/pricing/", 4), it(405, 0, "Specials", "/specials/", 5)] },
  { slug: "mobile-services-flat", name: "Mobile Services Flat", source_id: 14, items: [it(501, 0, "Botox", "/botox-dysport/", 1)] }] });
// What the Nov 30 ship wrote: the agent's one menu, Rejuran and Botox at the top level.
const shipped = () => new Map([["resources/menus.json", JSON.stringify(menusDoc([
  { label: "Services", href: "/services/" }, { label: "Rejuran® Healer in Agoura Hills", href: "/rejuran-healer-in-agoura-hills/" },
  { label: "Botox", href: "/botox-dysport/" }, { label: "Concerns", href: "/concerns/" }, { label: "Pricing", href: "/pricing/" }, { label: "Specials", href: "/specials/" }]), null, 4)]]);
const docOf = (files) => JSON.parse(files.get("resources/menus.json"));
const run = (files, before) => { keepExistingMenuSlugs(files, before); return mergeExistingMenus(files, before); };

t("Aivi: Header Right Nav, footer and mobile menus are kept", () => {
  const f = shipped(); run(f, aiviBefore);
  assert.deepStrictEqual(docOf(f).menus.map((m) => m.slug).sort(), ["g99-footer-links", "header-right-nav", "main-menu-growth99", "mobile-services-flat"]);
  assert.deepStrictEqual(docOf(f).menus.find((m) => m.slug === "header-right-nav").items.map((i) => i.title), ["About", "Contact", "Shop"]);
});
t("Aivi: Rejuran (new) goes under Services; Botox stays under Services; core pages stay top level", () => {
  const f = shipped(); run(f, aiviBefore);
  const main = docOf(f).menus.find((m) => m.slug === "main-menu-growth99");
  const services = main.items.find((i) => i.title === "Services");
  const by = Object.fromEntries(main.items.map((i) => [i.title, i]));
  assert.strictEqual(by["Rejuran® Healer in Agoura Hills"].parent_source_id, services.source_id);
  assert.strictEqual(by.Botox.parent_source_id, services.source_id);
  for (const k of ["Services", "Concerns", "Pricing", "Specials"]) assert.strictEqual(by[k].parent_source_id, 0, k);
});
t("children come right after their parent in menu_order (the importer creates items in that order)", () => {
  const f = shipped(); run(f, aiviBefore);
  const items = docOf(f).menus.find((m) => m.slug === "main-menu-growth99").items.slice().sort((a, b) => a.menu_order - b.menu_order);
  const byId = new Map(items.map((i) => [i.source_id, i]));
  for (const c of items.filter((i) => i.parent_source_id)) assert.ok(byId.get(c.parent_source_id).menu_order < c.menu_order, c.title);
  assert.deepStrictEqual(items.map((i) => i.menu_order), items.map((_, k) => k + 1));
});
t("Magnolia: the shipped menu has Services without its dropdown → the site's dropdown links come back under it", () => {
  const before = JSON.stringify({ menus: [{ slug: "main-menu", name: "Main Menu", items: [
    it(1, 0, "Services", "/services/", 1), it(2, 1, "Neurotoxins", "/neurotoxins/", 2), it(3, 1, "Dermal Fillers", "/dermal-fillers/", 3),
    it(4, 3, "Sculptra", "/sculptra/", 4), it(5, 0, "About", "/about/", 5)] }] });
  const f = new Map([["resources/menus.json", JSON.stringify(menusDoc([{ label: "Services", href: "/services/" }, { label: "About", href: "/about/" }]))]]);
  run(f, before);
  const items = docOf(f).menus.find((m) => /main/.test(m.slug)).items;
  const by = Object.fromEntries(items.map((i) => [i.title, i]));
  assert.strictEqual(by.Neurotoxins.parent_source_id, by.Services.source_id);
  assert.strictEqual(by["Dermal Fillers"].parent_source_id, by.Services.source_id);
  assert.strictEqual(by.Sculptra.parent_source_id, by["Dermal Fillers"].source_id, "grandchild kept under its own parent");
  assert.strictEqual(new Set(items.map((i) => i.source_id)).size, items.length, "ids unique");
  assert.strictEqual(by.About.parent_source_id, 0);
});
t("a site with no menus yet: nothing changes", () => {
  const f = shipped(); const before = f.get("resources/menus.json");
  assert.deepStrictEqual(mergeExistingMenus(f, ""), []); assert.strictEqual(f.get("resources/menus.json"), before);
});
t("same menus as the site: nothing changes", () => {
  const f = new Map([["resources/menus.json", aiviBefore]]);
  assert.deepStrictEqual(mergeExistingMenus(f, aiviBefore), []);
});
t("bad JSON never throws", () => {
  assert.deepStrictEqual(mergeExistingMenus(new Map([["resources/menus.json", "{x"]]), aiviBefore), []);
  assert.deepStrictEqual(mergeExistingMenus(shipped(), "{x"), []);
});
t("no Services-like item: a new page stays where the agent put it", () => {
  const f = new Map([["resources/menus.json", JSON.stringify(menusDoc([{ label: "Home", href: "/" }, { label: "Rejuran", href: "/rejuran/" }]))]]);
  run(f, JSON.stringify({ menus: [{ slug: "main", name: "Main menu (Growth99)", items: [it(1, 0, "Home", "/", 1)] }] }));
  assert.strictEqual(docOf(f).menus[0].items.find((i) => i.title === "Rejuran").parent_source_id, 0);
});
console.log(`${n} passed`);
