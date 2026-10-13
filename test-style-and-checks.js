// TED 86154 (Aesthetic Smile Studio): "Facial Aesthetics to be next to the logo,
// in a bigger font than the rest". Three things the tool could not do or say:
//
//   1. Move a menu item (test-menus.js covers the menus.json side).
//   2. Change the header's look where it is set — Elementor's Style tab on the
//      header's own widgets — instead of a stylesheet bolted on top (::style).
//   3. Say what it found when the request does not fit the site: the header
//      menu is one widget with ONE font size for all five items, so "bigger than
//      the rest" has no setting. The editor answers "G99-CHECKED: …", nothing is
//      written, and the outcome lists it as checked, not changed.
//
// No network, no model.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const G = require("./gitops-json");
const ST = require("./gitops-style");
const R = require("./lib/ted/report");
const V = require("./lib/browser/verify");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// The real header of aestheticsmilestudio.gogroth.com (template 37), trimmed.
const HEADER = {
  schema_version: 1, elementor_version: "3.30.0", document_settings: {},
  elements: [{
    id: "f400d35", elType: "container", isInner: false,
    settings: { content_width: "full", flex_direction: "row", background_color: "#000000B0", padding: { unit: "%", top: "0", right: "3", bottom: "0", left: "3", isLinked: false } },
    elements: [
      { id: "c8078e9", elType: "widget", widgetType: "heading", elements: [],
        settings: { title: "Aesthetic Smile Studio", typography_typography: "custom", typography_font_size: { unit: "px", size: 28, sizes: [] }, title_color: "#FFFFFF", __globals__: { typography_typography: "globals/typography?id=primary" } } },
      { id: "deba7b8", elType: "widget", widgetType: "nav-menu", elements: [],
        settings: { menu: "main-menu", menu_typography_typography: "custom", menu_typography_font_family: "Arial", menu_typography_font_size: { unit: "px", size: 11.5, sizes: [] }, menu_typography_font_weight: "700", color_menu_item: "#FFFFFF", hide_mobile: "hidden-mobile", custom_css: "selector a { }" } },
      { id: "1c279d1", elType: "widget", widgetType: "button", elements: [],
        settings: { text: "Request An Appointment", link: { url: "/contact/" }, typography_font_size: { unit: "px", size: 16, sizes: [] } } },
    ],
  }],
};
const MENUS = { schema_version: 1, menus: [{ source_id: 12, slug: "main-menu", name: "Main Menu", items: [
  { source_id: 43, parent_source_id: 0, menu_order: 1, title: "Home", url: "{{SITE_URL}}/", type: "post_type", object: "page" },
  { source_id: 39, parent_source_id: 0, menu_order: 2, title: "About us", url: "{{SITE_URL}}/about-us/", type: "post_type", object: "page" },
  { source_id: 41, parent_source_id: 0, menu_order: 3, title: "Dental Services", url: "{{SITE_URL}}/dental-services/", type: "post_type", object: "page" },
  { source_id: 553, parent_source_id: 41, menu_order: 4, title: "Tooth-Colored Fillings", url: "{{SITE_URL}}/services/fillings/", type: "post_type", object: "astra-portfolio" },
  { source_id: 42, parent_source_id: 0, menu_order: 5, title: "Facial Aesthetics", url: "{{SITE_URL}}/facial-aesthetics/", type: "post_type", object: "page" },
  { source_id: 40, parent_source_id: 0, menu_order: 6, title: "Contact", url: "{{SITE_URL}}/contact/", type: "post_type", object: "page" },
] }] };

const HREL = "resources/templates/elementor-header-37/elementor.json";
function site() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "style-"));
  const put = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(obj, null, 4) + "\n"); };
  put(HREL, HEADER);
  put("resources/menus.json", MENUS);
  put("resources/site.json", { blogname: "Aesthetic Smile Studio" });
  put("resources/pages/home/elementor.json", { elements: [{ id: "aa11bb2", elType: "widget", widgetType: "heading", settings: { title: "Welcome" }, elements: [] }] });
  return dir;
}
const SREL = HREL + G.SEP + "style";
const readHeader = (dir) => JSON.parse(fs.readFileSync(path.join(dir, HREL), "utf8"));
const widget = (j, id) => {
  let hit = null;
  const walk = (els) => { for (const e of els || []) { if (e.id === id) hit = e; walk(e.elements); } };
  walk(j.elements);
  return hit;
};
// Replace one element's style object in the view, the way an editor would.
const setStyle = (view, id, fn) => {
  const re = new RegExp(`(<!--G99 ${id} style-->)([\\s\\S]*?)(<!--/G99 ${id}-->)`);
  assert.ok(re.test(view), `no style marker for ${id}`);
  return view.replace(re, (_, a, body, b) => a + JSON.stringify(fn(JSON.parse(body))) + b);
};

console.log("\n1. the ::style view");

t("shows every element's Style settings, and nothing that is words, links, pictures or custom CSS", () => {
  const v = G.readVirtual(site(), SREL);
  const nav = JSON.parse(v.match(/<!--G99 deba7b8 style-->([\s\S]*?)<!--\/G99 deba7b8-->/)[1]);
  assert.deepStrictEqual(nav.menu_typography_font_size, { unit: "px", size: 11.5, sizes: [] });
  for (const k of ["menu", "custom_css", "hide_mobile"]) assert.ok(!(k in nav), `${k} is not offered`);
  const btn = JSON.parse(v.match(/<!--G99 1c279d1 style-->([\s\S]*?)<!--\/G99 1c279d1-->/)[1]);
  assert.ok(!("text" in btn) && !("link" in btn));
});
t("the menu widget names its items and says it has ONE style for all of them", () => {
  const v = G.readVirtual(site(), SREL);
  assert.match(v, /nav-menu "Home \/ About us \/ Dental Services \/ Facial Aesthetics \/ Contact" — ONE style for every item in it \(menu "main-menu"\); there is no setting for a single item/);
});
t("a setting taken from the site's globals says so", () => {
  assert.match(G.readVirtual(site(), SREL), /uses the site's global typography_typography = typography primary/);
});
t("::style is only offered when asked for: the general file list is unchanged", () => {
  assert.deepStrictEqual(G.selectorsFor("elementor.json"), ["doc", "css"]);
});

console.log("\n2. changing a style");

t("one size changes, and only that setting", () => {
  const dir = site();
  const before = readHeader(dir);
  const r = G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "deba7b8", (s) => ({ ...s, menu_typography_font_size: { unit: "px", size: 14, sizes: [] } })));
  const after = readHeader(dir);
  assert.strictEqual(widget(after, "deba7b8").settings.menu_typography_font_size.size, 14);
  assert.deepStrictEqual(r.changedIds, ["deba7b8"]);
  assert.deepStrictEqual(r.styled, [{ id: "deba7b8", key: "menu_typography_font_size", from: { unit: "px", size: 11.5, sizes: [] }, to: { unit: "px", size: 14, sizes: [] } }]);
  const rest = (j) => { const c = JSON.parse(JSON.stringify(j)); delete widget(c, "deba7b8").settings.menu_typography_font_size; return c; };
  assert.deepStrictEqual(rest(after), rest(before), "nothing else in the file moved");
  assert.strictEqual(widget(after, "deba7b8").settings.custom_css, "selector a { }", "settings the view does not show are kept");
});
t("an unchanged legacy CSS-shaped key does not block an unrelated style edit", () => {
  const dir = site();
  const file = path.join(dir, HREL);
  const doc = readHeader(dir);
  widget(doc, "c8078e9").settings["object-fit"] = "cover";
  fs.writeFileSync(file, JSON.stringify(doc, null, 4) + "\n");
  const view = G.readVirtual(dir, SREL);
  const result = G.writeVirtual(dir, SREL, setStyle(view, "deba7b8", (s) => ({ ...s, color_menu_item: "#111111" })));
  assert.strictEqual(result.updated, 1);
  assert.strictEqual(widget(readHeader(dir), "c8078e9").settings["object-fit"], "cover");
  assert.strictEqual(widget(readHeader(dir), "deba7b8").settings.color_menu_item, "#111111");
  assert.throws(() => G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "c8078e9", (s) => ({ ...s, "object-fit": "contain" }))), /not an Elementor setting name/);
});
t("a setting left out of the object is kept, not deleted", () => {
  const dir = site();
  G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "deba7b8", () => ({ color_menu_item: "#000000" })));
  const s = widget(readHeader(dir), "deba7b8").settings;
  assert.strictEqual(s.color_menu_item, "#000000");
  assert.strictEqual(s.menu_typography_font_weight, "700");
});
t("null clears a setting", () => {
  const dir = site();
  G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "deba7b8", (s) => ({ ...s, menu_typography_font_weight: null })));
  assert.ok(!("menu_typography_font_weight" in widget(readHeader(dir), "deba7b8").settings));
});
t("a phone-only size is its own _mobile key", () => {
  const dir = site();
  G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "c8078e9", (s) => ({ ...s, typography_font_size_mobile: { unit: "px", size: 20, sizes: [] } })));
  const s = widget(readHeader(dir), "c8078e9").settings;
  assert.strictEqual(s.typography_font_size.size, 28);
  assert.strictEqual(s.typography_font_size_mobile.size, 20);
});
t("setting a key that used a site global drops the global for that key", () => {
  const dir = site();
  G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "c8078e9", (s) => ({ ...s, typography_typography: "custom", typography_font_weight: "600" })));
  const s = widget(readHeader(dir), "c8078e9").settings;
  assert.strictEqual(s.typography_font_weight, "600");
  assert.ok(s.__globals__.typography_typography, "unchanged value: the global stays");
  G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "c8078e9", (x) => ({ ...x, typography_typography: "classic" })));
  assert.ok(!widget(readHeader(dir), "c8078e9").settings.__globals__.typography_typography, "changed: the global is dropped");
});
t("custom CSS is refused here — one item of a shared-style menu is not hacked bigger", () => {
  const dir = site();
  const v = setStyle(G.readVirtual(dir, SREL), "deba7b8", (s) => ({ ...s, custom_css: "selector .menu-item-42 a { font-size: 16px }" }));
  assert.throws(() => G.writeVirtual(dir, SREL, v), /not a style setting/);
});
t("words, links and unknown elements are refused, not guessed", () => {
  const dir = site();
  assert.throws(() => G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "1c279d1", (s) => ({ ...s, text: "Book" }))), /not a style setting/);
  const bogus = G.readVirtual(dir, SREL) + '\n<!--G99 zzzzzzz style-->{"color":"#fff"}<!--/G99 zzzzzzz-->';
  assert.throws(() => G.writeVirtual(dir, SREL, bogus), /no element zzzzzzz/);
  assert.throws(() => G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "deba7b8", (s) => s).replace('"menu_typography_font_weight":"700"', '"menu_typography_font_weight":')), /not valid JSON/);
});
t("a view that comes back unchanged is refused", () => {
  const dir = site();
  assert.throws(() => G.writeVirtual(dir, SREL, G.readVirtual(dir, SREL)), /nothing changed/);
});

console.log("\n3. which files an item gets");

const PAGES = [{ path: "/", slug: "home", title: "Home", type: "page" }];
t("a header style item gets the header's Style settings, not the menu labels", () => {
  const files = S.tedItemFiles(site(), { kind: "style", pages: ["header"] }, PAGES);
  assert.ok(files.includes(SREL), files.join(", "));
  assert.ok(!files.includes("resources/menus.json::doc"), "a label is never the place for a style (TED 86154 wrote <span style> into one)");
});
t("a header menu item gets the menu and the header's Style settings", () => {
  const files = S.tedItemFiles(site(), { kind: "menu", pages: ["header"] }, PAGES);
  assert.ok(files.includes("resources/menus.json::doc") && files.includes(SREL), files.join(", "));
});
t("a page style item gets that page's ::style before its ::css", () => {
  const files = S.tedItemFiles(site(), { kind: "style", pages: ["/"] }, PAGES);
  const a = files.indexOf("resources/pages/home/elementor.json::style"), b = files.indexOf("resources/pages/home/elementor.json::css");
  assert.ok(a >= 0 && b > a, files.join(", "));
});
t("a style item is not offered the words: only the Style settings (and a page's stylesheet)", () => {
  assert.ok(!S.tedItemFiles(site(), { kind: "style", pages: ["header"] }, PAGES).some((f) => f.endsWith("::doc")));
  assert.ok(!S.tedItemFiles(site(), { kind: "style", pages: ["/"] }, PAGES).some((f) => f.endsWith("::doc")));
});
t("a text item does not get ::style", () => {
  assert.ok(!S.tedItemFiles(site(), { kind: "text", pages: ["/"] }, PAGES).some((f) => f.endsWith("::style")));
});
t("the editor's conventions describe ::style and moving a menu item", () => {
  assert.match(S.GITOPS_CONVENTIONS, /"::style" is the Elementor STYLE settings/);
  assert.match(S.GITOPS_CONVENTIONS, /MOVE an item \(move its line/);
  assert.match(S.GITOPS_CONVENTIONS, /Never use it to make one item of a "ONE style for every item" widget look different/);
});

console.log("\n4. checking the request against the site");

t("the editor's check-back line is recognised, and its finding kept", () => {
  const m = "G99-CHECKED: All five menu items share one font size (11.5px), set once on the header menu.".match(S.CHECKED_RE);
  assert.ok(m);
  assert.match(m[1], /^All five menu items/);
  assert.ok(!"<!-- G99 EDITABLE VIEW -->\n{}".match(S.CHECKED_RE), "a normal view is not a check-back");
});
t("the editor is told to check before it agrees", () => {
  assert.match(S.CHECK_FIRST, /Do not agree with a request just because it asks/);
  assert.match(S.CHECK_FIRST, /it is already the way they want it/);
  assert.match(S.CHECK_FIRST, /never to skip a change this view can make/);
});

const checklist = { items: [
  { n: 1, title: "Move Facial Aesthetics first in the header menu", kind: "menu", action: "do", pages: ["header"], result: { status: "done", how: "browser", note: "checked in the browser: the menu now reads Facial Aesthetics, Home, About us" } },
  { n: 2, title: "Make Facial Aesthetics bigger than the other menu items", kind: "style", action: "do", pages: ["header"], result: { status: "checked", note: "All five menu items share one font size (11.5px), set once on the header menu; no setting makes Facial Aesthetics alone bigger." } },
] };
t("the outcome lists a checked item on its own, with what was found, and tags a person", () => {
  const html = R.outcomeComment(checklist, { jobId: "edit-1", businessName: "Aesthetic Smile Studio", mention: { id: 2, name: "Yashwant Dharmdas" } });
  assert.match(html, /1 of 2 changes done - 1 checked and left for you/);
  assert.match(html, /Checked - not changed \(1\)/);
  assert.match(html, /share one font size \(11\.5px\)/);
  assert.match(html, /data-member-id="2"/);
  assert.ok(!/Not done \(/.test(html), "not reported as a failure");
});
t("a done style change says the setting, from and to", () => {
  const html = R.outcomeComment({ items: [{ n: 1, title: "Bigger menu", kind: "style", action: "do", pages: ["header"], result: { status: "done", how: "diff" },
    styled: [{ id: "deba7b8", key: "menu_typography_typography", from: "custom", to: "custom" }, { id: "deba7b8", key: "menu_typography_font_size", from: { unit: "px", size: 11.5 }, to: { unit: "px", size: 14 } }] }] }, { jobId: "edit-2" });
  assert.match(html, /font size 11\.5px → 14px/);
});

console.log("\n5. the browser check of a menu move");

const nav = (labels, visible = true) => labels.map((text) => ({ tag: "a", text, visible, doc: { type: "header", id: "37" } }));
const snap = (labels) => ({ views: { desktop: { elements: [...nav(labels), ...nav(labels.map((l) => l.toUpperCase()), false)] } } });
const moveItem = { n: 1, kind: "menu", title: "Move Facial Aesthetics first", quote: "Facial Aesthetics to be next to the logo", moved: ["Facial Aesthetics"],
  menuOrder: { "main-menu": ["Facial Aesthetics", "Home", "About us", "Dental Services", "Contact"] } };
t("done when the visible menu reads in the new order", () => {
  const r = V.verifyItem(moveItem, snap(["Home", "About us", "Dental Services", "Facial Aesthetics", "Contact"]), snap(["Facial Aesthetics", "Home", "About us", "Dental Services", "Contact"]));
  assert.strictEqual(r.status, "done", r.note);
  assert.match(r.note, /now reads Facial Aesthetics, Home/);
});
t("not done when the live menu is still in the old order", () => {
  const r = V.verifyItem(moveItem, null, snap(["Home", "About us", "Dental Services", "Facial Aesthetics", "Contact"]));
  assert.strictEqual(r.status, "not_done");
  assert.match(r.note, /still reads Home, About us/);
});

t("89218: an emptied HTML widget is done only when its text disappears", () => {
  const item = { kind: "text", title: "Remove HTML text from homepage", literal: "", replaces: "", ids: { changed: ["html-widget"] } };
  const shot = (text) => ({ views: { desktop: { elements: [{ id: "html-widget", ids: ["html-widget"], text, visible: true, i: 3, box: { x: 0, y: 100 }, doc: { type: "wp-page" } }] } } });
  assert.strictEqual(V.verifyItem(item, shot("...your HTML..."), shot("")).status, "done");
  assert.strictEqual(V.verifyItem(item, shot("...your HTML..."), shot("...your HTML...")).status, "not_done");
});

t("89222: a moved dropdown item is checked within its parent menu", () => {
  const item = { kind: "menu", title: "Move Meet the Team to last", quote: 'change the position of "Meet the Team" to last menu',
    moved: ["Meet the Team"], menuOrder: { "main-menu": ["About Us", "Treatments"], "main-menu::About Us": ["Beauty Collective", "Refund Policy", "Meet the Team"] } };
  const dropdown = (labels) => ({ views: { desktop: { elements: [
    ...nav(["About Us", "Treatments"]),
    ...labels.map((text) => ({ tag: "a", text, visible: false, doc: { type: "header", id: "37" }, menuParent: "About Us", menuParentVisible: true }))
  ] } } });
  const old = dropdown(["Meet the Team", "Refund Policy", "Beauty Collective"]);
  const current = dropdown(["Beauty Collective", "Refund Policy", "Meet the Team"]);
  assert.strictEqual(V.verifyItem(item, old, current).status, "done");
  assert.strictEqual(V.verifyItem(item, old, old).status, "not_done");
});

t("89222: a duplicate top-level label cannot confirm a dropdown move", () => {
  const item = { kind: "menu", title: "Move Beauty Collective first in About Us", moved: ["Beauty Collective"],
    menuOrder: { "left-menu": ["Beauty Collective", "Home"], "main-menu::About Us": ["Beauty Collective", "Refund Policy", "Meet the Team"] } };
  const shot = { views: { desktop: { elements: [
    ...nav(["Beauty Collective", "Home"]),
    ...["Refund Policy", "Beauty Collective", "Meet the Team"].map((text) => ({ tag: "a", text, visible: true, doc: { type: "header" }, menuParent: "About Us" }))
  ] } } };
  assert.strictEqual(V.verifyItem(item, null, shot).status, "not_done");
});

t("a move with no matching menu order does not search for the whole instruction as a label", () => {
  const item = { kind: "menu", quote: 'move "Meet the Team" to last menu', moved: ["Meet the Team"],
    menuOrder: { "main-menu": ["About Us", "Treatments"] } };
  assert.strictEqual(V.verifyItem(item, null, snap(["About Us", "Treatments"])).status, "unsure");
});

t("a deployed PR is described as merged in a failed report", () => {
  const html = S.editReportHtml({ draftId: "edit-test", businessName: "Beauty Co", status: "error", error: "live check failed",
    prUrl: "https://github.com/example/site/pull/1", deployedSha: "abcdef123456", steps: [], plan: {} });
  assert.match(html, /merged and deployed/);
  assert.doesNotMatch(html, /never merged/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
