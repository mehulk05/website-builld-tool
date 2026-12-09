// The Drip Docx build audit fixes (lib/gitops/auditFixes.js) and the contact form on a page with none
// (restylePrep.ensureContactForm). node test-audit-fixes.js
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const AF = require("./lib/gitops/auditFixes");
const RP = require("./lib/gitops/restylePrep");
const BA = require("./lib/gitops/buildAudit");

let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n      ", e.message); } }

const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const c = (id, settings, elements) => ({ id, elType: "container", settings, elements });
const page = (slug, elements, res = {}) => [
  [`resources/pages/${slug}/resource.json`, JSON.stringify({ slug, title: slug, status: "publish", page_template: "elementor_header_footer", ...res })],
  [`resources/pages/${slug}/elementor.json`, JSON.stringify({ elements })],
];
const kit = () => [
  ["resources/templates/default-kit/resource.json", JSON.stringify({ elementor_template_type: "kit", is_active_kit: true, status: "publish" })],
  ["resources/templates/default-kit/elementor.json", JSON.stringify({ document_settings: { system_typography: [{ _id: "primary", typography_font_family: "Montserrat" }, { _id: "text", typography_font_family: "Montserrat" }],
    custom_typography: [{ _id: "t1", typography_font_family: "Playfair Display", typography_font_size: { unit: "px", size: 48 } }] } })],
];
const header = () => [
  ["resources/templates/g99-header/resource.json", JSON.stringify({ wp_post_id: 990001, status: "publish" })],
  ["resources/templates/g99-header/elementor.json", JSON.stringify({ elements: [c("h0", {}, [w("h1", "nav-menu", { menu: "9001" }), w("h2", "icon-list", { icon_list: [{ text: "571-539-7006", link: { url: "tel:5715397006" } }] })])] })],
];
const site = (entries) => new Map(entries);
const doc = (files, slug) => JSON.parse(files.get(`resources/pages/${slug}/elementor.json`));
const tmpRepo = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "af-")); fs.mkdirSync(path.join(d, "resources"), { recursive: true }); fs.writeFileSync(path.join(d, "resources", "site.json"), JSON.stringify({ blogname: "Drip Docx" })); return d; };

t("#1 the mockup's studio strip above the hero goes; the mockup phone becomes the site's", () => {
  const files = site([...header(), ...page("about", [
    c("s1", { _title: "strip" }, [w("a", "text-editor", { editor: "Vienna, VA studio · Mobile IV · 703-677-1103" })]),
    c("s2", {}, [w("b", "heading", { title: "About us", header_size: "h1" }), w("c", "text-editor", { editor: "Call 703-677-1103 today." })]),
  ])]);
  AF.oneHeader(files, { phone: "5715397006" });
  const d = doc(files, "about");
  assert.strictEqual(d.elements.length, 1);
  assert.ok(/571-539-7006/.test(JSON.stringify(d)) && !/703-677-1103/.test(JSON.stringify(d)));
});

t("#1 the site's phone with the design's kept numbers: a fax line the design kept is not swapped", () => {
  const files = site([...header(), ...page("contact", [c("s2", {}, [w("b", "heading", { title: "Contact", header_size: "h1" }),
    w("c", "text-editor", { editor: "Call 952-935-9009 · Fax 952-935-1006 · old 202-280-4401" })])])]);
  AF.oneHeader(files, { phone: "9529359009", keep: ["9529359009", "9529351006"] });
  const t = JSON.stringify(doc(files, "contact"));
  assert.ok(t.includes("Fax 952-935-1006") && t.includes("old 952-935-9009") && !t.includes("202-280-4401"), t);
});

t("a menu link to a WP Portfolio item is not a dead page link; a link to a missing page still goes", () => {
  const item = (id, title, extra) => ({ source_id: id, parent_source_id: 0, title, url: "", type: "custom", object: "custom", ...extra });
  const menus = { menus: [{ slug: "main", items: [
    item(1, "Services", { url: "{{SITE_URL}}/services/", type: "post_type", object: "page", object_slug: "services" }),
    { ...item(2, "All-on-X", { url: "{{SITE_URL}}/astra-portfolio/all-on-x/", type: "post_type", object: "astra-portfolio", object_slug: "all-on-x" }), parent_source_id: 1 },
    item(3, "Gone", { url: "{{SITE_URL}}/nowhere/" }),
  ] }] };
  const files = site([...page("services", [c("s", {}, [w("h", "heading", { title: "Services", header_size: "h1" })])]), ["resources/menus.json", JSON.stringify(menus)]]);
  AF.liveLinks(files);
  const left = JSON.parse(files.get("resources/menus.json")).menus[0].items.map((i) => i.title);
  assert.deepStrictEqual(left, ["Services", "All-on-X"]);
});

t("#3 every page on the Default template with the theme title hidden", () => {
  const files = site(page("about", []));
  AF.oneTemplate(files);
  assert.strictEqual(JSON.parse(files.get("resources/pages/about/resource.json")).page_template, "default");
  assert.strictEqual(doc(files, "about").document_settings.hide_title, "yes");
});

t("#4 a Template widget to a template the site does not have is removed", () => {
  const files = site([...header(), ...page("home", [c("x", { _title: "Section: gone" }, [w("tw", "template", { template_id: "990910" })]), c("y", {}, [w("h", "heading", { title: "Hi" })])])]);
  AF.realTemplates(files);
  assert.strictEqual(doc(files, "home").elements.length, 1);
});

t("#5 #11 #17 a <style> html widget goes to Site Settings; a markup section becomes Text Editor + Image; an embed stays", () => {
  const files = site([...kit(), ...page("home", [
    c("css", { _title: "Kept sections' CSS" }, [w("st", "html", { html: "<style>.ddp{color:red}</style>" })]),
    c("ph", {}, [w("ht", "html", { html: '<div class="ddp"><h2>Philosophy</h2><p>We treat skin.</p><img src="https://x/y.jpg" alt="Drop a studio photo"></div>' })]),
    c("fm", {}, [w("emb", "html", { html: '<iframe src="https://widget-ui.growth99.com/x"></iframe>' })]),
  ])]);
  const r = AF.nativeHtml(files);
  const d = doc(files, "home");
  const types = []; JSON.stringify(d, (k, v) => { if (v && v.widgetType) types.push(v.widgetType); return v; });
  assert.deepStrictEqual(types.sort(), ["html", "image", "text-editor"]);
  assert.ok(r.css.includes(".ddp{color:red}"));
  assert.ok(!/Drop a studio/.test(JSON.stringify(d)), "placeholder alt dropped");
  assert.strictEqual(d.elements.length, 2, "the empty CSS holder is gone");
});

t("#11 an element's own CSS moves to Site Settings under its element class", () => {
  const files = site(page("home", [c("abc1234", { custom_css: "selector{gap:4px}" }, [])]));
  const r = AF.cssToKit(files);
  assert.ok(r.css.includes(".elementor-element.elementor-element-abc1234{gap:4px}"));
  assert.ok(!("custom_css" in doc(files, "home").elements[0].settings));
});

t("#7 lorem ipsum accordion items and text widgets are removed, real ones stay", () => {
  const acc = { ...w("acc", "nested-accordion", { items: [{ item_title: "Real question" }, { item_title: "Lorem ipsum dolor" }] }),
    elements: [c("i1", {}, [w("t1", "text-editor", { editor: "Real answer" })]), c("i2", {}, [w("t2", "text-editor", { editor: "Lorem ipsum dolor sit amet" })])] };
  const files = site(page("botox", [c("f", {}, [acc]), c("g", {}, [w("t3", "text-editor", { editor: "Lorem ipsum dolor sit amet" })])]));
  AF.noLorem(files);
  const s = JSON.stringify(doc(files, "botox"));
  assert.ok(!/lorem/i.test(s) && /Real answer/.test(s));
  assert.strictEqual(doc(files, "botox").elements.length, 1, "a section left empty goes");
});

t("#9 #10 kit heading font from the headings; typed families replaced by globals", () => {
  const files = site([...kit(), ...page("home", [c("a", {}, [w("h", "heading", { typography_typography: "custom", typography_font_family: "Playfair Display", typography_font_size: { unit: "px", size: 48 } }),
    w("p", "text-editor", { typography_typography: "custom", typography_font_family: "Montserrat" })])])]);
  AF.kitFonts(files, "resources/templates/default-kit/elementor.json");
  AF.globalTypography(files, "resources/templates/default-kit/elementor.json");
  const k = JSON.parse(files.get("resources/templates/default-kit/elementor.json")).document_settings;
  assert.strictEqual(k.system_typography.find((x) => x._id === "primary").typography_font_family, "Playfair Display");
  assert.strictEqual(k.h1_typography_font_family, "Playfair Display");
  const s = JSON.stringify(doc(files, "home"));
  assert.ok(!/typography_font_family/.test(s));
  assert.ok(/globals\/typography\?id=t1/.test(s) && /globals\/typography\?id=text/.test(s));
});

t("#6 #12 #14 #15 dead and # links: buttons book, other links drop, menu items to drafts go, # parents open their hub", () => {
  const files = site([...page("services", [c("a", {}, [w("b", "button", { link: { url: "#" } }), w("l", "button", { link: { url: "/botox-dysport/" } }),
    w("ed", "text-editor", { editor: '<p>See <a href="/sculptra/">Sculptra</a> and <a href="/services/">all</a>.</p>' })])]),
    ...page("skin-services", []), ...page("contact", []),
    ["resources/pages/sculptra/resource.json", JSON.stringify({ slug: "sculptra", status: "draft" })],
    ["resources/menus.json", JSON.stringify({ menus: [{ slug: "g99-main", items: [
      { source_id: 1, parent_source_id: 0, title: "Skin Treatments", url: "#", type: "custom" },
      { source_id: 2, parent_source_id: 1, title: "Sculptra", url: "{{SITE_URL}}/sculptra/", type: "custom" },
      { source_id: 3, parent_source_id: 0, title: "Hair Removal", url: "#", type: "custom" },
      { source_id: 4, parent_source_id: 3, title: "Laser", url: "{{SITE_URL}}/laser-hair-removal/", type: "custom" }] }] })]]);
  AF.liveLinks(files);
  const s = JSON.stringify(doc(files, "services"));
  assert.ok(/\{\{SITE_URL\}\}\/contact\//.test(s) && !/"url":"#"/.test(s));
  assert.ok(!/sculptra/.test(s) && /href=\\"\/services\/\\"/.test(s));
  const items = JSON.parse(files.get("resources/menus.json")).menus[0].items;
  assert.deepStrictEqual(items.map((i) => i.title), ["Skin Treatments"]);
  assert.strictEqual(items[0].url, "{{SITE_URL}}/skin-services/");
});

t("#8 an inner page's H1 reads the page excerpt, set to the same words (markup kept)", () => {
  const files = site(page("about", [c("a", {}, [w("h", "heading", { title: "About <em>us</em>", header_size: "h1" })])]));
  AF.dynamicTitles(files);
  const h = doc(files, "about").elements[0].elements[0];
  assert.ok(/name="post-excerpt"/.test(h.settings.__dynamic__.title));
  assert.strictEqual(JSON.parse(files.get("resources/pages/about/resource.json")).excerpt, "About <em>us</em>");
});

t("#16 the contact page with no form gets the Growth99 form under #book; a page with a form is left alone", () => {
  const form = { embedHtml: '<iframe src="https://widget-ui.growth99.com/assets/widgets/new-form.html?bid=X"></iframe>', formName: "Lead Capture Form", formId: 1, businessId: 10920 };
  const files = site(page("contact", [c("a", {}, [w("h", "heading", { title: "Contact", header_size: "h1" })])]));
  AF.contactForm(files, form);
  const d = doc(files, "contact");
  assert.ok(/widget-ui\.growth99\.com/.test(JSON.stringify(d)));
  assert.strictEqual(d.elements[1].settings._element_id, "book");
  const before = files.get("resources/pages/contact/elementor.json");
  AF.contactForm(files, form);
  assert.strictEqual(files.get("resources/pages/contact/elementor.json"), before, "second run adds nothing");
  const html = RP.ensureContactForm("<html><body><main><h1>Contact</h1></main><footer>f</footer></body></html>", form);
  assert.ok(html.added && /id="book"[\s\S]*widget-ui[\s\S]*<footer>/.test(html.html));
  assert.ok(!RP.ensureContactForm('<form action="/x"></form>', form).added);
});

t("#21 a page with no meta description gets one from its first real paragraph", () => {
  const long = "Botox in Vienna, VA softens lines between the brows, around the eyes and across the forehead, with natural results from our nurse injectors at Drip Docx.";
  const files = site(page("botox", [c("a", {}, [w("p", "text-editor", { editor: `<p>${long} More words here to pass the limit easily.</p>` })])]));
  AF.metaDescriptions(files);
  const d = JSON.parse(files.get("resources/pages/botox/seo.json")).fields.rank_math_description;
  assert.ok(d.length <= 160 && d.length >= 120 && d.startsWith("Botox in Vienna"));
});

t("the whole pass on a repo, then the audit measures it", () => {
  const repo = tmpRepo();
  const files = site([...kit(), ...header(), ...page("home", [c("a", {}, [w("h", "heading", { title: "Your glow", header_size: "h2", typography_typography: "custom", typography_font_family: "Playfair Display" })])]),
    ...page("contact", [c("b", {}, [w("h", "heading", { title: "Contact", header_size: "h1" }), w("p", "text-editor", { editor: "<p>Call us at the studio any day of the week to book your visit with our nurse injectors and IV team.</p>" })])])]);
  const r = AF.applyAuditFixes(files, repo, { phone: "5715397006", form: { embedHtml: '<iframe src="https://widget-ui.growth99.com/x"></iframe>' } });
  assert.ok(r.notes.length && r.warnings.some((x) => /wp-admin/.test(x)));
  for (const [k, v] of files) { fs.mkdirSync(path.dirname(path.join(repo, k)), { recursive: true }); fs.writeFileSync(path.join(repo, k), v); }
  const a = BA.audit(repo, { phone: "571-539-7006" });
  const byN = Object.fromEntries(a.rows.map((x) => [x.n, x.pass]));
  for (const n of [1, 3, 4, 5, 7, 8, 10, 11, 14, 15, 16, 21]) assert.strictEqual(byN[n], true, `audit #${n}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
