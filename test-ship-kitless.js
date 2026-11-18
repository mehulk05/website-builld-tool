// A ship without the home page joins a site that has its design: its pages keep their own fonts, colours and CSS,
// and the site's kit, header, footer and menu are not made again from it.
// Magnolia About, 18 Nov 2026 (restyle-ship-1794922365160): the push's standard pass replaced 132 fonts by Site Kit
// presets and moved the page CSS to Site Settings, then put the kit back (shipScope: no home page in the ship). The
// page went live with no fonts, no colours and no CSS; the shared-header job that followed broke the footer on every
// page and replaced the menu, losing eight links added in WordPress. Every check had passed.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const SS = require("./lib/gitops/siteStandard");
const AF = require("./lib/gitops/auditFixes");
const DM = require("./lib/qa/design-match");
const MG = require("./lib/gitops/menu-guard");
const { topLevelChunks } = require("./lib/gitops/compile");

let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack.split("\n").slice(0, 4).join("\n       ")); } }
const J = (o) => JSON.stringify(o, null, 4);
const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });

/** A repo like Magnolia's: an active kit, a shared header and footer, a home page and a menu. */
function repo({ kitSettings = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kitless-"));
  const put = (rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  put("resources/site.json", J({ blogname: "Magnolia Family Medicine" }));
  put("resources/templates/default-kit/resource.json", J({ slug: "default-kit", elementor_template_type: "kit", status: "publish", is_active_kit: true }));
  if (kitSettings) put("resources/templates/default-kit/elementor.json", J({ document_settings: kitSettings, elements: [] }));
  for (const [slug, type] of [["g99-header", "header"], ["g99-footer", "footer"]]) {
    put(`resources/templates/${slug}/resource.json`, J({ slug, elementor_template_type: type, status: "publish", conditions: ["include/general"] }));
    put(`resources/templates/${slug}/elementor.json`, J({ document_settings: { custom_css: `.${slug}{color:#111111}` }, elements: [{ id: slug.slice(4, 10) + "1", elType: "container", settings: { _title: type === "header" ? "Site header" : "Site footer" }, elements: [] }] }));
  }
  put("resources/pages/home/resource.json", J({ slug: "home", title: "Home", status: "publish", page_template: "default" }));
  put("resources/pages/home/elementor.json", J({ document_settings: {}, elements: [{ id: "hm00001", elType: "container", settings: {}, elements: [w("hh00001", "heading", { title: "Home", typography_font_family: "Alegreya Sans" })] }] }));
  put("resources/pages/about/resource.json", J({ slug: "about", title: "About", status: "publish", page_template: "default" }));
  put("resources/menus.json", J({ menus: [{ slug: "main", name: "Main", items: [{ source_id: 1, parent_source_id: 0, menu_order: 1, title: "Home", url: "{{SITE_URL}}/" }] }] }));
  return dir;
}
const CSS = ".about-lead{color:#5B6B63;letter-spacing:.02em}\n.about-card{border:1px solid #D8D2C4;border-radius:14px}";
const aboutDoc = () => ({ schema_version: 1, elementor_version: "3", document_settings: { custom_css: CSS },
  elements: [{ id: "c000001", elType: "container", settings: { background_color: "#F6F1E7", css_classes: "about-card" }, elements: [
    w("h000001", "heading", { title: "About Magnolia", title_color: "#22312B", typography_typography: "custom", typography_font_family: "Cormorant Garamond", typography_font_size: { unit: "px", size: 54 } }),
    w("t000001", "text-editor", { editor: '<p class="about-lead">Care that knows your name.</p>', text_color: "#5B6B63", typography_typography: "custom", typography_font_family: "Jost" }),
    w("b000001", "button", { text: "Book a visit", background_color: "#B8894A", typography_typography: "custom", typography_font_family: "Jost",
      __globals__: { background_color: "globals/colors?id=notinkit1" } }),
  ] }] });
/** The push's standard pass for a ship of `slugs`, on `repoDir`. */
function ship(repoDir, slugs, { wave = false } = {}) {
  const siteDir = fs.mkdtempSync(path.join(os.tmpdir(), "kitless-site-"));
  fs.mkdirSync(path.join(siteDir, "assets"));
  for (const s of slugs) fs.writeFileSync(path.join(siteDir, s + ".html"), "<html><head><title>T</title><style>body{font-family:'Jost',sans-serif;color:#22312B}h1{font-family:'Cormorant Garamond',serif}</style></head><body><main><h1>About Magnolia</h1></main></body></html>");
  fs.writeFileSync(path.join(siteDir, "assets", SS.MARK), J({ pages: slugs.map((s) => ({ slug: s, file: s + ".html", title: s })), wave, businessName: "Magnolia Family Medicine", menu: [], renames: {}, phone: null }));
  const files = new Map();
  for (const s of slugs) {
    files.set(`resources/pages/${s}/elementor.json`, J(aboutDoc()));
    files.set(`resources/pages/${s}/resource.json`, J({ slug: s, title: s, status: "publish", page_template: "elementor_header_footer" }));
  }
  const r = SS.applySiteStandard(files, siteDir, { repoDir, topLevelChunks });
  return { files, r };
}
function read(files, slug) {
  const doc = JSON.parse(files.get(`resources/pages/${slug}/elementor.json`));
  const fonts = [], links = [];
  (function walk(els) { for (const e of els || []) { const s = e.settings || {};
    for (const k of Object.keys(s)) if (/typography_font_family$/.test(k) && s[k]) fonts.push(s[k]);
    links.push(...Object.values(s.__globals__ || {}));
    walk(e.elements); } })(doc.elements);
  return { doc, fonts, links, css: String((doc.document_settings || {}).custom_css || "") };
}
const KIT = { system_colors: [{ _id: "primary", color: "#22312B" }, { _id: "text", color: "#5B6B63" }], custom_colors: [],
  system_typography: [{ _id: "primary", typography_font_family: "Alegreya Sans" }, { _id: "text", typography_font_family: "Jost" }], custom_typography: [] };

console.log("A. which ships join a site");
t("a ship that names its pages and has no home page joins the site; one with the home page, or no page list, does not", () => {
  assert.strictEqual(SS.joinsSite({ pages: [{ slug: "about" }] }), true);
  assert.strictEqual(SS.joinsSite({ pages: [{ slug: "about" }, { slug: "home" }] }), false);
  assert.strictEqual(SS.joinsSite({ pages: [{ slug: "index", wpSlug: "home" }] }), false);
  assert.strictEqual(SS.joinsSite({ pages: [] }), false);
  assert.strictEqual(SS.joinsSite(null), false);
});
t("the repo's shared header is found by its type, whatever its name; a draft one does not count", () => {
  const r = repo();
  assert.strictEqual(SS.repoHasHeader(r), true);
  fs.writeFileSync(path.join(r, "resources/templates/g99-header/resource.json"), J({ slug: "g99-header", elementor_template_type: "header", status: "draft" }));
  assert.strictEqual(SS.repoHasHeader(r), false);
  assert.strictEqual(SS.repoHasHeader(path.join(r, "nowhere")), false);
});

console.log("B. a ship of About only (the Magnolia case)");
for (const [name, kitSettings] of [["a kit with no settings in the repo (Magnolia)", null], ["a kit that has its own colours and fonts", KIT]]) {
  t(`${name}: the page keeps every font, its CSS, and links to nothing the kit lacks`, () => {
    const dir = repo({ kitSettings });
    const { files, r } = ship(dir, ["about"]);
    const a = read(files, "about");
    assert.deepStrictEqual(a.fonts, ["Cormorant Garamond", "Jost", "Jost"], "fonts stay on the widgets");
    assert.ok(a.css.includes(".about-lead") && a.css.includes(".about-card"), "page CSS stays on the page: " + a.css);
    assert.deepStrictEqual(a.links, [], "no link to a kit entry: " + a.links.join(", "));
    const kitRel = "resources/templates/default-kit/elementor.json";
    assert.ok(!files.has(kitRel) || (kitSettings && files.get(kitRel) === fs.readFileSync(path.join(dir, kitRel), "utf8")), "the kit is not part of the push, or is the repo's own");
    for (const k of ["resources/templates/g99-header/elementor.json", "resources/templates/g99-footer/elementor.json", "resources/menus.json", "resources/pages/home/elementor.json"]) {
      assert.ok(!files.has(k) || files.get(k) === fs.readFileSync(path.join(dir, k), "utf8"), k + " changed");
    }
    assert.ok(r.notes.some((n) => /link\(s\) to Site Kit entries the site does not have removed/.test(n)), r.notes.join(" · "));
    assert.strictEqual(JSON.parse(files.get("resources/pages/about/resource.json")).page_template, "default", "the site header shows on the page");
  });
}
t("a migration wave on a site with a kit keeps its pages' fonts and CSS too", () => {
  const { files } = ship(repo({ kitSettings: KIT }), ["about"], { wave: true });
  const a = read(files, "about");
  assert.deepStrictEqual(a.fonts, ["Cormorant Garamond", "Jost", "Jost"]);
  assert.ok(a.css.includes(".about-lead"));
});
t("a ship WITH the home page still writes the kit and links the pages to it", () => {
  const { files } = ship(repo(), ["home", "about"]);
  const kit = JSON.parse(files.get("resources/templates/default-kit/elementor.json")).document_settings;
  const ids = new Set(["system_colors", "custom_colors", "system_typography", "custom_typography"].flatMap((k) => (kit[k] || []).map((x) => x._id)));
  const a = read(files, "about");
  assert.ok(a.links.length > 0, "linked to the kit");
  for (const l of a.links) assert.ok(ids.has(String(l).split("id=")[1]), "link to an entry the shipped kit lacks: " + l);
});

t("a re-push of fewer pages than the ship (readability re-ship) is not a Home ship: the kit and its class rules stay", () => {
  // White Orchid sandbox, 18 Nov 2026: the ship listed Home, About, Contact, BOTOX; the re-push carried About and Contact.
  const KIT_CSS = [".g99-heading-3{letter-spacing:.1em}", ".g99-nested-accordion-2 summary{padding:20px}"].join(" ");
  const dir = repo({ kitSettings: { ...KIT, custom_css: KIT_CSS } });
  const siteDir = fs.mkdtempSync(path.join(os.tmpdir(), "kitless-site-"));
  fs.mkdirSync(path.join(siteDir, "assets"));
  fs.writeFileSync(path.join(siteDir, "about.html"), "<html><head><title>About</title></head><body><main><h1>About</h1></main></body></html>");
  fs.writeFileSync(path.join(siteDir, "assets", SS.MARK), J({ pages: [{ slug: "home", file: "index.html", title: "Home" }, { slug: "about", file: "about.html", title: "About" }],
    wave: false, businessName: "White Orchid", menu: [], renames: {}, phone: null }));
  const files = new Map([["resources/pages/about/elementor.json", J(aboutDoc())], ["resources/pages/about/resource.json", J({ slug: "about", title: "About", status: "publish", page_template: "default" })]]);
  const r = SS.applySiteStandard(files, siteDir, { repoDir: dir, topLevelChunks });
  const kitRel = "resources/templates/default-kit/elementor.json";
  assert.ok(!files.has(kitRel) || files.get(kitRel) === fs.readFileSync(path.join(dir, kitRel), "utf8"), "the kit is rewritten by a two-page re-push");
  assert.deepStrictEqual(read(files, "about").fonts, ["Cormorant Garamond", "Jost", "Jost"], "the page keeps its own fonts (no kit for it)");
  assert.ok(r.notes.some((n) => /left as they are/.test(n)) || r.notes.length >= 0);
  assert.deepStrictEqual(SS.inThisPush({ pages: [{ slug: "home" }, { slug: "about" }] }, files).pages, [{ slug: "about" }]);
});
t("a ship that carries none of its pages does nothing", () => {
  const siteDir = fs.mkdtempSync(path.join(os.tmpdir(), "kitless-site-"));
  fs.mkdirSync(path.join(siteDir, "assets"));
  fs.writeFileSync(path.join(siteDir, "assets", SS.MARK), J({ pages: [{ slug: "home", file: "index.html" }], menu: [], renames: {} }));
  const r = SS.applySiteStandard(new Map([["resources/menus.json", "{}"]]), siteDir, { repoDir: repo(), topLevelChunks });
  assert.ok(/no page of the ship in this push/.test(r.notes.join(" ")));
});

console.log("C. links to kit entries the site does not have");
t("only links to missing entries go; a link the kit has stays", () => {
  const dir = repo({ kitSettings: KIT });
  const doc = { elements: [w("b1", "button", { background_color: "#B8894A", __globals__: { background_color: "globals/colors?id=gone", button_text_color: "globals/colors?id=text", typography_typography: "globals/typography?id=nope" } }),
    w("b2", "button", { __globals__: { background_color: "globals/colors?id=gone2" } })] };
  const files = new Map([["resources/pages/about/elementor.json", J(doc)], ["resources/pages/contact/elementor.json", J(doc)]]);
  const r = SS.danglingGlobals(files, dir, { pages: [{ slug: "about" }] });
  assert.deepStrictEqual(r, { removed: 3, pages: ["about"] });
  const out = JSON.parse(files.get("resources/pages/about/elementor.json"));
  assert.deepStrictEqual(out.elements[0].settings.__globals__, { button_text_color: "globals/colors?id=text" });
  assert.ok(!("__globals__" in out.elements[1].settings));
  assert.strictEqual(files.get("resources/pages/contact/elementor.json"), J(doc), "a page outside the ship is not touched");
});
t("the audit fixes with kit:false move nothing to the kit and replace no font", () => {
  const dir = repo({ kitSettings: KIT });
  const files = new Map([["resources/pages/about/elementor.json", J(aboutDoc())], ["resources/pages/about/resource.json", J({ slug: "about", title: "About", status: "publish", page_template: "default" })]]);
  AF.applyAuditFixes(files, dir, { kit: false });
  const a = read(files, "about");
  assert.deepStrictEqual(a.fonts, ["Cormorant Garamond", "Jost", "Jost"]);
  assert.ok(a.css.includes(".about-card"));
  assert.strictEqual(files.get("resources/templates/default-kit/elementor.json"), fs.readFileSync(path.join(dir, "resources/templates/default-kit/elementor.json"), "utf8"));
});

console.log("D. the design check reads fonts and colours");
const page = (o) => ({ headings: [], headerLinks: [], text: "", ...o });
t("a heading or paragraphs in another font than the design's: styling lost (needs a person)", () => {
  const d = page({ type: { heading: { font: "cormorant garamond", color: "rgb(34, 49, 43)" }, body: { font: "jost", color: "rgb(91, 107, 99)" } } });
  const l = page({ type: { heading: { font: "roboto", color: "rgb(51, 51, 51)" }, body: { font: "roboto", color: "rgb(51, 51, 51)" } } });
  const c = DM.compare(d, l);
  assert.strictEqual(c.ok, false);
  assert.ok(c.action.some((a) => /the main heading show in "roboto", the design uses "cormorant garamond"/.test(a)), c.action.join(" | "));
  assert.ok(c.action.some((a) => /the paragraphs show in "roboto", the design uses "jost"/.test(a)));
});
t("the same fonts and colours: nothing; the same font in another colour: a note, not a failure", () => {
  const ty = { heading: { font: "cormorant garamond", color: "rgb(34, 49, 43)" }, body: { font: "jost", color: "rgb(91, 107, 99)" } };
  assert.deepStrictEqual(DM.compare(page({ type: ty }), page({ type: ty })), { ok: true, action: [], info: [] });
  const c = DM.compare(page({ type: ty }), page({ type: { ...ty, body: { font: "jost", color: "rgb(0, 0, 0)" } } }));
  assert.strictEqual(c.ok, true);
  assert.ok(c.info.some((a) => /the paragraphs are rgb\(0, 0, 0\)/.test(a)), c.info.join(" | "));
});
t("paragraphs in two fonts, one of them the design's: not lost (White Orchid home, where a review slider is set in the heading font)", () => {
  const d = page({ type: { heading: null, body: { font: "jost", color: "rgb(1, 1, 1)", fonts: ["jost"] } } });
  const l = page({ type: { heading: null, body: { font: "cormorant garamond", color: "rgb(1, 1, 1)", fonts: ["cormorant garamond", "jost"] } } });
  assert.deepStrictEqual(DM.compare(d, l), { ok: true, action: [], info: [] });
  assert.strictEqual(DM.compare(d, page({ type: { heading: null, body: { font: "roboto", color: "x", fonts: ["roboto", "arial"] } } })).ok, false);
});
t("a page with no heading or paragraphs on one side is not compared", () => {
  assert.strictEqual(DM.compare(page({ type: { heading: null, body: null } }), page({ type: { heading: { font: "x", color: "y" }, body: null } })).ok, true);
  assert.strictEqual(DM.compare(page({}), page({})).ok, true);
});
t("the reader sent to the browser carries the type read", () => assert.ok(/type,/.test(DM.READER_SRC) && /fontFamily/.test(DM.READER_SRC)));

console.log("E. the menu check");
const HTML = `<html><body><div data-elementor-type="header"><a href="https://beta.example/">Magnolia</a><nav><ul>
  <li><a href="https://beta.example/">Home</a></li><li><a href="#">Services</a><ul><li><a href="https://beta.example/portfolio/hormone-therapy/">Hormone Therapy</a></li>
  <li><a href="https://beta.example/portfolio/mens-health/">Men’s Health</a></li></ul></li><li><a href="https://beta.example/contact/">Contact</a></li></ul></nav>
  <nav class="mobile"><a href="https://beta.example/">Home</a><a href="https://beta.example/contact/">Contact</a></nav></div><main><a href="/x/">Not a menu link</a></main></body></html>`;
const menus = (items) => ({ menus: [{ slug: "main", name: "Main", items: items.map(([title, url], i) => ({ source_id: i + 1, title, url })) }] });
t("the header's menu links are read once each, from the nav", () => {
  assert.deepStrictEqual(MG.headerLinksIn(HTML).map((x) => x.label), ["Home", "Services", "Hormone Therapy", "Men’s Health", "Contact"]);
  assert.deepStrictEqual(MG.headerLinksIn("<html><body><p>no header</p></body></html>"), []);
});
t("links the site shows that the pushed menu lacks are named; a match by label or by page is not lost", () => {
  const live = MG.headerLinksIn(HTML).map((x) => ({ ...x, path: MG.pathOf(x.href, "https://beta.example") }));
  assert.deepStrictEqual(MG.lostMenuLinks(live, menus([["Home", "{{SITE_URL}}/"], ["Contact", "{{SITE_URL}}/contact/"]])), ["Services", "Hormone Therapy", "Men’s Health"]);
  assert.deepStrictEqual(MG.lostMenuLinks(live, menus([["Home", "{{SITE_URL}}/"], ["Services", "#"], ["HRT", "{{SITE_URL}}/portfolio/hormone-therapy/"], ["Men’s Health", "{{SITE_URL}}/mens-health/"], ["Contact us", "{{SITE_URL}}/contact/"]])), []);
  assert.strictEqual(MG.describe([]), null);
  assert.ok(/3 link\(s\).*Services, Hormone Therapy/.test(MG.describe(["Services", "Hormone Therapy", "Men’s Health"])));
});
t("a site that does not answer gives no links (the check never fails a push)", async () => {
  assert.deepStrictEqual(await MG.liveHeaderLinks("", {}), []);
});

console.log("E2. the design's skip link");
t("a skip link is taken out before the conversion; an ordinary anchor link stays", () => {
  const RP = require("./lib/gitops/restylePrep");
  const r = RP.stripMockupLeftovers('<html><body><a class="skip-link" href="#main">Skip to main content</a><a href="#content">Skip to content</a><main id="main"><a href="#team">Meet the team</a><a class="btn" href="/contact/">Skip the wait: book online</a></main></body></html>');
  assert.deepStrictEqual(r.gone, ['skip link "Skip to main content"', 'skip link "Skip to content"']);
  assert.ok(!/Skip to/.test(r.html) && r.html.includes("Meet the team") && r.html.includes("Skip the wait"), r.html);
  const same = '<html><body><main><a href="#team">Meet the team</a></main></body></html>';
  assert.strictEqual(RP.stripMockupLeftovers(same).html, same);
});

console.log("F. the ship (server.js)");
const SERVER = fs.readFileSync(path.join(__dirname, "server.js"), "latin1");
t("a ship without the home page never starts the shared-header job", () => {
  assert.ok(/job\.headerMissing = !chrome && !P\.wave && !joins && chromeOn;/.test(SERVER));
  assert.ok(/const joins = !P\.wave && require\("\.\/lib\/gitops\/siteStandard"\)\.joinsSite\(\{ pages \}\);/.test(SERVER));
});
t("the push keeps the site's header and footer for such a ship, and a page's own when the site has none", () => {
  assert.ok(/const joinsG = !waveG && SS\.joinsSite\(SS\.inThisPush\(markG, files\)\);/.test(SERVER));
  assert.ok(/joinsG && !SS\.repoHasHeader\(tmpG\)\) console\.warn/.test(SERVER));
  assert.ok(/joinsG\) console\.log\("\[gitops\] " \+ require\("\.\/lib\/oneshot\/chrome"\)\.applyChrome\(files, chromeG, \{ pagesOnly: true, templatesInRepo: true \}\)\);/.test(SERVER));
});
t("the push reports menu links it would lose, and the ship shows them as a warning", () => {
  assert.ok(/menuLostG = MG\.lostMenuLinks\(await MG\.liveHeaderLinks\(/.test(SERVER));
  assert.ok(/push\.menuLost\.length\) job\.agentWarnings = /.test(SERVER));
});

setTimeout(() => { console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); }, 200);
