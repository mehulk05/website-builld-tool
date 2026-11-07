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
function site(withKit = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "style-"));
  const put = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(obj, null, 4) + "\n"); };
  put(HREL, HEADER);
  put("resources/menus.json", MENUS);
  put("resources/site.json", { blogname: "Aesthetic Smile Studio" });
  put("resources/pages/home/elementor.json", { elements: [{ id: "aa11bb2", elType: "widget", widgetType: "heading", settings: { title: "Welcome" }, elements: [] }] });
  if (withKit) {
    put("resources/templates/default-kit/resource.json", { elementor_template_type: "kit", is_active_kit: true, title: "Default Kit" });
    put("resources/templates/default-kit/elementor.json", { document_settings: { system_typography: [{ _id: "primary", title: "Primary",
      typography_typography: "custom", typography_font_family: "Playfair Display", typography_font_size: { unit: "px", size: 28, sizes: [] }, typography_font_weight: "400" }] }, elements: [] });
  }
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
  assert.match(G.readVirtual(site(), SREL), /uses the site's global typography_typography = the "Primary" text style \(Playfair Display, 28px, 400\)/);
  assert.match(G.readVirtual(site(false), SREL), /uses the site's global typography_typography = typography primary/, "without a kit: the reference as before");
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
  // object-fit / object-position ARE Elementor image settings (Gig Harbor TED 95343): changed, not refused.
  G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "c8078e9", (s) => ({ ...s, "object-fit": "contain" })));
  assert.strictEqual(widget(readHeader(dir), "c8078e9").settings["object-fit"], "contain");
  // A CSS name Elementor does not use is still refused.
  assert.throws(() => G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "c8078e9", (s) => ({ ...s, "font-size": "20px" }))), /not an Elementor setting name/);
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
t("values a site global overrides are not shown, and the full view echoed back changes nothing", () => {
  const dir = site();
  const v = G.readVirtual(dir, SREL);
  const head = JSON.parse(v.match(/<!--G99 c8078e9 style-->([\s\S]*?)<!--\/G99 c8078e9-->/)[1]);
  assert.ok(!("typography_font_size" in head) && !("typography_typography" in head), "the 28px under the Primary text style is not what shows");
  assert.strictEqual(head.title_color, "#FFFFFF");
  assert.throws(() => G.writeVirtual(dir, SREL, v), /every style came back as it was/);
});
t("a weight on an element on a site text style no longer lands under the global, where Elementor ignored it", () => {
  // Was: weight 600 written, the global kept — so the page did not change at all.
  const dir = site(false);
  assert.throws(() => G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "c8078e9", (s) => ({ ...s, typography_font_weight: "600" }))),
    /takes its text style from the site's "primary" setting/);
  assert.strictEqual(widget(readHeader(dir), "c8078e9").settings.typography_font_weight, undefined, "nothing half-written");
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
t("the outcome puts a checked item under clarification, with what was found, and tags the creator", () => {
  const html = R.outcomeComment(checklist, { creator: { id: 2, name: "Yashwant Dharmdas" } });
  assert.match(html, /Completed: 1<br>Needs clarification: 1<\/p>/);
  assert.match(html, /Needs clarification<\/strong> <span data-member-id="2".*share one font size \(11\.5px\)/);
  assert.ok(!/Out of my capability/.test(html), "not reported as a failure");
});
t("a done style change says the setting, from and to", () => {
  const html = R.outcomeComment({ items: [{ n: 1, title: "Bigger menu", kind: "style", action: "do", pages: ["header"], result: { status: "done", how: "diff" },
    styled: [{ id: "deba7b8", key: "menu_typography_typography", from: "custom", to: "custom" }, { id: "deba7b8", key: "menu_typography_font_size", from: { unit: "px", size: 11.5 }, to: { unit: "px", size: 14 } }] }] }, { jobId: "edit-2" });
  assert.match(html, /font size 11\.5px → 14px/);
});
t("a style change records the element's own words; a menu has none", () => {
  const dir = site();
  const r = G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "c8078e9", (s) => ({ ...s, typography_font_weight: "700" })));
  assert.deepStrictEqual(r.styled.filter((x) => !/_typography$/.test(x.key)), [{ id: "c8078e9", key: "typography_font_weight", from: "400", to: "700", text: "Aesthetic Smile Studio" }]);
  const m = G.writeVirtual(dir, SREL, setStyle(G.readVirtual(dir, SREL), "deba7b8", (s) => ({ ...s, menu_typography_font_size: { unit: "px", size: 14, sizes: [] } })));
  assert.ok(!("text" in m.styled[0]), "no words on a nav menu");
});
t("the same style change on three headings is said once, in plain words, with each heading (Beauty Co follow-up, 15 Oct)", () => {
  const bold = (id, text) => ({ id, key: "typography_font_weight", from: null, to: "700", text });
  const html = R.outcomeComment({ items: [{ n: 1, title: "Bold the three plan names", kind: "style", action: "do", pages: ["/membership-plans-2/"], result: { status: "done", how: "diff" },
    styled: [bold("ab792c2", "Basic - $99 per month"), bold("ec69efd", "Advanced - $179 per month"), bold("dfda2db", "Pro - $299 per month")] }] }, { jobId: "edit-3" });
  assert.match(html, /now bold \(was the site's default\): &quot;Basic - \$99 per month&quot;, &quot;Advanced - \$179 per month&quot;, &quot;Pro - \$299 per month&quot;/);
  assert.ok(!/not set/.test(html) && !/→ 700/.test(html), "no 'not set → 700'");
  const back = R.outcomeComment({ items: [{ n: 1, title: "Normal weight", kind: "style", action: "do", pages: ["/"], result: { status: "done", how: "diff" },
    styled: [{ id: "a", key: "typography_font_weight", from: "700", to: "400" }, { id: "b", key: "title_color", from: "#fff", to: null }] }] }, { jobId: "edit-4" });
  assert.match(back, /font weight bold → normal/);
  assert.match(back, /title color back to the site's default \(was #fff\)/);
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
t("a moved submenu does not hide a correct top-level menu swap", () => {
  const item = { kind: "menu", quote: 'Swap the menu items "Treatments" and "About Us"',
    moved: ["About Us", "Beauty Collective", "Refund Policy", "Blogs"],
    menuOrder: {
      "left-menu": ["Home", "Treatments", "About Us", "Beauty Collective", "Blogs"],
      "main-menu": ["About Us", "Treatments", "Gift Cards", "Shop", "Reviews", "Contact Us"],
      "right-menu": ["Self Assessment", "Reviews", "Contact Us"],
    } };
  const before = snap(["Treatments", "About Us", "Gift Cards", "Shop", "Reviews", "Contact Us"]);
  const after = snap(["About Us", "Treatments", "Gift Cards", "Shop", "Reviews", "Contact Us"]);
  const r = V.verifyItem(item, before, after);
  assert.strictEqual(r.status, "done", r.note);
  assert.match(r.note, /menu now reads About Us, Treatments/);
  const old = V.verifyItem(item, before, before);
  assert.strictEqual(old.status, "not_done", old.note);
  assert.match(old.note, /still reads Treatments, About Us/);
});
t("not done when the live menu is still in the old order", () => {
  const r = V.verifyItem(moveItem, null, snap(["Home", "About us", "Dental Services", "Facial Aesthetics", "Contact"]));
  assert.strictEqual(r.status, "not_done");
  assert.match(r.note, /still reads Home, About us/);
});

// TED 92837 (Beauty Co, 28 Oct): five homepage style items, none done. The
// editor had to send the whole ::style view back; a homepage's view is longer
// than a reply, so it was cut off before the changed element and "every style
// came back as it was". Only changed markers come back now. Two more gaps sat
// behind it: a value written over a site global that already held the same
// stale value, and one value of a site text style ("make it bold") with the
// style's own values not visible.
console.log("\n6. style changes from the 28 Oct test (TED 92837)");

const KIT_REL = "resources/templates/default-kit/";
const KIT = { document_settings: {
  system_colors: [{ _id: "primary", title: "Primary", color: "#7A7A7A" }],
  system_typography: [{ _id: "secondary", title: "Secondary", typography_typography: "custom", typography_font_family: "Jost",
    typography_font_size: { unit: "px", size: 24, sizes: [] }, typography_font_weight: "400", typography_line_height: { unit: "em", size: 1.2, sizes: [] } }],
}, elements: [] };
// A homepage the size of a real one: 400 headings, the two under test last.
function bigHome(withKit = true) {
  const dir = site();
  const put = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(obj, null, 4) + "\n"); };
  const filler = Array.from({ length: 400 }, (_, i) => ({ id: `f${String(i).padStart(6, "0")}`, elType: "widget", widgetType: "heading", elements: [],
    settings: { title: `Filler ${i}`, title_color: "#333333", typography_typography: "custom", typography_font_size: { unit: "px", size: 18, sizes: [] }, _margin: { unit: "px", top: "0", right: "0", bottom: "10", left: "0", isLinked: false } } }));
  put("resources/pages/home/elementor.json", { elements: [{ id: "sec0001", elType: "container", settings: {}, elements: [...filler,
    { id: "team001", elType: "widget", widgetType: "heading", elements: [], settings: { title: "Meet the Team", title_color: "#000000", __globals__: { title_color: "globals/colors?id=primary" } } },
    { id: "arr0001", elType: "widget", widgetType: "heading", elements: [], settings: { title: "new arrivals", __globals__: { typography_typography: "globals/typography?id=secondary" } } },
    { id: "app0001", elType: "widget", widgetType: "heading", elements: [], settings: { title: "Our Approach", __globals__: { typography_typography: "globals/typography?id=secondary" } } },
  ] }] });
  if (withKit) {
    put(KIT_REL + "resource.json", { elementor_template_type: "kit", is_active_kit: true, title: "Default Kit" });
    put(KIT_REL + "elementor.json", KIT);
  }
  return dir;
}
const HOME_REL = "resources/pages/home/elementor.json";
const HOME = HOME_REL + G.SEP + "style";
const readHome = (dir) => JSON.parse(fs.readFileSync(path.join(dir, HOME_REL), "utf8"));
const only = (id, obj) => `<!--G99 ${id} style-->${JSON.stringify(obj)}<!--/G99 ${id}-->`;

t("the view of a big homepage is far longer than a reply, so only changed markers are asked for", () => {
  const v = G.readVirtual(bigHome(), HOME);
  assert.ok(v.length > 64000, `view is ${v.length} chars — longer than a 16k-token reply`);
  assert.match(v, /SEND BACK ONLY THE ELEMENTS YOU CHANGE/);
});
t("one changed marker, at the end of a 400-element page, is applied and nothing else moves", () => {
  const dir = bigHome();
  const before = readHome(dir);
  const r = G.writeVirtual(dir, HOME, only("arr0001", { typography_font_size: { unit: "px", size: 30, sizes: [] } }));
  assert.deepStrictEqual(r.changedIds, ["arr0001"]);
  const after = readHome(dir);
  const rest = (j) => { const c = JSON.parse(JSON.stringify(j)); c.elements[0].elements = c.elements[0].elements.filter((e) => e.id !== "arr0001"); return c; };
  assert.deepStrictEqual(rest(after), rest(before), "the other 402 elements are untouched");
});
t("the same colour written over a site global is a change: the global comes off", () => {
  const dir = bigHome();
  const r = G.writeVirtual(dir, HOME, only("team001", { title_color: "#000000" }));
  assert.strictEqual(r.updated, 1, "not 'every style came back as it was'");
  const s = widget(readHome(dir), "team001").settings;
  assert.strictEqual(s.title_color, "#000000");
  assert.ok(!s.__globals__.title_color, "the global grey no longer wins");
});
t("the view names a global colour and text style with their values", () => {
  const v = G.readVirtual(bigHome(), HOME);
  assert.match(v, /title_color = the "Primary" colour #7A7A7A/);
  assert.match(v, /typography_typography = the "Secondary" text style \(Jost, 24px, 400, line height 1\.2em\)/);
});
t("bold on one heading of a site text style keeps its font and size, and leaves the others on the style", () => {
  const dir = bigHome();
  const r = G.writeVirtual(dir, HOME, only("arr0001", { typography_font_weight: "700" }));
  const s = widget(readHome(dir), "arr0001").settings;
  assert.strictEqual(s.typography_typography, "custom");
  assert.strictEqual(s.typography_font_family, "Jost");
  assert.deepStrictEqual(s.typography_font_size, { unit: "px", size: 24, sizes: [] });
  assert.deepStrictEqual(s.typography_line_height, { unit: "em", size: 1.2, sizes: [] });
  assert.strictEqual(s.typography_font_weight, "700");
  assert.ok(!s.__globals__.typography_typography, "off the shared text style");
  assert.strictEqual(widget(readHome(dir), "app0001").settings.__globals__.typography_typography, "globals/typography?id=secondary", "Our Approach is not touched");
  assert.ok(r.styled.some((x) => x.key === "typography_font_weight" && x.to === "700"));
});
t("a size given for phones only keeps the text style for the rest", () => {
  const dir = bigHome();
  G.writeVirtual(dir, HOME, only("arr0001", { typography_font_size_mobile: { unit: "px", size: 20, sizes: [] } }));
  const s = widget(readHome(dir), "arr0001").settings;
  assert.deepStrictEqual(s.typography_font_size, { unit: "px", size: 24, sizes: [] });
  assert.deepStrictEqual(s.typography_font_size_mobile, { unit: "px", size: 20, sizes: [] });
});
t("without the site's kit, a text-style change says why instead of silently losing the font", () => {
  const dir = bigHome(false);
  assert.throws(() => G.writeVirtual(dir, HOME, only("arr0001", { typography_font_weight: "700" })), /takes its text style from the site's "secondary" setting/);
});
t("an element left exactly as it is still reads as nothing changed", () => {
  const dir = bigHome();
  assert.throws(() => G.writeVirtual(dir, HOME, only("f000001", { title_color: "#333333" })), /every style came back as it was/);
});

// TED 92866 (Beauty Co, 28 Oct): the "Meet the Team" photos were swapped, but that
// section is set to hide on mobile. The browser never loads a lazy picture there,
// so the check said "the picture does not load on mobile" and stopped the run.
console.log("\n7. a picture in a section hidden on a screen (TED 92866)");

const teamView = (file, { hidden = false, loaded = true } = {}) => ({ elements: [
  { i: 0, tag: "div", id: "sec-team", ids: ["sec-team"], kind: "container", visible: !hidden, fold: "", style: { display: hidden ? "none" : "flex" }, box: { x: 0, y: 900, w: 400, h: hidden ? 0 : 500 } },
  { i: 1, tag: "div", id: "img-team", ids: ["img-team", "sec-team"], kind: "widget", visible: !hidden && loaded, fold: "", style: { display: "block" }, box: { x: 0, y: 900, w: 400, h: 0 } },
  { i: 2, tag: "img", id: "img-team", ids: ["img-team", "sec-team"], kind: "", visible: !hidden && loaded, fold: "", style: { display: "inline" },
    img: { src: `/wp-content/uploads/${file}`, current: hidden ? "" : `/wp-content/uploads/${file}`, loaded: !hidden && loaded }, box: { x: 0, y: 900, w: 0, h: 0 } },
] });
const swapItem = { n: 2, kind: "image-swap", title: "Swap Our Philosophy and Meet the Team photos", imaged: [{ to: "philosophy-photo.webp" }], ids: { changed: ["img-team"] } };
t("a picture not loaded on a screen where its section is hidden is not 'broken'", () => {
  const before = { views: { desktop: teamView("team-photo.webp"), mobile: teamView("team-photo.webp", { hidden: true }) } };
  const after = { views: { desktop: teamView("philosophy-photo.webp"), mobile: teamView("philosophy-photo.webp", { hidden: true }) } };
  const r = V.verifyItem(swapItem, before, after);
  assert.strictEqual(r.status, "done", r.note);
});
t("a picture that really fails to load on a screen it shows on is still caught", () => {
  const after = { views: { desktop: teamView("philosophy-photo.webp", { loaded: false }), mobile: teamView("philosophy-photo.webp", { hidden: true }) } };
  const r = V.verifyItem(swapItem, after, after);
  assert.strictEqual(r.status, "not_done");
  assert.match(r.note, /does not load on desktop/);
});

// "Put the two gift cards side by side" (Gig Harbor, TED 75578), "remove the
// auto-scrolling, arrows only" (Optimize, TED 74021): settings of what is already
// on the page. The browser check compared colours and fonts only, so a row that
// became side by side read as "looks the same as before".
console.log("\n8. layout and behaviour settings");

const cards = (side) => ({ elements: [
  { i: 0, tag: "div", id: "gc-row", ids: ["gc-row"], kind: "container", visible: true, fold: "", style: { color: "", background: "", fontSize: "16px", fontWeight: "400", fontFamily: "Jost", textAlign: "left", display: "flex" }, box: { x: 0, y: 500, w: 1200, h: side ? 400 : 800 } },
  { i: 1, tag: "div", id: "gc-a", ids: ["gc-a", "gc-row"], kind: "widget", visible: true, fold: "", style: { display: "block" }, box: { x: 0, y: 500, w: side ? 600 : 1200, h: 400 } },
  { i: 2, tag: "div", id: "gc-b", ids: ["gc-b", "gc-row"], kind: "widget", visible: true, fold: "", style: { display: "block" }, box: { x: side ? 600 : 0, y: side ? 500 : 900, w: side ? 600 : 1200, h: 400 } },
] });
const sideItem = { n: 1, kind: "style", title: "Put the two gift cards side by side", instruction: "Show the two gift card options side by side instead of stacked", ids: { changed: ["gc-row"] }, styled: [{ id: "gc-row", key: "flex_direction", from: "column", to: "row" }] };
t("side by side is done when the cards now sit next to each other", () => {
  const r = V.verifyItem(sideItem, { views: { desktop: cards(false) } }, { views: { desktop: cards(true) } });
  assert.strictEqual(r.status, "done", r.note);
});
t("and not done when they still stack", () => {
  const r = V.verifyItem(sideItem, { views: { desktop: cards(false) } }, { views: { desktop: cards(false) } });
  assert.strictEqual(r.status, "not_done");
});
t("autoplay off is not judged from a still page", () => {
  const item = { ...sideItem, title: "Remove the auto-scrolling", styled: [{ id: "gc-row", key: "autoplay", from: "yes", to: "no" }] };
  const r = V.verifyItem(item, { views: { desktop: cards(false) } }, { views: { desktop: cards(false) } });
  assert.strictEqual(r.status, "unsure");
});
// TED 93956 (Beauty Co retest, 30 Oct): "add 40px more space above the Client
// Testimonials heading" was checked against the heading's FONT size ("16px on
// tablet, not 40px"), and the false "not done" stopped a run whose three other
// style changes were made.
const testimonials = (gap) => ({ elements: [
  { i: 0, tag: "div", id: "sec-t", ids: ["sec-t"], kind: "container", visible: true, fold: "", style: { display: "flex" }, box: { x: 0, y: 2000, w: 1200, h: 600 + gap } },
  { i: 1, tag: "div", id: "h-t", ids: ["h-t", "sec-t"], kind: "widget", visible: true, fold: "", style: { color: "#222", background: "", fontSize: "16px", fontWeight: "400", fontFamily: "Jost", textAlign: "center", display: "block" }, box: { x: 0, y: 2000 + 20 + gap, w: 1200, h: 30 } },
] });
const gapItem = { n: 3, kind: "style", title: "Add 40px more space above 'Client Testimonials' heading", instruction: "Add 40px more space above the Client Testimonials heading", ids: { changed: ["h-t"] }, styled: [{ id: "h-t", key: "_margin", from: null, to: { unit: "px", top: "40", right: "0", bottom: "0", left: "0", isLinked: false } }] };
t("40px more space above a heading is not read as a 40px font size", () => {
  const r = V.verifyItem(gapItem, { views: { desktop: testimonials(0), tablet: testimonials(0) } }, { views: { desktop: testimonials(40), tablet: testimonials(40) } });
  assert.strictEqual(r.status, "done", r.note);
});
t("and is not done when the heading sits where it did", () => {
  const r = V.verifyItem(gapItem, { views: { desktop: testimonials(0) } }, { views: { desktop: testimonials(0) } });
  assert.strictEqual(r.status, "not_done");
});
t("a text size is still checked as a size", () => {
  const item = { ...gapItem, title: "Set the button text to 18px", instruction: "Make the button text 18px", styled: [{ id: "h-t", key: "typography_font_size", from: null, to: { unit: "px", size: 18, sizes: [] } }] };
  const r = V.verifyItem(item, { views: { desktop: testimonials(0) } }, { views: { desktop: testimonials(0) } });
  assert.strictEqual(r.status, "not_done");
  assert.match(r.note, /16px on desktop, not 18px/);
});
t("a margin change is said in sides and pixels, not 'margin set → set' (TED 94697)", () => {
  const m = (top) => ({ unit: "px", top: String(top), right: "0", bottom: "0", left: "0", isLinked: false });
  const html = R.outcomeComment({ items: [{ n: 1, title: "Add 30px more space above 'Our Gallery' heading", kind: "style", action: "do", pages: ["/"], result: { status: "done", how: "diff" },
    styled: [{ id: "g1", key: "_margin", from: m(40), to: m(70), text: "Our Gallery" }] }] }, { jobId: "edit-9" });
  assert.match(html, /margin top 40px → top 70px: &quot;Our Gallery&quot;/);
  assert.ok(!/set → set/.test(html));
});
// Gig Harbor TED 95343 (6 Nov): "can we make the photo a little longer?" - taller
// is checked as taller, not just as "something about it changed".
const photo = (h) => ({ elements: [
  { i: 0, tag: "div", id: "sec-b", ids: ["sec-b"], kind: "container", visible: true, fold: "", style: { display: "flex" }, box: { x: 0, y: 1000, w: 1200, h: Math.max(h, 400) } },
  { i: 1, tag: "div", id: "img-b", ids: ["img-b", "sec-b"], kind: "widget", visible: true, fold: "", style: { color: "", background: "", fontSize: "16px", fontWeight: "400", fontFamily: "Jost", textAlign: "left", display: "block" }, box: { x: 0, y: 1000, w: 600, h } },
] });
const tallItem = { n: 5, kind: "style", title: "Make Before Your Appointment photo taller", instruction: "Make the photo next to Before Your Appointment taller", ids: { changed: ["img-b"] }, styled: [{ id: "img-b", key: "height", from: null, to: { unit: "px", size: 640 } }] };
t("a photo made taller is done when it is taller", () => {
  const r = V.verifyItem(tallItem, { views: { desktop: photo(480) } }, { views: { desktop: photo(640) } });
  assert.strictEqual(r.status, "done", r.note);
  assert.match(r.note, /480px to 640px/);
});
t("and not done when it got shorter instead", () => {
  const r = V.verifyItem(tallItem, { views: { desktop: photo(480) } }, { views: { desktop: photo(400) } });
  assert.strictEqual(r.status, "not_done");
  assert.match(r.note, /not taller: 480px before, 400px now/);
});
t("a switch is said as on or off, never left blank (TED 94709)", () => {
  const html = R.outcomeComment({ items: [{ n: 1, title: "Stop the testimonials carousel from auto-scrolling", kind: "style", action: "do", pages: ["/"], result: { status: "done", how: "diff" },
    styled: [{ id: "c1", key: "autoplay", from: null, to: "" }, { id: "c1", key: "arrows", from: null, to: "yes" }] }] }, { jobId: "edit-10" });
  assert.match(html, /autoplay set to off/);
  assert.match(html, /arrows set to on/);
  assert.ok(!/set to \(/.test(html));
});
t("the view tells the editor where these settings are", () => {
  assert.match(G.readVirtual(site(), SREL), /flex_direction \(row = side by side, column =/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
