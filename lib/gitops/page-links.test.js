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

// The site's menu brings its own Book Now: the header's Book Now button beside the broken menu goes.
const NAV_CTA = NAV.replace("</ul></nav>", `<li><a href="/contact/" class="nav-cta">Book Now</a></li></ul></nav>`);
const cta = repo({
  home: JSON.stringify(page([htmlW("n1", NAV_CTA)])),
  wht: JSON.stringify(page([{ id: "hdr", elType: "container", settings: { _title: "Site header" }, elements: [
    { id: "m1", elType: "widget", widgetType: "nav-menu", settings: { menu: "9001" }, elements: [] },
    { id: "b1", elType: "widget", widgetType: "button", settings: { text: "Book Now", link: { url: "/contact/" } }, elements: [] },
    { id: "b2", elType: "widget", widgetType: "button", settings: { text: "Call", link: { url: "tel:+1" } }, elements: [] }] }])),
});
L.linkInPageMenus(cta, [{ slug: "wht", title: "WHT", parent: "Injectables" }]);
const hdr = read(cta, "wht").elements[0].elements.map((e) => e.id);
assert.deepStrictEqual(hdr, ["m1", "b2"], "the duplicate Book Now is dropped, other buttons stay"); n++;

// The card's photo: swapped for the new page's photo, not dropped.
const withImg = page([{ id: "row", elType: "container", settings: {}, elements: [{ id: "c1", elType: "container", settings: { link: { url: "/hrt/" } }, elements: [
  { id: "c1i", elType: "widget", widgetType: "image", settings: { image: { url: "https://x/hrt.jpg", id: "" } }, elements: [] },
  { id: "c1h", elType: "widget", widgetType: "heading", settings: { title: "HRT" }, elements: [] }] }] }]);
const newPage = page([{ id: "h", elType: "container", settings: { _title: "Site header" }, elements: [
  { id: "logo", elType: "widget", widgetType: "image", settings: { image: { url: "https://x/logo.png" } }, elements: [] }] },
  { id: "hero", elType: "container", settings: { background_image: { url: "https://x/wht-hero.jpg", id: "" } }, elements: [] }]);
assert.strictEqual(L.firstImage(newPage), "https://x/wht-hero.jpg", "the hero, not the header logo"); n++;
const photo = L.applyCard(withImg, "wht", { cloneOf: "c1", set: [{ id: "c1h", field: "title", value: "WHT" }], remove: ["c1i"] }, L.firstImage(newPage));
assert.strictEqual(photo.elements[0].widgetType, "image", "the image is kept"); n++;
assert.strictEqual(photo.elements[0].settings.image.url, "https://x/wht-hero.jpg", "with the new page's photo"); n++;
assert.strictEqual(withImg.elements[0].elements[0].elements[0].settings.image.url, "https://x/hrt.jpg", "the original card keeps its photo"); n++;

// Claude names the text half of a photo + text card: the whole card is copied, photo swapped.
const feature = page([{ id: "sec", elType: "container", settings: {}, elements: [{ id: "f1", elType: "container", settings: {}, elements: [
  { id: "f1p", elType: "container", settings: { background_image: { url: "https://x/inj.jpg" } }, elements: [] },
  { id: "f1t", elType: "container", settings: {}, elements: [
    { id: "f1h", elType: "widget", widgetType: "heading", settings: { title: "Injectables" }, elements: [] },
    { id: "f1b", elType: "widget", widgetType: "button", settings: { text: "Learn", link: { url: "/injectables/" } }, elements: [] }] }] }] }]);
const whole = L.applyCard(feature, "wht", { cloneOf: "f1t", set: [{ id: "f1h", field: "title", value: "WHT" }], remove: [] }, "https://x/wht.jpg");
assert.deepStrictEqual(feature.elements[0].elements.map((e) => e.elements.length), [2, 2], "a second whole card, the first untouched"); n++;
assert.strictEqual(whole.elements[0].settings.background_image.url, "https://x/wht.jpg", "its photo is the new page's"); n++;
assert.strictEqual(whole.elements[1].elements[0].settings.title, "WHT"); n++;

// The menu items TED offers: page links only, grouped by their dropdown column.
const items = L.menuItemsOf(`<header><nav><ul><li><a href="/">Home</a></li><li><a href="/services/">Treatments</a><div class="drop"><div class="drop-col"><p class="drop-head">Aesthetics</p>`
  + `<ul><li><a href="/aesthetics/">Aesthetics</a></li><li><a href="/injectables/">Injectables</a></li></ul></div></div></li><li><a href="#">Resources</a></li>`
  + `<li><a href="/contact/" class="nav-cta">Book Now</a></li></ul></nav></header>`);
assert.deepStrictEqual(items, [
  { label: "Treatments", slug: "services", group: "" },
  { label: "Aesthetics", slug: "aesthetics", group: "Aesthetics" },
  { label: "Injectables", slug: "injectables", group: "Aesthetics" }], JSON.stringify(items)); n++;

// A chosen item is found by its text ("Sculptra® & More" has no matching slug); one not in the menu is reported.
assert.strictEqual(L.parentSlug("Sculptra® & More", `<a href="/sculptra-and-radiesse/">Sculptra&reg; &amp; More</a>`.replace("&reg;", "®")), "sculptra-and-radiesse"); n++;
const miss = repo({ home: JSON.stringify(page([htmlW("n1", NAV)])) });
const mr = L.linkInPageMenus(miss, [{ slug: "peels", title: "Peels", parent: "Skin Care" }]);
assert.ok(mr.notes.some((x) => x === `/peels/: "Skin Care" is not in the site menu — placed after /injectables/ instead`), mr.notes.join(" | ")); n++;
const hit = repo({ home: JSON.stringify(page([htmlW("n1", NAV)])) });
assert.ok(!L.linkInPageMenus(hit, [{ slug: "peels", title: "Peels", parent: "Aesthetics", after: "injectables" }]).notes.some((x) => /not in the site menu/.test(x))
  && read(hit, "home").elements[0].settings.html.includes(`<a href="/aesthetics/">Aesthetics</a></li><li><a href="/peels/">`), "the chosen item wins over Claude's spot"); n++;

console.log(`page-links: ${n} passed`);

// Magnolia /services/ (13 Nov 2026): no card list; Claude named the "Start care" text column beside its photo widget.
{
  const start = page([{ id: "c000080", elType: "container", settings: {}, elements: [
    { id: "c000081", elType: "container", settings: {}, elements: [
      { id: "h1", elType: "widget", widgetType: "heading", settings: { title: "Start care" }, elements: [] },
      { id: "b1", elType: "widget", widgetType: "button", settings: { text: "Request", link: { url: "/contact/" } }, elements: [] }] },
    { id: "w000083", elType: "widget", widgetType: "image", settings: { image: { url: "https://x/a.webp" } }, elements: [] }] }]);
  assert.throws(() => L.applyCard(start, "nutri", { cloneOf: "c000081", set: [], remove: [] }), /not one of a list/, "a layout column is not a card"); n++;
  assert.strictEqual(start.elements[0].elements.length, 2, "the row is untouched"); n++;
  const grid = page([{ id: "g", elType: "container", settings: {}, elements: [card("k1", "A", "/a/"), card("k2", "B", "/b/")] }]);
  L.applyCard(grid, "nutri", { cloneOf: "k1", set: [{ id: "k1h", field: "title", value: "Nutri" }], remove: [] });
  assert.strictEqual(grid.elements[0].elements.length, 3, "a real card list still gets its card"); n++;
}
console.log(`page-links magnolia: ok`);
