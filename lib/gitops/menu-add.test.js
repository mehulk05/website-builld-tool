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
assert.strictEqual(it.menu_order, 2, "after the last child");
assert.strictEqual(it.source_id, 90013);
assert.strictEqual(doc.menus[0].items.length, 3, "the input is not changed");
assert.strictEqual(r.doc.menus[0].items.length, 4, "nothing else added or removed");

const again = addMenuItems(r.doc, [{ title: "Laser Genesis", slug: "laser-genesis" }]);
assert.strictEqual(again.changed, false, "a page already linked is left alone");

const flat = addMenuItems({ menus: [{ slug: "g99-main", name: "Main", items: [{ source_id: 1, parent_source_id: 0, menu_order: 1, title: "HOME", url: "/" }] }] },
  [{ title: "Peels", slug: "chemical-peels" }]);
assert.strictEqual(flat.doc.menus[0].items[1].parent_source_id, 0, "top level when nothing groups the services");
console.log("menu-add: 9 passed");
