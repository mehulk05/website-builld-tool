// node lib/gitops/menu-add.test.js
"use strict";
const assert = require("assert");
const { addMenuItems } = require("./menu-add");

const doc = { menus: [{ slug: "g99-main", name: "Main menu (Growth99)", items: [
  { source_id: 90010, parent_source_id: 0, menu_order: 1, title: "HOME", url: "{{SITE_URL}}/" },
  { source_id: 90011, parent_source_id: 0, menu_order: 2, title: "Medical Aesthetics", url: "{{SITE_URL}}/services/" },
  { source_id: 90012, parent_source_id: 90011, menu_order: 1, title: "Botox", url: "{{SITE_URL}}/botox-and-dysport/" },
] }] };

const r = addMenuItems(doc, [{ title: "Laser Genesis", slug: "laser-genesis" }]);
assert.strictEqual(r.changed, true);
const it = r.doc.menus[0].items.find((x) => x.url === "{{SITE_URL}}/laser-genesis/");
assert.ok(it, "the new page is linked");
assert.strictEqual(it.parent_source_id, 90011, "under the services item");
// One sequence for the whole menu: after every item, so after its parent (the importer creates items in this order).
assert.strictEqual(it.menu_order, 3, "after the last item, so after its parent");
assert.strictEqual(it.source_id, 90013);
assert.strictEqual(doc.menus[0].items.length, 3, "the input is not changed");
assert.strictEqual(r.doc.menus[0].items.length, 4, "nothing else added or removed");

const again = addMenuItems(r.doc, [{ title: "Laser Genesis", slug: "laser-genesis" }]);
assert.strictEqual(again.changed, false, "a page already linked is left alone");

const flat = addMenuItems({ menus: [{ slug: "g99-main", name: "Main", items: [{ source_id: 1, parent_source_id: 0, menu_order: 1, title: "HOME", url: "/" }] }] },
  [{ title: "Peels", slug: "chemical-peels" }]);
assert.strictEqual(flat.doc.menus[0].items[1].parent_source_id, 0, "top level when nothing groups the services");
console.log("menu-add: 9 passed");

// Magnolia (13 Nov 2026): a new item's id must not reuse another menu's id.
{
  const M = require("./menu-add");
  const doc = { menus: [
    { slug: "footer-links", name: "Footer", items: [{ source_id: 128, parent_source_id: 0, title: "About Us" }, { source_id: 129, parent_source_id: 0, title: "Family" }] },
    { slug: "header-main", name: "Main", items: [{ source_id: 122, parent_source_id: 0, title: "Home" }, { source_id: 124, parent_source_id: 0, title: "Services" }] }] };
  const r = M.addMenuItems(doc, [{ slug: "ccm", title: "CCM" }, { slug: "nutri", title: "Nutri" }]);
  const ids = r.doc.menus.flatMap((m) => m.items.map((i) => i.source_id));
  require("assert").strictEqual(new Set(ids).size, ids.length, "ids unique across menus");
  require("assert").deepStrictEqual(r.doc.menus[1].items.slice(2).map((i) => i.parent_source_id), [124, 124], "under Services");
  const svc = r.doc.menus[1].items.find((i) => i.source_id === 124);
  require("assert").ok(r.doc.menus[1].items.slice(2).every((i) => i.menu_order > (svc.menu_order || 0)), "children ordered after their parent");
  console.log("menu-add magnolia: ok");
}
