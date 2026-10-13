// Can a revision rename, relink, remove and add menu items?
//
// The menu used to be offered as labels only, so "remove Blog from the menu"
// (edit-1790254968514) or "replace the Biote store link" (TED 74386) had
// nothing the tool could change. The site's g99-control plugin rebuilds each
// menu from resources/menus.json on deploy — deletes the items, re-creates them
// in menu_order, parents first — so editing that file is editing the menu.
//
// The fixture is Beauty Co's real menus.json (three menus, dropdowns two deep).

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const G = require("./gitops-json");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const FIXTURE = fs.readFileSync(path.join(__dirname, "test-fixtures-menus.json"), "utf8");
const REL = "resources/menus.json" + G.SEP + "doc";
function site() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "menus-"));
  fs.mkdirSync(path.join(dir, "resources"), { recursive: true });
  fs.writeFileSync(path.join(dir, "resources", "menus.json"), FIXTURE);
  return dir;
}
const read = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "resources", "menus.json"), "utf8"));
const menu = (j, slug) => j.menus.find((m) => m.slug === slug);
const item = (j, slug, title) => menu(j, slug).items.find((i) => i.title === title);
// Swap one marker's value in the view, the way a model's edit would.
const setMarker = (view, id, key, value) => {
  const re = new RegExp(`(<!--G99 ${id} ${key}-->)[\\s\\S]*?(<!--/G99 ${id}-->)`);
  assert.ok(re.test(view), `marker ${id} ${key} not in the view`);
  return view.replace(re, (_, a, b) => a + value + b);
};

console.log("\nthe menu view");

t("every item is offered with its label and its link", () => {
  const v = G.readVirtual(site(), REL);
  assert.match(v, /<!--G99 main-menu-778 title-->Blogs<!--\/G99 main-menu-778-->/);
  assert.match(v, /<!--G99 main-menu-780 url-->\{\{SITE_URL\}\}\/contact-us\/<!--\/G99 main-menu-780-->/);
});
t("a sub-item says what it is under", () => {
  assert.match(G.readVirtual(site(), REL), /\(under "About Us"\) <!--G99 main-menu-778 title-->Blogs/);
});
t("the instructions are notes, not markers the writer would act on", () => {
  const v = G.readVirtual(site(), REL);
  assert.ok(v.includes("&lt;!--G99 new-SLUG item--&gt;"));
});

console.log("\nediting it");

t("rename: one label changes, nothing else", () => {
  const dir = site();
  const before = read(dir);
  G.writeVirtual(dir, REL, setMarker(G.readVirtual(dir, REL), "main-menu-775", "title", "About"));
  const after = read(dir);
  assert.strictEqual(item(after, "main-menu", "About").source_id, 775);
  assert.strictEqual(menu(after, "main-menu").items.length, menu(before, "main-menu").items.length);
  assert.strictEqual(item(after, "left-menu", "About Us").source_id, 528, "the same label in another menu is untouched");
});
t("relink: a new destination, and the item becomes a custom link", () => {
  const dir = site();
  G.writeVirtual(dir, REL, setMarker(G.readVirtual(dir, REL), "main-menu-12994", "url", "http://www.designsforhealth.com/u/optimize"));
  const shop = item(read(dir), "main-menu", "Shop");
  assert.strictEqual(shop.url, "http://www.designsforhealth.com/u/optimize");
  assert.strictEqual(shop.type, "custom");
  assert.strictEqual(shop.object, "custom");
});
t("relink to a path on this site keeps it portable", () => {
  const dir = site();
  G.writeVirtual(dir, REL, setMarker(G.readVirtual(dir, REL), "main-menu-780", "url", "/contact/"));
  assert.strictEqual(item(read(dir), "main-menu", "Contact Us").url, "{{SITE_URL}}/contact/");
});
t("remove: the item is gone from that menu only", () => {
  const dir = site();
  G.writeVirtual(dir, REL, setMarker(G.readVirtual(dir, REL), "main-menu-778", "title", "[[REMOVE]]"));
  const after = read(dir);
  assert.strictEqual(item(after, "main-menu", "Blogs"), undefined);
  assert.ok(item(after, "left-menu", "Blogs"), "Blogs in the left menu stays");
});
t("remove a dropdown parent: its children move up a level, not away", () => {
  const dir = site();
  G.writeVirtual(dir, REL, setMarker(G.readVirtual(dir, REL), "main-menu-11353", "title", "[[REMOVE]]"));
  const after = read(dir);
  assert.strictEqual(item(after, "main-menu", "Wellness"), undefined);
  assert.strictEqual(item(after, "main-menu", "IV Hydration Therapy").parent_source_id, 776, "now directly under Treatments");
});
t("add under a parent: placed after the parent's last sub-item, renumbered", () => {
  const dir = site();
  const view = G.readVirtual(dir, REL) + '\n<!--G99 new-main-menu item-->{"title":"Blog","url":"{{SITE_URL}}/blog/","parent":"About Us"}<!--/G99 new-main-menu-->';
  G.writeVirtual(dir, REL, view);
  const items = menu(read(dir), "main-menu").items;
  const i = items.findIndex((x) => x.title === "Blog");
  assert.ok(i > 0, "added");
  assert.strictEqual(items[i].parent_source_id, 775);
  assert.strictEqual(items[i - 1].title, "Our Gallery", "after About Us's last sub-item");
  assert.strictEqual(items[i + 1].title, "Treatments");
  assert.deepStrictEqual(items.map((x) => x.menu_order), items.map((_, k) => k + 1));
  assert.ok(!items.slice(0, i).concat(items.slice(i + 1)).some((x) => x.source_id === items[i].source_id), "a new id");
});
t("add after a named item", () => {
  const dir = site();
  const view = G.readVirtual(dir, REL) + '\n<!--G99 new-main-menu item-->{"title":"Blog","url":"/blog/","after":"Reviews"}<!--/G99 new-main-menu-->';
  G.writeVirtual(dir, REL, view);
  const items = menu(read(dir), "main-menu").items;
  const i = items.findIndex((x) => x.title === "Blog");
  assert.strictEqual(items[i - 1].title, "Reviews");
  assert.strictEqual(items[i].url, "{{SITE_URL}}/blog/");
  assert.strictEqual(items[i].parent_source_id, 0);
});
t("a parent that is not in the menu is refused, not guessed", () => {
  const dir = site();
  const view = G.readVirtual(dir, REL) + '\n<!--G99 new-main-menu item-->{"title":"Blog","url":"/blog/","parent":"Conditions"}<!--/G99 new-main-menu-->';
  assert.throws(() => G.writeVirtual(dir, REL, view), /no menu item "Conditions"/);
});
t("a view that comes back unchanged is refused", () => {
  const dir = site();
  assert.throws(() => G.writeVirtual(dir, REL, G.readVirtual(dir, REL)), /nothing changed/);
});
t("the file keeps its own format: one rename, one changed line", () => {
  const dir = site();
  G.writeVirtual(dir, REL, setMarker(G.readVirtual(dir, REL), "main-menu-775", "title", "About"));
  const a = FIXTURE.split("\n"), b = fs.readFileSync(path.join(dir, "resources", "menus.json"), "utf8").split("\n");
  assert.strictEqual(b.filter((l, i) => l !== a[i]).length, 1);
});

console.log("\nmoving items");

// A line moved in the view, the way a model moves one: cut it, paste it elsewhere.
const lineOf = (view, id) => view.split("\n").find((l) => l.includes(`<!--G99 ${id} title-->`));
const moveLine = (view, id, beforeId) => {
  const line = lineOf(view, id), target = lineOf(view, beforeId);
  const rest = view.split("\n").filter((l) => l !== line);
  rest.splice(rest.indexOf(target), 0, line);
  return rest.join("\n");
};
const top = (j, slug) => menu(j, slug).items.slice().sort((a, b) => a.menu_order - b.menu_order).filter((x) => !x.parent_source_id).map((x) => x.title);

t("move to first: the moved line's item is first, the rest keep their order", () => {
  const dir = site();
  const r = G.writeVirtual(dir, REL, moveLine(G.readVirtual(dir, REL), "main-menu-12994", "main-menu-775"));
  assert.deepStrictEqual(top(read(dir), "main-menu"), ["Shop", "About Us", "Treatments", "Memberships", "Gift Cards", "Reviews", "Contact Us"]);
  assert.deepStrictEqual(r.moved, ["Shop"], "only the item that was moved counts as moved");
  assert.deepStrictEqual(r.menuOrder["main-menu"].slice(0, 2), ["Shop", "About Us"]);
  const items = menu(read(dir), "main-menu").items;
  assert.deepStrictEqual(items.map((x) => x.menu_order), items.map((_, k) => k + 1), "renumbered 1..n");
});
t("a moved dropdown item records the order within its parent", () => {
  const dir = site();
  const view = G.readVirtual(dir, REL);
  const r = G.writeVirtual(dir, REL, moveLine(view, "main-menu-13025", "main-menu-776"));
  assert.ok(r.menuOrder["main-menu::About Us"].includes("Meet the Team"));
  assert.strictEqual(r.menuOrder["main-menu::About Us"].at(-1), "Meet the Team");
});
t("a moved item keeps its link, its id and its type", () => {
  const dir = site();
  const was = item(read(dir), "main-menu", "Reviews");
  G.writeVirtual(dir, REL, moveLine(G.readVirtual(dir, REL), "main-menu-779", "main-menu-775"));
  const now = item(read(dir), "main-menu", "Reviews");
  for (const k of ["source_id", "url", "type", "object", "object_git_id", "parent_source_id"]) assert.deepStrictEqual(now[k], was[k], k);
});
t("moving a dropdown parent keeps its sub-items under it", () => {
  const dir = site();
  G.writeVirtual(dir, REL, moveLine(G.readVirtual(dir, REL), "main-menu-776", "main-menu-775"));
  const after = read(dir);
  assert.deepStrictEqual(top(after, "main-menu").slice(0, 2), ["Treatments", "About Us"]);
  assert.strictEqual(item(after, "main-menu", "Wellness").parent_source_id, 776);
  assert.strictEqual(item(after, "main-menu", "Meet the Team").parent_source_id, 775);
});
t("a move in one menu leaves the other menus alone", () => {
  const dir = site();
  const before = read(dir);
  G.writeVirtual(dir, REL, moveLine(G.readVirtual(dir, REL), "main-menu-780", "main-menu-775"));
  assert.deepStrictEqual(menu(read(dir), "left-menu"), menu(before, "left-menu"));
});
t("lines the model left out keep their place", () => {
  const dir = site();
  let v = moveLine(G.readVirtual(dir, REL), "main-menu-780", "main-menu-775");
  v = v.split("\n").filter((l) => !l.includes("<!--G99 main-menu-11388 title-->")).join("\n");
  G.writeVirtual(dir, REL, v);
  const sorted = (j) => menu(j, "main-menu").items.slice().sort((a, b) => a.menu_order - b.menu_order).map((x) => x.title);
  assert.strictEqual(top(read(dir), "main-menu")[0], "Contact Us");
  assert.strictEqual(sorted(read(dir)).indexOf("Gift Cards"), sorted(JSON.parse(FIXTURE)).indexOf("Gift Cards"), "Gift Cards stays in its slot");
});
t("add before a named item: first in the menu", () => {
  const dir = site();
  const view = G.readVirtual(dir, REL) + '\n<!--G99 new-main-menu item-->{"title":"Book Now","url":"/book/","before":"About Us"}<!--/G99 new-main-menu-->';
  G.writeVirtual(dir, REL, view);
  assert.strictEqual(top(read(dir), "main-menu")[0], "Book Now");
});
t("a before-item that is not in the menu is refused, not guessed", () => {
  const dir = site();
  const view = G.readVirtual(dir, REL) + '\n<!--G99 new-main-menu item-->{"title":"Book Now","url":"/book/","before":"Conditions"}<!--/G99 new-main-menu-->';
  assert.throws(() => G.writeVirtual(dir, REL, view), /no menu item "Conditions"/);
});
t("styling written into one label is refused, not saved (TED 86154)", () => {
  const dir = site();
  const v = setMarker(G.readVirtual(dir, REL), "main-menu-780", "title", '<span style="font-size:20px">Contact Us</span>');
  assert.throws(() => G.writeVirtual(dir, REL, v), /a menu label is words only/);
  assert.strictEqual(item(read(dir), "main-menu", "Contact Us").title, "Contact Us");
});
t("a label that already had markup keeps it through a rename", () => {
  const dir = site();
  G.writeVirtual(dir, REL, setMarker(G.readVirtual(dir, REL), "main-menu-11205", "title", "Botox <sup>®</sup>"));
  assert.ok(item(read(dir), "main-menu", "Botox <sup>®</sup>"));
});
t("the view says how to move an item", () => {
  assert.match(G.readVirtual(site(), REL), /Move an item: move its whole line/);
});


console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
