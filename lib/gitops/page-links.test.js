// node lib/gitops/page-links.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const L = require("./page-links");

const NAV = `<style>.ev-nav{}</style><nav class="ev-nav"><ul><li><a href="/">Home</a></li><li class="has-drop"><a href="/services/">Treatments</a>`
  + `<ul><li><a href="/aesthetics/">Aesthetics</a></li><li><a href="/injectables/">Injectables</a></li></ul></li><li><a href="/contact/">Contact</a></li></ul></nav>`;
const page = (els) => ({ schema_version: 1, elements: els });
const htmlW = (id, html) => ({ id, elType: "widget", widgetType: "html", settings: { html }, elements: [] });
const card = (id, title, url) => ({ id, elType: "container", settings: {}, elements: [
  { id: id + "h", elType: "widget", widgetType: "heading", settings: { title }, elements: [] },
  { id: id + "l", elType: "widget", widgetType: "icon-list", settings: { icon_list: [{ text: "Fillers" }] }, elements: [] },
  { id: id + "b", elType: "widget", widgetType: "button", settings: { text: `Learn about ${title}`, link: { url } }, elements: [] }] });

function repo(pages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "page-links-"));
  fs.writeFileSync(path.join(dir, "menus.json"), JSON.stringify({ menus: [] }));
  for (const [slug, doc] of Object.entries(pages)) {
    fs.mkdirSync(path.join(dir, "pages", slug), { recursive: true });
    fs.writeFileSync(path.join(dir, "pages", slug, "elementor.json"), doc);
  }
  return dir;
}
const read = (dir, slug) => JSON.parse(fs.readFileSync(path.join(dir, "pages", slug, "elementor.json"), "utf8"));
let n = 0;

// The menu: the link goes after its parent's item, in that item's markup; an escaped file stays escaped.
const dir = repo({
  home: JSON.stringify(page([htmlW("n1", NAV), { id: "t1", elType: "widget", widgetType: "text-editor", settings: { editor: "Café" }, elements: [] }]), null, 4)
    .replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) + "\n",
  about: JSON.stringify(page([htmlW("n2", `<nav><ul><li><a href="/">Home</a></li><li><a href="/services/">Treatments</a></li></ul></nav>`)])),
  "sculptra": JSON.stringify(page([{ id: "m1", elType: "widget", widgetType: "nav-menu", settings: { menu: "9001" }, elements: [] }])),
});
const r = L.linkInPageMenus(dir, [{ slug: "sculptra", title: "Sculptra® & Radiesse®", parent: "Injectables" }]);
const homeNav = read(dir, "home").elements[0].settings.html;
assert.ok(homeNav.includes(`<li><a href="/injectables/">Injectables</a></li><li><a href="/sculptra/">Sculptra® &amp; Radiesse®</a></li>`), "after the parent, same markup"); n++;
assert.strictEqual(read(dir, "home").elements[1].settings.editor, "Café", "other elements unchanged"); n++;
assert.ok(fs.readFileSync(path.join(dir, "pages", "home", "elementor.json"), "utf8").includes("Caf\\u00e9"), "escaped file stays escaped"); n++;
assert.ok(!read(dir, "about").elements[0].settings.html.includes("/sculptra/"), "a menu with no treatment links is left alone"); n++;
const fixed = read(dir, "sculptra").elements[0];
assert.strictEqual(fixed.widgetType, "html", "a nav-menu naming a missing menu gets the site's menu"); n++;
assert.strictEqual(fixed.id, "m1", "keeping its id"); n++;
assert.ok(fixed.settings.html.includes("/sculptra/"), "with the new link in it"); n++;
assert.ok(r.notes.includes("/sculptra/ linked in the menu on 2 page(s)"), r.notes.join(" | ")); n++;
assert.deepStrictEqual(L.linkInPageMenus(dir, [{ slug: "sculptra", title: "x" }]).changed, [], "a second run changes nothing"); n++;

// No menu that lists treatments anywhere: said loudly.
const bare = repo({ home: JSON.stringify(page([htmlW("n1", `<nav><a href="/services/">Treatments</a></nav>`)])) });
assert.ok(L.linkInPageMenus(bare, [{ slug: "peels", title: "Peels" }]).notes.some((x) => /^NOT linked: \/peels\//.test(x))); n++;

// The listing card: a copy of the chosen card, new text, links to the new page, the original untouched.
const listing = page([{ id: "row", elType: "container", settings: {}, elements: [card("c1", "Injectables", "/injectables/"), card("c2", "Aesthetics", "/aesthetics/")] }]);
const before = JSON.stringify(listing);
const copy = L.applyCard(listing, "sculptra", { cloneOf: "c1", set: [{ id: "c1h", field: "title", value: "Sculptra" }, { id: "c1b", field: "text", value: "Learn about Sculptra" }], remove: ["c1l"] });
const row = listing.elements[0].elements;
assert.strictEqual(row.length, 3); n++;
assert.strictEqual(row[1], copy, "right after the card it copies"); n++;
assert.deepStrictEqual(row[0], JSON.parse(before).elements[0].elements[0], "the original card is unchanged"); n++;
assert.strictEqual(copy.elements.length, 2, "its icon list dropped"); n++;
assert.strictEqual(copy.elements[0].settings.title, "Sculptra"); n++;
assert.strictEqual(copy.elements[1].settings.link.url, "/sculptra/"); n++;
assert.ok(!["c1", "c1h", "c1b"].includes(copy.id) && copy.elements.every((e) => !/^c1/.test(e.id)), "fresh ids"); n++;
assert.throws(() => L.applyCard(listing, "x", { cloneOf: "nope", set: [], remove: [] }), /not on the page/); n++;
assert.throws(() => L.applyCard(listing, "x", { cloneOf: "c1", set: [{ id: "c2h", field: "title", value: "x" }], remove: [] }), /not in card/); n++;

console.log(`page-links: ${n} passed`);
