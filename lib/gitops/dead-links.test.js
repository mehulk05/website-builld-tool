"use strict";
const test = require("node:test");
const assert = require("node:assert");
const D = require("./dead-links");
const P = require("./palette-check");

const has = (s) => ["about", "services", "chemical-peels", "contact"].includes(s);

test("internalSlug reads every link shape the push produces", () => {
  assert.strictEqual(D.internalSlug("/iv-vitamin-therapy/"), "iv-vitamin-therapy");
  assert.strictEqual(D.internalSlug("{{SITE_URL}}/kybella/"), "kybella");
  assert.strictEqual(D.internalSlug("vi-peel.html"), "vi-peel");
  assert.strictEqual(D.internalSlug("index.html"), "");
  assert.strictEqual(D.internalSlug("/"), "");
  assert.strictEqual(D.internalSlug("{{SITE_URL}}/"), "");
  for (const ext of ["https://instagram.com/x", "#book", "mailto:a@b.c", "tel:123", "/wp-content/uploads/a.png", "?q=1"]) {
    assert.strictEqual(D.internalSlug(ext), null, ext);
  }
});

test("a menu item linking a missing page is removed whole; live ones stay", () => {
  const html = `<nav class='am-nav'><ul><li><a href='/about/'>About</a></li><li class='x'><a href='/iv-vitamin-therapy/'>IV Therapy</a></li><li><a href="/chemical-peels/">Peels</a></li></ul></nav>`;
  const r = D.pruneHtml(html, has);
  assert.deepStrictEqual(r.removed, ["iv-vitamin-therapy"]);
  assert.ok(!r.html.includes("IV Therapy"));
  assert.ok(r.html.includes("About") && r.html.includes("Peels"));
});

test("a dropdown keeps its parent when only some children are dead; a dead link in text keeps its words", () => {
  const html = `<ul><li><a href='/services/'>Services</a><ul><li><a href='/kybella/'>Kybella</a></li><li><a href='/chemical-peels/'>Peels</a></li></ul></li></ul><p>Ask about <a href="/vi-peel/">VI Peel</a> today.</p>`;
  const r = D.pruneHtml(html, has);
  assert.deepStrictEqual(r.removed.sort(), ["kybella", "vi-peel"]);
  assert.ok(r.html.includes("Services") && r.html.includes("Peels"));
  assert.ok(r.html.includes("Ask about VI Peel today."));
});

test("home, external, anchors and phone links are never touched", () => {
  const html = `<li><a href='/'>Home</a></li><li><a href="https://x.com/">X</a></li><li><a href="#book">Book</a></li><li><a href="tel:+1">Call</a></li>`;
  const r = D.pruneHtml(html, () => false);
  assert.strictEqual(r.html, html);
  assert.deepStrictEqual(r.removed, []);
});

test("menus.json: dead items go, their children move up", () => {
  const doc = { menus: [{ items: [
    { source_id: 1, parent_source_id: 0, url: "{{SITE_URL}}/services/" },
    { source_id: 2, parent_source_id: 1, url: "{{SITE_URL}}/skin-tightening/" },
    { source_id: 3, parent_source_id: 2, url: "{{SITE_URL}}/chemical-peels/" },
    { source_id: 4, parent_source_id: 0, url: "https://book.example.com" },
  ] }] };
  const removed = D.pruneMenus(doc, has);
  assert.deepStrictEqual(removed, ["skin-tightening"]);
  assert.deepStrictEqual(doc.menus[0].items.map((i) => [i.source_id, i.parent_source_id]), [[1, 0], [3, 1], [4, 0]]);
});

test("pruneDeadLinks rewrites only the files that changed (pages + menus)", () => {
  const page = { elements: [{ settings: { html: "<li><a href='/kybella/'>K</a></li><li><a href='/about/'>A</a></li>" } }] };
  const files = new Map([
    ["resources/pages/home/elementor.json", JSON.stringify(page)],
    ["resources/pages/about/elementor.json", JSON.stringify({ elements: [{ settings: { html: "<a href='/about/'>A</a>" } }] })],
    ["resources/pages/home/resource.json", "{}"],
  ]);
  const r = D.pruneDeadLinks(files, has);
  assert.deepStrictEqual(r.removed, ["kybella"]);
  assert.deepStrictEqual(r.files, ["resources/pages/home/elementor.json"]);
  assert.ok(!files.get("resources/pages/home/elementor.json").includes("kybella"));
});

test("off-palette: a theme-default blue on new pages is flagged, near brand shades and greys are not", () => {
  const existing = ['{"c":"#8c754d","b":"#f3b6b5","t":"#181818"}'];
  const fresh = { "chemical-peels": '{"a":"#0274be","b":"#0274BE","c":"#f3b6b4","d":"#ffffff","e":"#8d764e"}' };
  const r = P.offPalette(fresh, existing);
  assert.deepStrictEqual(r, [{ slug: "chemical-peels", colour: "#0274be", count: 2 }]);
  assert.deepStrictEqual(P.offPalette(fresh, []), [], "nothing to compare with on a first push");
});

test("menuFromPages: About · Services (the rest, city suffix dropped) · Contact; legal pages left out", () => {
  const C = require("../oneshot/chrome");
  const page = (title) => JSON.stringify({ title });
  const files = new Map([
    ["resources/pages/home/resource.json", page("Brand | Med Spa in Santa Barbara")],
    ["resources/pages/about/resource.json", page("Brand | About Our Med Spa in Santa Barbara")],
    ["resources/pages/contact/resource.json", page("Brand | Contact Us in Santa Barbara")],
    ["resources/pages/services/resource.json", page("Services")],
    ["resources/pages/dermal-fillers/resource.json", page("Brand | Dermal Fillers in Santa Barbara")],
    ["resources/pages/botox/resource.json", page("Brand | Botox & Neurotoxins, Santa Barbara")],
    ["resources/pages/chemical-peels/resource.json", page("Chemical Peels")],
    ["resources/pages/privacy-policy/resource.json", page("Privacy Policy")],
  ]);
  const m = C.menuFromPages(files);
  assert.deepStrictEqual(m.map((x) => x.label), ["About", "Services", "Contact"]);
  assert.deepStrictEqual(m[1].children.map((x) => [x.label, x.href]),
    [["Botox & Neurotoxins", "/botox/"], ["Chemical Peels", "/chemical-peels/"], ["Dermal Fillers", "/dermal-fillers/"]]);
});

test("native widget links (image box, button) to a missing page go to /services/; live ones stay", () => {
  const doc = { elements: [{ settings: { link: { url: "/iv-vitamin-therapy/", is_external: "" } } }, { settings: { link: { url: "/chemical-peels/" } } }, { settings: { link: { url: "https://book.example.com" } } }] };
  const files = new Map([["resources/pages/home/elementor.json", JSON.stringify(doc)]]);
  const r = D.pruneDeadLinks(files, has);
  assert.deepStrictEqual(r.removed, ["iv-vitamin-therapy"]);
  const out = JSON.parse(files.get("resources/pages/home/elementor.json"));
  assert.deepStrictEqual(out.elements.map((e) => e.settings.link.url), ["/services/", "/chemical-peels/", "https://book.example.com"]);
  const none = new Map([["resources/pages/home/elementor.json", JSON.stringify(doc)]]);
  D.pruneDeadLinks(none, (s) => s === "chemical-peels");
  assert.strictEqual(JSON.parse(none.get("resources/pages/home/elementor.json")).elements[0].settings.link.url, "", "no services page: link emptied");
});

test("reportOnly lists the dead targets and leaves the push untouched (links are kept for page coverage)", () => {
  const menus = JSON.stringify({ schema_version: 1, menus: [{ id: 9001, items: [{ source_id: "m1", title: "About", url: "/about/" }, { source_id: "m2", title: "Reviews", url: "/reviews/" }] }] });
  const files = new Map([["resources/menus.json", menus]]);
  const r = D.pruneDeadLinks(files, has, { reportOnly: true });
  assert.deepStrictEqual(r.removed, ["reviews"]);
  assert.deepStrictEqual(r.files, []);
  assert.strictEqual(files.get("resources/menus.json"), menus);
});
