// Shared site header after a restyle ship (Elevate, restyle-ship-1793292066950, 2026-10-29): the menu from the
// design's header, the header found behind a "Kept sections' CSS" holder, and the separate repair job's work
// on a GitOps checkout, including the Elementor agent fallback when no page marks a header.
// Run: node test-header-repair.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const RP = require("./lib/gitops/restylePrep");
const CH = require("./lib/oneshot/chrome");
const HR = require("./lib/gitops/headerRepair");

let failed = 0, passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// The approved design's two header shapes, as the zip has them.
const HOME = `<html><head><style>header{position:sticky}</style></head><body><header data-screen-label="Header"><div><a><img src="assets/logo.svg" alt="Elevate"></a>
<nav aria-label="Main"><div><a>Functional Medicine<span>▾</span></a><a>Aesthetics<span>▾</span></a><a>About</a><a>Results</a><a>Membership</a><a>Resources</a></div>
<a class="scp0">Request a Consultation</a></nav></div></header><main><h1>Feel Better.</h1></main><footer><a>About</a></footer></body></html>`;
const ABOUT = `<html><body><header class="site-header"><nav class="nav" aria-label="Main"><div class="nav-links">
<button type="button" data-mega="mega-fm" aria-controls="mega-fm">Functional Medicine<span class="caret" aria-hidden="true">▾</span></button>
<a href="about.html" aria-current="page">About</a><a href="#">Results</a></div>
<div class="book-cta"><a class="btn btn-teal" href="#consult">Request a Consultation</a></div></nav>
<div class="mega" id="mega-fm"><a href="#">Hormone Replacement Therapy</a><a href="#">Medical Weight Loss</a></div>
<nav class="crumbs" aria-label="Breadcrumb"><a href="index.html">Home</a></nav></header></body></html>`;
const known = ["/", "/about/", "/functional-medicine/", "/aesthetics/", "/hormone-replacement-therapy/", "/medical-weight-loss/"];

test("a nav without a list: every link is an item, not just the wrapper's first (was 2 items, now 6)", () => {
  const m = RP.menuFromHeader(HOME, {}, { known });
  assert.deepStrictEqual(m.map((i) => i.label), ["Functional Medicine", "Aesthetics", "About", "Results", "Membership", "Resources"]);
});

test("links the design left without href go to the page of that name, else stay '#'", () => {
  const m = RP.menuFromHeader(HOME, {}, { known });
  assert.strictEqual(m[0].href, "/functional-medicine/");
  assert.strictEqual(m[2].href, "/about/");
  assert.strictEqual(m[3].href, "#");
});

test("the call to action is not a menu item; a dropdown button takes its panel's links as children", () => {
  const m = RP.menuFromHeader(ABOUT, {}, { known });
  assert.deepStrictEqual(m.map((i) => i.label), ["Functional Medicine", "About", "Results"]);
  assert.deepStrictEqual(m[0].children.map((c) => `${c.label} ${c.href}`), ["Hormone Replacement Therapy /hormone-replacement-therapy/", "Medical Weight Loss /medical-weight-loss/"]);
  assert.strictEqual(m[1].href, "/about/");
});

const el = (title, extra = {}) => ({ id: title.replace(/\W/g, "").slice(0, 7), elType: "container", settings: { _title: title }, elements: [], ...extra });
const HEADER = el("Site header", { elements: [el("row", { settings: { flex_direction: "row" }, elements: [
  { id: "logo1", elType: "widget", widgetType: "image", settings: {}, elements: [] },
  { id: "nav1", elType: "widget", widgetType: "nav-menu", settings: { menu: "9001" }, elements: [] }] })] });
const page = (els) => JSON.stringify({ schema_version: 1, elements: els });

test("the header is found behind the 'Kept sections' CSS' holder (it hid Elevate's)", () => {
  const doc = { elements: [el("Kept sections' CSS"), HEADER, el("Hero"), el("Site footer")] };
  assert.ok(!CH.chromeProblems(doc).some((p) => /first element|last element/.test(p)));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chrome-"));
  const saved = CH.saveChrome(dir, doc, []);
  assert.ok(saved, "saveChrome returned null");
  assert.strictEqual(saved.header._title || saved.header.settings._title, "Site header");
});

function repo(pages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hr-"));
  for (const [slug, els, tpl] of pages) {
    fs.mkdirSync(path.join(dir, "resources", "pages", slug), { recursive: true });
    fs.writeFileSync(path.join(dir, "resources", "pages", slug, "elementor.json"), page(els));
    fs.writeFileSync(path.join(dir, "resources", "pages", slug, "resource.json"), JSON.stringify({ slug, title: slug, page_template: tpl || "elementor_canvas" }));
  }
  return dir;
}

test("repair job: header from the shipped home page; new pages drop their copy; old-design pages untouched", async () => {
  const dir = repo([
    ["home", [el("Kept sections' CSS"), HEADER, el("Hero"), el("Site footer")]],
    ["about", [HEADER, el("Story"), el("Site footer")]],
    ["contact", [el("Old header"), el("Form")]],     // a page from the old design, on elementor_canvas
  ]);
  const menu = RP.menuFromHeader(HOME, {}, { known });
  const r = await HR.repairChrome({ repoDir: dir, menu });
  assert.strictEqual(r.found, true);
  assert.strictEqual(r.from, "the home page");
  assert.strictEqual(r.menu, 6);
  assert.ok(fs.existsSync(path.join(dir, "resources/templates/g99-header/elementor.json")));
  const about = JSON.parse(fs.readFileSync(path.join(dir, "resources/pages/about/elementor.json"), "utf8"));
  assert.deepStrictEqual(about.elements.map((e) => e.settings._title), ["Story"]);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, "resources/pages/about/resource.json"), "utf8")).page_template, "elementor_header_footer");
  const contact = JSON.parse(fs.readFileSync(path.join(dir, "resources/pages/contact/elementor.json"), "utf8"));
  assert.strictEqual(contact.elements.length, 2);
  const tpl = JSON.parse(fs.readFileSync(path.join(dir, "resources/pages/contact/resource.json"), "utf8")).page_template;
  assert.strictEqual(tpl, "elementor_canvas", "an old page keeps its canvas template, so it never shows two headers");
});

test("repair job: no page marks a header → the design's own header goes to the Elementor agent (Claude)", async () => {
  const dir = repo([["home", [el("Hero")]], ["about", [el("Story")]]]);
  let asked = "";
  const call = async (parts) => {
    asked = parts[0].text;
    const work = asked.match(/Working folder: (.+)/)[1].trim();
    const html = fs.readFileSync(path.join(work, "page", "index.html"), "utf8");
    assert.ok(/<header/.test(html) && /<footer/.test(html) && !/Feel Better/.test(html), "the agent gets the header and footer only");
    assert.ok(fs.existsSync(path.join(work, "CHROME.md")), "with the Theme Builder rules");
    fs.writeFileSync(path.join(work, "out", "elementor.json"), JSON.stringify({ elements: [JSON.parse(JSON.stringify(HEADER).replace('"widgetType":"image","settings":{}', '"widgetType":"image","settings":{"image":{"url":"https://example.com/logo.svg"}}')), el("Site footer")] }));
    return "ok";
  };
  const r = await HR.repairChrome({ repoDir: dir, menu: [], designHtml: HOME, call, log: (m) => console.log("     log:", m.slice(0, 300)) });
  assert.ok(asked, "the agent was called");
  assert.strictEqual(r.found, true, JSON.stringify(r));
  assert.strictEqual(r.from, "the design's header (Elementor agent)");
  assert.ok(fs.existsSync(path.join(dir, "resources/templates/g99-header/elementor.json")));
});

test("agent path: a page's unmarked copy of the new header (shared-menu widget) comes out; an old page stays", async () => {
  const own = JSON.parse(JSON.stringify(HEADER)); own.settings._title = "Header row";
  const dir = repo([["about", [own, el("Story")]], ["contact", [el("Old header"), el("Form")]]]);
  const call = async (parts) => {
    const work = parts[0].text.match(/Working folder: (.+)/)[1].trim();
    fs.writeFileSync(path.join(work, "out", "elementor.json"), JSON.stringify({ elements: [JSON.parse(JSON.stringify(HEADER).replace('"widgetType":"image","settings":{}', '"widgetType":"image","settings":{"image":{"url":"https://example.com/logo.svg"}}')), el("Site footer")] }));
    return "ok";
  };
  const r = await HR.repairChrome({ repoDir: dir, menu: [], designHtml: HOME, call });
  assert.strictEqual(r.pages, 1);
  const about = JSON.parse(fs.readFileSync(path.join(dir, "resources/pages/about/elementor.json"), "utf8"));
  assert.deepStrictEqual(about.elements.map((e) => e.settings._title), ["Story"]);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, "resources/pages/contact/elementor.json"), "utf8")).elements.length, 2);
});

test("repair job: nothing found anywhere → found:false, no files written", async () => {
  const dir = repo([["home", [el("Hero")]]]);
  const r = await HR.repairChrome({ repoDir: dir, menu: [], designHtml: "<html><body><main>no header</main></body></html>", call: async () => "" });
  assert.strictEqual(r.found, false);
  assert.ok(!fs.existsSync(path.join(dir, "resources/templates")));
});

// ---- Drip Docx, 2026-11-03: the repair wrote an OLD-style service page's header over the restyle's header. ----
const txt = (id, text) => ({ id, elType: "widget", widgetType: "text-editor", settings: { editor: text }, elements: [] });
const DESIGN = `<html><body><header><p>Vienna studio mobile concierge across Northern Virginia</p><a href="tel:7036771103">703-677-1103</a>
<nav><a>Treatments</a><a>About</a><a>Contact</a></nav></header><main></main><footer><p>© 2026 Drip Docx</p></footer></body></html>`;
const NEW_HEADER = () => el("Site header", { elements: [txt("t1", "Vienna studio mobile concierge across Northern Virginia"), txt("t2", "<a href=\"tel:7036771103\">703-677-1103</a>"),
  { id: "nav2", elType: "widget", widgetType: "nav-menu", settings: { menu: "9001" }, elements: [] }] });
const OLD_HEADER = () => el("Site header", { elements: [txt("o1", "2102B Gallows Road second floor Vienna VA 22182"), txt("o2", "571-539-7006")] });
const FOOTER = () => el("Site footer", { elements: [txt("f1", "© 2026 Drip Docx · 571-539-7006")] });
function withTemplates(dir, tpl) {
  for (const [slug, els, extra] of tpl) {
    fs.mkdirSync(path.join(dir, "resources", "templates", slug), { recursive: true });
    fs.writeFileSync(path.join(dir, "resources", "templates", slug, "elementor.json"), JSON.stringify({ elements: els }));
    fs.writeFileSync(path.join(dir, "resources", "templates", slug, "resource.json"), JSON.stringify({ slug, ...(extra || {}) }));
  }
  return dir;
}
const agentGives = (header) => async (parts) => {
  const work = parts[0].text.match(/Working folder: (.+)/)[1].trim();
  fs.writeFileSync(path.join(work, "out", "elementor.json"), JSON.stringify({ elements: [header, FOOTER()] }));
  return "ok";
};
const readJson = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), "utf8"));

test("the design's header wins: an old-style page header is never written over the template", async () => {
  const dir = withTemplates(repo([["home", [el("Hero")], "elementor_header_footer"], ["laser-services", [OLD_HEADER(), el("Banner"), FOOTER()], "elementor_header_footer"]]),
    [["g99-header", [OLD_HEADER()]], ["g99-footer", [FOOTER()]]]);
  const r = await HR.repairChrome({ repoDir: dir, menu: [], designHtml: DESIGN, call: agentGives(NEW_HEADER()) });
  assert.strictEqual(r.from, "the design's header (Elementor agent)", r.summary);
  const h = JSON.stringify(readJson(dir, "resources/templates/g99-header/elementor.json"));
  assert.ok(/concierge/.test(h) && !/Gallows/.test(h), "the template is the design's header");
  assert.deepStrictEqual(readJson(dir, "resources/pages/laser-services/elementor.json").elements.map((e) => e.settings._title), ["Banner"], "the old header comes off the page");
});

test("the mockup's phone becomes the site's, in every shape (tel: link and display text)", async () => {
  const dir = withTemplates(repo([["home", [el("Hero")], "elementor_header_footer"]]), [["g99-header", [OLD_HEADER()]], ["g99-footer", [FOOTER()]]]);
  const r = await HR.repairChrome({ repoDir: dir, menu: [], designHtml: DESIGN, call: agentGives(NEW_HEADER()) });
  const h = JSON.stringify(readJson(dir, "resources/templates/g99-header/elementor.json"));
  assert.ok(!/703/.test(h), h);
  assert.ok(/tel:5715397006/.test(h) && /571-539-7006/.test(h), h);
  assert.ok(/7036771103 replaced by the site's 5715397006/.test(r.summary), r.summary);
  assert.strictEqual(HR.usePhone("Call +1 (703) 677-1103", "5715397006").json, "Call +1 (571) 539-7006");
});

test("a page carrying the design's header as a saved section loses it; its closing Instagram strip stays", async () => {
  const wrap = (title, id) => el(title, { elements: [{ id: "tw" + id, elType: "widget", widgetType: "template", settings: { template_id: String(id) }, elements: [] }] });
  const dir = withTemplates(repo([["home", [el("Hero")], "elementor_header_footer"],
    ["botox", [wrap("Section: vienna studio", 990910), el("Intro"), wrap("Section: on instagram", 990910)], "elementor_header_footer"]]),
  [["g99-header", [OLD_HEADER()]], ["g99-footer", [FOOTER()]],
    ["g99-section-a", [NEW_HEADER()], { title: "Section: vienna studio", wp_post_id: 990910 }],
    ["g99-section-b", [el("Instagram", { elements: [txt("i1", "On Instagram inside the world of Drip Docx")] })], { title: "Section: on instagram", wp_post_id: 990910 }]]);
  await HR.repairChrome({ repoDir: dir, menu: [], designHtml: DESIGN, call: agentGives(NEW_HEADER()) });
  assert.deepStrictEqual(readJson(dir, "resources/pages/botox/elementor.json").elements.map((e) => e.settings._title), ["Intro", "Section: on instagram"]);
});

test("the agent cannot make the design's header → nothing written (no fallback to an old page's header)", async () => {
  const dir = withTemplates(repo([["laser-services", [OLD_HEADER(), el("Banner"), FOOTER()], "elementor_header_footer"]]), [["g99-header", [NEW_HEADER()]], ["g99-footer", [FOOTER()]]]);
  fs.unlinkSync(path.join(dir, "resources/templates/g99-header/elementor.json"));   // no design header in the repo either
  const r = await HR.repairChrome({ repoDir: dir, menu: [], designHtml: DESIGN, call: async () => { throw new Error("usage limit"); } });
  assert.strictEqual(r.found, false);
  assert.strictEqual(readJson(dir, "resources/pages/laser-services/elementor.json").elements.length, 3);
});

test("the header template is already the design's → it is kept and pages drop their copies, no agent call", async () => {
  const dir = withTemplates(repo([["about", [NEW_HEADER(), el("Story")], "elementor_header_footer"]]), [["g99-header", [NEW_HEADER()]], ["g99-footer", [FOOTER()]]]);
  fs.writeFileSync(path.join(dir, "resources/pages/about/elementor.json"), page([Object.assign(NEW_HEADER(), { settings: { _title: "Header row" } }), el("Story")]));
  let called = false;
  const r = await HR.repairChrome({ repoDir: dir, menu: [], designHtml: DESIGN, call: async () => { called = true; return ""; } });
  assert.strictEqual(called, false);
  assert.strictEqual(r.from, "the site's header template (already the design's)");
  assert.deepStrictEqual(readJson(dir, "resources/pages/about/elementor.json").elements.map((e) => e.settings._title), ["Story"]);
});

test("no menu given → the site's own menus.json stays as it was", async () => {
  // Pages enough for applyChrome to build a menu of its own (the Drip Docx dry run: 6 top items became 3).
  const dir = withTemplates(repo([["home", [el("Hero")], "elementor_header_footer"], ["about", [el("Story")], "elementor_header_footer"],
    ["contact", [el("Form")], "elementor_header_footer"], ["services", [el("Grid")], "elementor_header_footer"]]), [["g99-header", [OLD_HEADER()]], ["g99-footer", [FOOTER()]]]);
  const menus = JSON.stringify({ menus: [{ items: [{ title: "About" }, { title: "Services" }, { title: "Botox", parent_source_id: "x" }] }] });
  fs.writeFileSync(path.join(dir, "resources/menus.json"), menus);
  await HR.repairChrome({ repoDir: dir, menu: [], designHtml: DESIGN, call: agentGives(NEW_HEADER()) });
  assert.strictEqual(fs.readFileSync(path.join(dir, "resources/menus.json"), "utf8"), menus);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log(`ok   ${name}`); }
    catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack.split("\n").slice(0, 3).join("\n     ")}`); }
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
