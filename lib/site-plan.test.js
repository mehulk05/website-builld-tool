"use strict";
// Shaped on Aesthetics Montecito's real site (Astra menu, hubs with #sections, nested pages) and its onboarding answers.
const test = require("node:test");
const assert = require("node:assert");
const S = require("./site-plan");

const ORIGIN = "https://www.example-spa.com";
const HTML = `<header><nav><ul id="ast-hf-menu-1" class="main-header-menu stack-on-mobile">
<li class="menu-item menu-item-has-children"><a class="menu-link">About Us</a><ul class="sub-menu">
  <li><a href="${ORIGIN}/about/">Meet Our Team</a></li><li><a href="${ORIGIN}/reviews/">Reviews</a></li></ul></li>
<li class="menu-item-has-children"><a class="menu-link">Face &#038; Skin</a><ul class="sub-menu">
  <li class="menu-item-has-children"><a href="${ORIGIN}/services/skin-rejuvenation/">Skin Rejuvenation</a><ul class="sub-menu">
    <li><a href="${ORIGIN}/services/skin-rejuvenation#chemical-peels">Chemical Peels</a></li>
    <li><a href="${ORIGIN}/services/skin-rejuvenation#vi-peels">VI Peels</a></li>
    <li><a href="${ORIGIN}/services/skin-rejuvenation/moxi/">MOXI</a></li>
    <li><a href="${ORIGIN}/services/skin-rejuvenation#exosomes">Exosomes</a></li></ul></li></ul></li>
<li class="menu-item-has-children"><a href="${ORIGIN}/services/injectables/">Injectables</a><ul class="sub-menu">
  <li><a href="${ORIGIN}/services/injectables#kybella">Kybella</a></li></ul></li>
<li><a href="${ORIGIN}/contact/">Contact Us</a></li></ul>
<ul id="ast-hf-mobile-menu" class="main-header-menu"><li><a href="${ORIGIN}/x/">Mobile copy</a></li></ul></nav></header>
<footer><ul id="astra-footer-menu" class="menu"><li><a href="${ORIGIN}/">Home</a></li><li><a href="${ORIGIN}/contact/">Contact Us</a></li></ul></footer>`;
const LIVE = ["/", "/about/", "/reviews/", "/contact/", "/services/", "/services/skin-rejuvenation/", "/services/skin-rejuvenation/moxi/",
  "/services/injectables/", "/privacy-policy/"].map((p) => ({ path: ORIGIN + p, title: "" }));
const SERVICES = ["MOXI Laser", "Chemical Peels", "TCA-Medium Depth Chemical Peel", "VI Peel", "Kybella", "IV Vitamin Therapy", "Dermal Fillers"]
  .map((name) => ({ name }));
const plan = () => S.planSite({ livePages: LIVE, liveMenu: S.parseMenu(HTML, "header"), liveFooter: S.parseMenu(HTML, "footer"), services: SERVICES, liveOrigin: ORIGIN });
const flat = (m, d = 0) => m.flatMap((i) => [`${"  ".repeat(d)}${i.label} -> ${i.href}`, ...flat(i.children, d + 1)]);

test("parseMenu: the real header (not its mobile copy, though its class says stack-on-mobile), entities decoded", () => {
  const m = S.parseMenu(HTML, "header");
  assert.deepStrictEqual(m.map((x) => x.label), ["About Us", "Face & Skin", "Injectables", "Contact Us"]);
  assert.strictEqual(m[1].children[0].children.length, 4);
  assert.deepStrictEqual(S.parseMenu(HTML, "footer").map((x) => x.label), ["Home", "Contact Us"]);
});

test("every existing page is a page, at its own URL, nested under its parent", () => {
  const p = plan();
  const letybo = p.pages.find((x) => x.path === "/services/skin-rejuvenation/moxi/");
  assert.strictEqual(letybo.parentPath, "/services/skin-rejuvenation/");
  for (const l of LIVE) assert.ok(p.pages.some((x) => ORIGIN + x.path === l.path), l.path);
});

test("an onboarding service that is an existing page is that page (both), not a second page", () => {
  const p = plan();
  const moxi = p.pages.filter((x) => /moxi/.test(x.path));
  assert.strictEqual(moxi.length, 1);
  assert.strictEqual(moxi[0].source, "both");
});

test("a service that is a #section gets its own page under the hub; the menu item points to it", () => {
  const p = plan();
  assert.ok(p.pages.some((x) => x.path === "/services/injectables/kybella/" && x.source === "onboarding"));
  const f = flat(p.menu).join("\n");
  assert.match(f, /Kybella -> \/services\/injectables\/kybella\//);
  assert.match(f, /VI Peels -> \/services\/skin-rejuvenation\/vi-peel\//, "plural/spacing tolerant");
  assert.match(f, /Exosomes -> \/services\/skin-rejuvenation\/#exosomes/, "a section nobody asked for stays a section");
});

test("a broader second match does not steal a section: Chemical Peels keeps it, TCA sits beside it", () => {
  const f = flat(plan().menu).join("\n");
  assert.match(f, /Chemical Peels -> \/services\/skin-rejuvenation\/chemical-peels\/\n\s+TCA-Medium Depth Chemical Peel -> \/services\/skin-rejuvenation\/tca-medium-depth-chemical-peel\//);
});

test("services the existing menu never names go under their dropdown; none is left unlinked", () => {
  const p = plan();
  const f = flat(p.menu).join("\n");
  assert.match(f, /Injectables -> \/services\/injectables\/[\s\S]*Dermal Fillers -> \/dermal-fillers\//);
  assert.match(f, /Services -> \/services\/\n\s+IV Vitamin Therapy -> \/iv-vitamin-therapy\//);
  const linked = new Set(S.menuPaths(p.menu));
  assert.deepStrictEqual(p.pages.filter((x) => x.source === "onboarding" && !linked.has(x.path)).map((x) => x.path), []);
});

test("the existing menu stays as it is: labels, order, non-clickable parents, footer", () => {
  const p = plan();
  assert.deepStrictEqual(p.menu.map((x) => x.label), ["About Us", "Face & Skin", "Injectables", "Services", "Contact Us"]);
  assert.strictEqual(p.menu[0].href, null);
  assert.deepStrictEqual(p.footer.map((x) => `${x.label} ${x.href}`), ["Home /", "Contact Us /contact/"]);
});

test("the answers' repeats are one page each: short names and combined names fold into the full service", () => {
  const n = ["Injectables & Dermal Fillers", "BBL HEROic & MOXI", "Xerf", "Morpheus 8 COOL", "Dermal Fillers", "BBL HEROic",
    "MOXI Laser", "Xerf-Structural Skin Tightening", "Chemical Peels", "TCA-Medium Depth Chemical Peel", "Microneedling & PRP"].map((name) => ({ name }));
  const out = S.distinctServices(n, [{ title: "Injectables", slug: "injectables" }]).map((x) => x.name);
  assert.deepStrictEqual(out, ["Morpheus 8 COOL", "Dermal Fillers", "BBL HEROic", "MOXI Laser", "Xerf-Structural Skin Tightening",
    "Chemical Peels", "TCA-Medium Depth Chemical Peel", "Microneedling & PRP"]);
});
