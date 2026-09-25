// The ::layout view: a page's structure as an outline, changed only through
// checked commands. Offline — builds a two-location site in a temp folder.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GJ = require("./gitops-json");
const LAYOUT = require("./gitops-layout");
const INV = require("./lib/ted/inventory");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok  " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
}

const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const c = (id, elements, settings = {}) => ({ id, elType: "container", isInner: false, settings, elements });
function page(place) {
  const P = place === "grimes" ? "Grimes" : "West Des Moines";
  return {
    schema_version: 1,
    document_settings: { custom_css: place === "grimes" ? ".elementor-element-aa1{color:red}\n" : ".elementor-element-bb3{padding:4px}\n@media(max-width:767px){.elementor-element-bb3{padding:0}.other{margin:0}}\n" },
    elements: place === "grimes" ? [
      c("aa1", [w("aa2", "heading", { title: "Sculptra in Grimes" }), w("aa3", "button", { text: "Book Now", link: { url: "/contact/" } })]),
      c("ab1", [w("ab2", "heading", { title: "Benefits" }), c("ab3", [w("ab4", "text-editor", { editor: "<p>Long-term collagen</p>" })])]),
      c("ac1", [w("ac2", "heading", { title: "How It Works" })]),
      c("ad1", [w("ad2", "heading", { title: "FAQ" })]),
    ] : [
      c("bb1", [w("bb2", "heading", { title: `Why ${P} Residents Choose Us` })]),
      c("bb3", [w("bb4", "heading", { title: "OUR APPROACH IN WEST DES MOINES" }),
        w("bb5", "button", { text: "Learn more", background_color: "#0a5c5c", link: { url: "https://x.gogroth.com/services/sculptra-in-west-des-moines-ia/" } })], { padding: "40px" }),
    ],
  };
}
function site() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99-layout-"));
  for (const [slug, place] of [["sculptra-in-grimes-ia", "grimes"], ["sculptra-in-west-des-moines-ia", "wdm"]]) {
    const dir = path.join(root, "resources", "astra-portfolios", slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "elementor.json"), JSON.stringify(page(place), null, 4));
  }
  fs.writeFileSync(path.join(root, "resources", "site.json"), "{}");
  return root;
}
const G = "resources/astra-portfolios/sculptra-in-grimes-ia/elementor.json";
const read = (root, f = G) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
const tops = (root, f) => read(root, f).elements.map((e) => e.id);
const run = (root, cmds, sel = "layout") => GJ.writeVirtual(root, `${G}::${sel}`, GJ.readVirtual(root, `${G}::${sel}`) + "\n" + cmds + "\n");

t("the outline names sections by their first words, with ids", () => {
  const v = GJ.readVirtual(site(), `${G}::layout`);
  assert.ok(v.includes('[ab1] SECTION "Benefits" (2 inside)'), v);
  assert.ok(v.includes('    [ab4] text-editor "Long-term collagen"'));
  assert.ok(!v.includes("REFERENCE"));
});

t("reference pages are listed for COPY, and nothing in the view is a command", () => {
  const root = site();
  const v = GJ.readVirtual(root, `${G}::layout@sculptra-in-west-des-moines-ia`);
  assert.ok(v.includes('REFERENCE — page "sculptra-in-west-des-moines-ia"'));
  assert.ok(v.includes("[bb3] SECTION"));
  assert.deepStrictEqual(LAYOUT.parseCommands(v).cmds, []);
  assert.throws(() => GJ.writeVirtual(root, `${G}::layout`, v), /no layout commands/);
});

t("MOVE a section after another, and an element into a container", () => {
  const root = site();
  const r = run(root, "MOVE ac1 BEFORE ab1\nMOVE aa3 INTO ab3 FIRST");
  assert.strictEqual(r.moved, 2);
  assert.deepStrictEqual(tops(root), ["aa1", "ac1", "ab1", "ad1"]);
  assert.deepStrictEqual(read(root).elements[2].elements[1].elements.map((e) => e.id), ["aa3", "ab4"]);
});

t("REMOVE a section; DUPLICATE gets fresh ids and its page CSS", () => {
  const root = site();
  run(root, "REMOVE ad1\nDUPLICATE aa1");
  const j = read(root);
  assert.deepStrictEqual(j.elements.map((e) => e.id).filter((id) => id !== j.elements[1].id), ["aa1", "ab1", "ac1"]);
  const copy = j.elements[1];
  assert.notStrictEqual(copy.id, "aa1");
  assert.strictEqual(copy.elements[0].settings.title, "Sculptra in Grimes");
  assert.ok(j.document_settings.custom_css.includes(`.elementor-element-${copy.id}{color:red}`));
  const ids = []; const all = (els) => els.forEach((e) => { ids.push(e.id); all(e.elements || []); }); all(j.elements);
  assert.strictEqual(new Set(ids).size, ids.length, "ids must stay unique");
});

t("COPY from the other location swaps the place name in words and links", () => {
  const root = site();
  const r = run(root, "COPY sculptra-in-west-des-moines-ia:bb3 AFTER ab1", "layout@sculptra-in-west-des-moines-ia");
  const j = read(root);
  const copy = j.elements[2];
  assert.strictEqual(copy.elements[0].settings.title, "OUR APPROACH IN GRIMES");
  assert.strictEqual(copy.elements[1].settings.link.url, "https://x.gogroth.com/services/sculptra-in-grimes-ia/");
  assert.ok(r.localized >= 2);
  // Only the rules aimed at the copy come with it, re-aimed, media query kept.
  const css = j.document_settings.custom_css;
  assert.ok(css.includes(`.elementor-element-${copy.id}{padding:4px}`));
  assert.ok(css.includes(`@media(max-width:767px) {\n.elementor-element-${copy.id}{padding:0}\n}`), css);
  assert.ok(!css.includes(".other"));
  // The source page is untouched.
  assert.deepStrictEqual(tops(root, "resources/astra-portfolios/sculptra-in-west-des-moines-ia/elementor.json"), ["bb1", "bb3"]);
});

t("REPLACE a section with the other page's version", () => {
  const root = site();
  run(root, "REPLACE ab1 WITH sculptra-in-west-des-moines-ia:bb1");
  const j = read(root);
  assert.strictEqual(j.elements.length, 4);
  assert.strictEqual(j.elements[1].elements[0].settings.title, "Why Grimes Residents Choose Us");
});

t("REPLACE … KEEP TEXT takes the other design and keeps this page's words", () => {
  const root = site();
  // Grimes "Benefits" (heading + text) vs WDM bb1 (heading only): refused.
  assert.throws(() => run(root, "REPLACE ab1 WITH sculptra-in-west-des-moines-ia:bb1 KEEP TEXT"), /hold different pieces/);
  // Grimes aa1 (heading + button) vs WDM bb3 (heading + button): allowed.
  run(root, "REPLACE aa1 WITH sculptra-in-west-des-moines-ia:bb3 KEEP TEXT");
  const s = read(root).elements[0];
  assert.notStrictEqual(s.id, "aa1");
  assert.strictEqual(s.elements[0].settings.title, "Sculptra in Grimes");
  assert.strictEqual(s.elements[1].settings.text, "Book Now");
  // Where the button goes is this page's, not part of the design.
  assert.strictEqual(s.elements[1].settings.link.url, "/contact/");
  // …and the design is the other page's.
  assert.strictEqual(s.settings.padding, "40px");
  assert.strictEqual(s.elements[1].settings.background_color, "#0a5c5c");
  // Doing it again changes nothing, and says so rather than renewing ids.
  const before = fs.readFileSync(path.join(root, G), "utf8");
  assert.throws(() => run(root, `REPLACE ${s.id} WITH sculptra-in-west-des-moines-ia:bb3 KEEP TEXT`), /already matches/);
  assert.strictEqual(fs.readFileSync(path.join(root, G), "utf8"), before);
});

t("HIDE and SHOW per device", () => {
  const root = site();
  run(root, "HIDE ab1 ON mobile, tablet");
  assert.deepStrictEqual(read(root).elements[1].settings, { hide_mobile: "hidden-mobile", hide_tablet: "hidden-tablet" });
  run(root, "SHOW ab1 ON tablet");
  assert.deepStrictEqual(read(root).elements[1].settings, { hide_mobile: "hidden-mobile" });
});

t("one bad command refuses them all, and the page is not written", () => {
  const root = site();
  const before = fs.readFileSync(path.join(root, G), "utf8");
  for (const bad of ["MOVE ac1 BEFORE ab1\nREMOVE zzz9", "MOVE ab1 INTO ab2", "MOVE ab1 INTO ab3", "MOVE the benefits up", "REMOVE ab1\nMOVE ab4 AFTER aa1", "COPY nowhere:bb1 AFTER aa1", "COPY sculptra-in-west-des-moines-ia:bb1"]) {
    assert.throws(() => run(root, bad), /layout|command/, bad);
    assert.strictEqual(fs.readFileSync(path.join(root, G), "utf8"), before, bad);
  }
});

t("a small change makes a small diff", () => {
  const root = site();
  const before = fs.readFileSync(path.join(root, G), "utf8").split("\n");
  run(root, "HIDE ad1 ON mobile");
  const after = fs.readFileSync(path.join(root, G), "utf8").split("\n");
  assert.ok(after.length - before.length <= 3, `${after.length - before.length} lines added`);
});

t("related pages: a linked page, and the same service at the other location", () => {
  const pages = [
    { path: "/services/iv-therapy-in-west-des-moines/", slug: "iv-therapy-in-west-des-moines", type: "service" },
    { path: "/services/iv-therapy-and-vitamin-injections-in-grimes-ia/", slug: "iv-therapy-and-vitamin-injections-in-grimes-ia", type: "service" },
    { path: "/services/nad-therapy-in-grimes-ia/", slug: "nad-therapy-in-grimes-ia", type: "service" },
    { path: "/services/nad-therapy-in-west-des-moines-ia/", slug: "nad-therapy-in-west-des-moines-ia", type: "service" },
    { path: "/membership/", slug: "membership", type: "page" },
  ];
  assert.deepStrictEqual(INV.relatedPages({ pages: ["/services/iv-therapy-and-vitamin-injections-in-grimes-ia/"], quote: "same design as the other page" }, pages),
    ["iv-therapy-in-west-des-moines"]);
  assert.deepStrictEqual(INV.relatedPages({ pages: ["/services/nad-therapy-in-grimes-ia/"],
    instruction: "copy the table from https://chooseoptimizewellness.gogroth.com/membership/" }, pages), ["membership", "nad-therapy-in-west-des-moines-ia"]);
  // One location: similar service names at the same place are not twins.
  const one = [
    { path: "/services/hydrafacial-body-treatments/", slug: "hydrafacial-body-treatments-in-raleigh-nc", type: "service" },
    { path: "/services/hydrafacial-in-raleigh-nc/", slug: "hydrafacial-in-raleigh-nc", type: "service" },
  ];
  assert.deepStrictEqual(INV.relatedPages({ pages: ["/services/hydrafacial-body-treatments/"] }, one), []);
  // Both locations edited: neither is a reference for the other.
  assert.deepStrictEqual(INV.relatedPages({ pages: ["/services/nad-therapy-in-grimes-ia/", "/services/nad-therapy-in-west-des-moines-ia/"] }, pages), []);
});

t("the place in a slug", () => {
  assert.strictEqual(LAYOUT.placeOf("sculptra-in-west-des-moines-ia"), "west-des-moines");
  assert.strictEqual(LAYOUT.placeOf("iv-therapy-in-west-des-moines"), "west-des-moines");
  assert.strictEqual(LAYOUT.placeOf("botox-in-raleigh-nc"), "raleigh");
  assert.strictEqual(LAYOUT.placeOf("membership"), null);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
