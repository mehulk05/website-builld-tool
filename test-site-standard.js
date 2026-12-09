// The team's standard build for a restyle ship (Embodied build audit, 2026-10-19):
// lib/gitops/restylePrep.js (before the conversion) and lib/gitops/siteStandard.js (in the push).
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const RP = require("./lib/gitops/restylePrep");
const SS = require("./lib/gitops/siteStandard");
const { topLevelChunks, pageSources } = require("./lib/gitops/compile");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};
const FORM = { businessId: 10919, formId: 22626, embedHtml: '<script src="https://app.growth99.com/assets/js/form-tracking.js"></script><iframe src="https://widget-ui.growth99.com/assets/widgets/new-form.html?bid=MTA5MTk=&fid=MjI2MjY="></iframe>', newsletterEmbedHtml: null };
const PAGE = `<!doctype html><html><head><title>Home</title><style>:root{--teal:#026181;--ember:#CA722A;--ink:#2C1D18;--cream:#FBF4EB;--serif:'Fraunces',serif;--sans:'Albert Sans',sans-serif;--max:1240px}
body{background:var(--cream);color:var(--ink);font-family:var(--sans)}h1,h2{font-family:var(--serif)}.btn{border-radius:999px}.btn-primary{background:var(--ember)}</style></head><body>
<header class="g99-header"><nav class="g99-main-nav" aria-label="Main"><ul class="menu"><li><a href="index.html">Home</a></li><li><a href="about.html">About Us</a></li>
<li class="has-sub"><button>Our Services</button><ul class="sub"><li class="drop-head">Our Services</li><li><a href="sex-therapy.html">Sex Therapy</a></li><li><a href="#">Dance</a></li></ul></li>
<li><a href="training-foundation.html">For Therapists</a></li></ul></nav><div class="mobile-menu" id="mobileMenu"><nav aria-label="Mobile"><a href="about.html">About Us</a></nav></div></header>
<div class="mobile-menu" id="mockupMobileMenu"><nav><a href="#how">Our Approach</a></nav></div>
<main><section class="how" id="how"><img class="how-bg" src="/_blob/ab961cb07d69e78556310bd49e8b757e" alt=""><h2>How it works</h2><a href="index.html#faq">FAQ</a></section>
<section class="contact" id="consult"><h2>Tell Us a Little</h2><form class="form" id="consultForm" novalidate><input name="name"><input name="phone"><input name="email" type="email"><textarea></textarea><button type="submit">Send</button></form></section></main>
<footer><form onsubmit="event.preventDefault()"><input type="email"><button>Subscribe</button></form><p>© 2026 Embodied Relationships Counseling Center</p></footer></body></html>`;

t("fake consultation form → the Growth99 embed, keeping its id; newsletter form with no G99 form → removed", () => {
  const r = RP.replaceFakeForms(PAGE, FORM);
  assert.deepStrictEqual(r.replaced, ["consultForm → Growth99 contact form"]);
  assert.strictEqual(r.removed.length, 1);
  // The design's card (the form's class) stays around the embed, as a block (form card rule, 17 Nov 2026).
  assert.ok(r.html.includes('<div class="g99-form-embed form" id="consultForm" data-g99-form="contact" style="display:block"><script src="https://app.growth99.com/assets/js/form-tracking.js">'), r.html);
  assert.ok(!/<form\b/.test(r.html), "no fake form left");
  assert.ok(r.html.includes("Tell Us a Little"), "the section's own words stay");
});

t("a form that posts somewhere is left alone", () => {
  const html = '<body><form action="https://example.com/subscribe" method="post"><input name="e"></form></body>';
  assert.strictEqual(RP.replaceFakeForms(html, FORM).html, html);
});

t("no Growth99 form for the client: the fake form goes, never ships", () => {
  const r = RP.replaceFakeForms(PAGE, null);
  assert.strictEqual(r.replaced.length, 0);
  assert.strictEqual(r.removed.length, 2);
  assert.ok(!/<form\b/.test(r.html));
});

t("the mockup's own mobile menu and /_blob/ images go; the header's mobile menu stays", () => {
  const r = RP.stripMockupLeftovers(PAGE);
  assert.ok(!r.html.includes("mockupMobileMenu"));
  assert.ok(r.html.includes('id="mobileMenu"'));
  assert.ok(!r.html.includes("/_blob/"));
  assert.deepStrictEqual(r.gone, ["#mockupMobileMenu", "image /_blob/ab961cb07d69e78556310bd49e8b757e"]);
});

t("menu from the header: parents without a page get '#', group labels skipped, zip names mapped", () => {
  const m = RP.menuFromHeader(PAGE, RP.linkMap([{ file: "training-foundation.html", slug: "sex-therapy" }, { file: "index.html", slug: "home" }]));
  assert.deepStrictEqual(m, [
    { label: "Home", href: "/" }, { label: "About Us", href: "/about/" },
    { label: "Our Services", href: "#", children: [{ label: "Sex Therapy", href: "/sex-therapy/" }, { label: "Dance", href: "#" }] },
    { label: "For Therapists", href: "/sex-therapy/" },
  ]);
});

t("links: a zip file name ships as its slug, index.html#x is an anchor on the home page (was /index/#x)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g99-std-"));
  fs.writeFileSync(path.join(dir, "about.html"), '<body><a href="training-foundation.html">T</a> <a href="index.html#how">H</a> <a href="contact.html">C</a></body>');
  RP.writeLinkMap(dir, RP.linkMap([{ file: "training-foundation.html", slug: "sex-therapy" }]));
  const [p] = pageSources(dir, [{ file: "about.html", slug: "about", title: "About" }]);
  assert.ok(p.html.includes('href="/sex-therapy/"'), p.html);
  assert.ok(p.html.includes('href="/#how"'));
  assert.ok(p.html.includes('href="/contact/"'));
  fs.rmSync(dir, { recursive: true, force: true });
});

const heading = (id, title, color, size) => ({ id, elType: "widget", widgetType: "heading", elements: [],
  settings: { title, title_color: color, typography_typography: "custom", typography_font_family: "Fraunces", typography_font_size: { unit: "px", size }, typography_font_weight: "400" } });
const doc = () => ({ elements: [{ id: "c1", elType: "container", settings: { background_color: "#FBF4EB" }, elements: [
  heading("h1", "Come back", "#2C1D18", 68), heading("h2", "How it works", "#026181", 48), heading("h3", "Again", "#026181", 48),
  { id: "b1", elType: "widget", widgetType: "button", elements: [], settings: { text: "Book", background_color: "#CA722A", button_text_color: "#FFFFFF" } },
  { id: "i1", elType: "widget", widgetType: "image", elements: [], settings: { image: { url: "{{SITE_URL}}/wp-content/uploads/2026/10/hero-embodied.webp", id: "" } } },
] }], document_settings: { custom_css: "@import url('https://fonts.googleapis.com/css2?family=Fraunces');\n.x{color:red}" } });

t("Site Kit from the design: system colours, fonts, background, button, width", () => {
  const kit = SS.buildKit({ htmls: [PAGE], docs: [doc()], businessName: "Embodied" });
  const s = kit.settings;
  const sys = Object.fromEntries(s.system_colors.map((c) => [c._id, c.color]));
  assert.strictEqual(sys.text, "#2C1D18");
  assert.strictEqual(sys.accent, "#CA722A");
  assert.strictEqual(sys.primary, "#026181");
  assert.ok(s.custom_colors.some((c) => c._id === "teal" && c.color === "#026181"));
  assert.deepStrictEqual(s.system_typography.map((x) => x.typography_font_family), ["Fraunces", "Fraunces", "Albert Sans", "Albert Sans"]);
  assert.strictEqual(s.body_background_color, "#FBF4EB");
  assert.strictEqual(s.button_background_color, "#CA722A");
  assert.strictEqual(s.button_border_radius.top, 999);
  assert.strictEqual(s.container_width.size, 1240);
  assert.strictEqual(s.custom_typography.length, 2, "one preset per distinct heading style");
});

t("globals: colours and typography link to the kit; same style → same preset", () => {
  const d = doc();
  const kit = SS.buildKit({ htmls: [PAGE], docs: [d] });
  const r = SS.linkGlobals(d, kit);
  const els = d.elements[0].elements;
  assert.strictEqual(els[1].settings.__globals__.title_color, "globals/colors?id=primary");
  assert.strictEqual(els[0].settings.__globals__.title_color, "globals/colors?id=text");
  assert.strictEqual(els[1].settings.__globals__.typography_typography, els[2].settings.__globals__.typography_typography);
  assert.notStrictEqual(els[0].settings.__globals__.typography_typography, els[1].settings.__globals__.typography_typography);
  assert.strictEqual(els[3].settings.__globals__.background_color, "globals/colors?id=accent");
  assert.strictEqual(d.elements[0].settings.__globals__.background_color, "globals/colors?id=cream");
  assert.ok(r.colours >= 5 && r.typos === 3);
});

t("images on our uploads get their media:<ref> id; font @import leaves the page CSS; <title> leaves html widgets", () => {
  const d = doc();
  assert.strictEqual(SS.attachMediaIds(d, { media: [{ ref: "hero-embodied", file: "hero-embodied.webp" }] }), 1);
  assert.strictEqual(d.elements[0].elements[4].settings.image.id, "media:hero-embodied");
  assert.ok(SS.stripFontImports(d));
  assert.strictEqual(d.document_settings.custom_css, ".x{color:red}");
  const h = { elements: [{ id: "w", elType: "widget", widgetType: "html", settings: { html: "<title>Home</title><meta name=x><link rel=\"icon\" href=\"a\"><link rel=\"stylesheet\" href=\"b\"><p>hi</p>" } }] };
  assert.strictEqual(SS.sanitizeHtmlWidgets(h), 1);
  assert.strictEqual(h.elements[0].settings.html, '<link rel="stylesheet" href="b"><p>hi</p>');
});

t("a video widget left empty and a hotlinked image get their uploads; html widgets too (audit #14, #28)", () => {
  const cdn = "https://embodiedrelationshipscenter.com/s/cdn/v1.0/i/m?url=x&methods=resize%2C2000";
  const d = { elements: [
    { id: "v", elType: "widget", widgetType: "video", elements: [], settings: { _title: "Training video 1 (source file assets/training-video-1.mp4 not uploaded yet)", hosted_url: { url: "", id: "" } } },
    { id: "i", elType: "widget", widgetType: "image", elements: [], settings: { image: { url: cdn, id: "" } } },
    { id: "h", elType: "widget", widgetType: "html", elements: [], settings: { html: `<img src="${cdn.replace(/&/g, "&amp;")}">` } },
  ] };
  const man = { monthPath: "2026/10", media: [{ ref: "training-video-1-er", file: "training-video-1-er.mp4", src: "assets/training-video-1.mp4" }, { ref: "couple-er", file: "couple-er.webp", src: cdn }] };
  assert.strictEqual(SS.attachMediaIds(d, man), 3);
  assert.deepStrictEqual(d.elements[0].settings.hosted_url, { url: "{{SITE_URL}}/wp-content/uploads/2026/10/training-video-1-er.mp4", id: "media:training-video-1-er", source: "library" });
  assert.strictEqual(d.elements[1].settings.image.url, "{{SITE_URL}}/wp-content/uploads/2026/10/couple-er.webp");
  assert.strictEqual(d.elements[2].settings.html, '<img src="{{SITE_URL}}/wp-content/uploads/2026/10/couple-er.webp">');
});

t("audit: tabs/FAQ/forms left in html, two H1s and '#' links are reported", () => {
  const d = { elements: [heading("a", "One", "#000", 40), { ...heading("b", "Two", "#000", 40), settings: { ...heading("b", "Two", "#000", 40).settings, header_size: "h1" } },
    { id: "w", elType: "widget", widgetType: "html", settings: { html: '<div role="tablist"><button role="tab">x</button></div><details><summary>q</summary></details>' } },
    { id: "k", elType: "widget", widgetType: "button", settings: { link: { url: "#" } } }] };
  d.elements[0].settings.header_size = "h1";
  const w = SS.auditDoc("home", d);
  assert.ok(w.includes("home: 2 H1 headings") && w.some((x) => /tabs/.test(x)) && w.some((x) => /accordion/.test(x)) && w.some((x) => /"#"/.test(x)), w.join(" | "));
});

t("header/footer finished: sticky, menu hidden below desktop + icon to the popup, dynamic year", () => {
  const files = new Map([
    ["resources/templates/g99-header/elementor.json", JSON.stringify({ elements: [{ id: "h", elType: "container", settings: { _title: "Site header" }, elements: [
      { id: "r", elType: "container", settings: {}, elements: [
        { id: "m", elType: "widget", widgetType: "nav-menu", settings: { menu: "9001" }, elements: [] },
        { id: "b", elType: "widget", widgetType: "button", settings: { text: "Contact Us" }, elements: [] }] }] }] })],
    ["resources/templates/g99-footer/elementor.json", JSON.stringify({ elements: [{ id: "f", elType: "container", settings: {}, elements: [
      { id: "c", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>© 2026 Embodied · Lafayette</p>" }, elements: [] }] }] })],
  ]);
  const r = SS.finishChrome(files, { kit: true });
  const h = JSON.parse(files.get("resources/templates/g99-header/elementor.json"));
  assert.strictEqual(h.elements[0].settings.sticky, "top");
  const row = h.elements[0].elements[0].elements;
  assert.strictEqual(row[0].settings.hide_mobile, "hidden-mobile");
  assert.strictEqual(row[1].widgetType, "icon");
  const settings = decodeURIComponent(row[1].settings.link.url).match(/settings=(.+)$/)[1];
  assert.deepStrictEqual(JSON.parse(Buffer.from(settings, "base64").toString()), { id: String(SS.POPUP.wpPostId), toggle: false });
  const f = JSON.parse(files.get("resources/templates/g99-footer/elementor.json"));
  const tag = f.elements[0].elements[0].settings.__dynamic__.editor;
  assert.ok(/name="current-date-time"/.test(tag));
  assert.deepStrictEqual(JSON.parse(decodeURIComponent(tag.match(/settings="([^"]+)"/)[1])), { date_format: "custom", custom_format: "Y", before: "© ", after: " Embodied · Lafayette" });
  assert.strictEqual(r.cta.settings.text, "Contact Us");
});

t("popup and blog templates: types, conditions, wp_post_id for the id mapper", () => {
  const pop = new Map(SS.popupTemplate({ id: "b", elType: "widget", widgetType: "button", settings: { text: "Contact" }, elements: [] }));
  const res = JSON.parse(pop.get("resources/templates/g99-mobile-menu/resource.json"));
  assert.strictEqual(res.elementor_template_type, "popup");
  assert.strictEqual(res.wp_post_id, SS.POPUP.wpPostId);
  assert.ok(pop.get("resources/templates/g99-mobile-menu/elementor.json").includes('"menu": "9001"'));
  const blog = new Map(SS.blogTemplates(new Set()));
  const types = [...blog.keys()].filter((k) => k.endsWith("resource.json")).map((k) => { const r = JSON.parse(blog.get(k)); return `${r.elementor_template_type}:${r.conditions.join(",")}`; });
  assert.deepStrictEqual(types, ["single-post:include/singular/post", "archive:include/archive", "archive:include/archive/search", "error-404:include/singular/not_found404"]);
  assert.strictEqual(new Map(SS.blogTemplates(new Set(["g99-single-post", "g99-archive", "g99-search", "g99-404"]))).size, 0, "existing templates are not replaced");
});

t("the single-post template is the house layout: 2/3 post, 1/3 search + 5 recent posts, stacked on phones", () => {
  const doc = JSON.parse(new Map(SS.blogTemplates(new Set())).get("resources/templates/g99-single-post/elementor.json"));
  const row = doc.elements[0];
  assert.strictEqual(row.settings.flex_direction, "row");
  assert.strictEqual(row.settings.flex_direction_mobile, "column", "the sidebar moves below the post on phones");
  const [main, side] = row.elements;
  assert.strictEqual(main.settings.width.size, 66); assert.strictEqual(side.settings.width.size, 30);
  assert.strictEqual(main.settings.width_mobile.size, 100); assert.strictEqual(side.settings.width_mobile.size, 100);
  assert.ok(main.isInner && side.isInner);
  const types = (c) => c.elements.map((e) => e.widgetType);
  assert.deepStrictEqual(types(main).slice(0, 4), ["post-info", "theme-post-title", "theme-post-featured-image", "theme-post-content"]);
  assert.deepStrictEqual(types(side), ["search-form", "heading", "posts"]);
  const posts = side.elements[2].settings;
  assert.strictEqual(posts.classic_posts_per_page, 5); assert.strictEqual(posts.orderby, "post_date"); assert.strictEqual(posts.order, "desc");
  assert.strictEqual(side.elements[1].settings.title, "Recent Posts");
  assert.deepStrictEqual(main.elements[0].settings.icon_list.map((x) => x.type), ["date", "terms"], "date and categories, not author/time");
});

t("a section two pages repeat becomes one saved template, placed with the Template widget", () => {
  const band = '<section class="band"><h2>Therapists, train with us</h2><p>Six weekends in Lafayette for clinicians who want embodied work.</p></section>';
  const sources = { home: `<body><main><section><h1>Home only words here today</h1></section>${band}</main></body>`, about: `<body><main><section><h1>About only words here today</h1></section>${band}</main></body>` };
  const conv = (lead) => JSON.stringify({ elements: [
    { id: "a", elType: "container", settings: {}, elements: [heading("x", lead, "#000", 40)] },
    { id: "b", elType: "container", settings: {}, elements: [heading("y", "Therapists, train with us", "#000", 40),
      { id: "z", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>Six weekends in Lafayette for clinicians who want embodied work.</p>" }, elements: [] }] }] });
  const files = new Map([["resources/pages/home/elementor.json", conv("Home only words here today")], ["resources/pages/about/elementor.json", conv("About only words here today")]]);
  const out = SS.savedSections(files, sources, { topLevelChunks });
  assert.strictEqual(out.length, 1, out.join());
  for (const s of ["home", "about"]) {
    const d = JSON.parse(files.get(`resources/pages/${s}/elementor.json`));
    assert.strictEqual(d.elements[1].elements[0].widgetType, "template");
    assert.strictEqual(d.elements[0].elements[0].settings.title.split(" ")[0], s === "home" ? "Home" : "About", "the page's own section stays");
  }
  const tpl = [...files.keys()].find((k) => /templates\/g99-section-.*\/resource\.json$/.test(k));
  const r = JSON.parse(files.get(tpl));
  assert.strictEqual(r.elementor_template_type, "container");
  assert.strictEqual(String(r.wp_post_id), JSON.parse(files.get("resources/pages/home/elementor.json")).elements[1].elements[0].settings.template_id);
});

t("saved sections never share an id with the repo's templates (Drip Docx: four sections on 990910)", () => {
  const band = '<section class="band"><h2>Therapists, train with us</h2><p>Six weekends in Lafayette for clinicians who want embodied work.</p></section>';
  const sources = { home: `<body><main>${band}</main></body>`, about: `<body><main>${band}</main></body>` };
  const conv = () => JSON.stringify({ elements: [{ id: "b", elType: "container", settings: {}, elements: [heading("y", "Therapists, train with us", "#000", 40),
    { id: "z", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>Six weekends in Lafayette for clinicians who want embodied work.</p>" }, elements: [] }] }] });
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-ids-"));
  for (const [slug, id] of [["g99-section-old111", 990910], ["g99-section-old222", 990911]]) {
    fs.mkdirSync(path.join(repoDir, "resources", "templates", slug), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "resources", "templates", slug, "resource.json"), JSON.stringify({ slug, wp_post_id: id }));
  }
  const files = new Map([["resources/pages/home/elementor.json", conv()], ["resources/pages/about/elementor.json", conv()]]);
  SS.savedSections(files, sources, { topLevelChunks, repoDir });
  const tpl = [...files.keys()].find((k) => /templates\/g99-section-.*\/resource\.json$/.test(k));
  const id = JSON.parse(files.get(tpl)).wp_post_id;
  assert.ok(![990910, 990911].includes(id), `took a used id: ${id}`);
  // The same section on the next push keeps the id it has.
  const slug = tpl.split("/")[2];
  fs.mkdirSync(path.join(repoDir, "resources", "templates", slug), { recursive: true });
  fs.writeFileSync(path.join(repoDir, "resources", "templates", slug, "resource.json"), files.get(tpl));
  const again = new Map([["resources/pages/home/elementor.json", conv()], ["resources/pages/about/elementor.json", conv()]]);
  SS.savedSections(again, sources, { topLevelChunks, repoDir });
  assert.strictEqual(JSON.parse(again.get(tpl)).wp_post_id, id);
});

t("the push hook: kit written to the repo's active kit, pages on Default with the title hidden, site title left for a person", () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "g99-std-site-"));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "g99-std-repo-"));
  fs.mkdirSync(path.join(site, "assets"), { recursive: true });
  fs.writeFileSync(path.join(site, "index.html"), PAGE);
  fs.writeFileSync(path.join(site, "assets", SS.MARK), JSON.stringify({ pages: [{ file: "index.html", slug: "home" }], businessName: "Embodied Relationships Counseling Center" }));
  fs.mkdirSync(path.join(repo, "resources", "templates", "default-kit"), { recursive: true });
  fs.writeFileSync(path.join(repo, "resources", "templates", "default-kit", "resource.json"), JSON.stringify({ elementor_template_type: "kit", is_active_kit: true }));
  fs.writeFileSync(path.join(repo, "resources", "site.json"), JSON.stringify({ blogname: "embodiedrelationshipscenter", show_on_front: "page" }));
  const files = new Map([
    ["resources/pages/home/elementor.json", JSON.stringify(doc())],
    ["resources/pages/home/resource.json", JSON.stringify({ slug: "home", page_template: "elementor_header_footer" })],
  ]);
  const r = SS.applySiteStandard(files, site, { repoDir: repo, topLevelChunks });
  assert.ok(files.has("resources/templates/default-kit/elementor.json"));
  assert.strictEqual(JSON.parse(files.get("resources/pages/home/resource.json")).page_template, "default");
  const d = JSON.parse(files.get("resources/pages/home/elementor.json"));
  assert.strictEqual(d.document_settings.hide_title, "yes");
  assert.ok(!/@import/.test(d.document_settings.custom_css));
  assert.ok(d.elements[0].elements[0].settings.__globals__.typography_typography.startsWith("globals/typography?id="));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(repo, "resources", "site.json"), "utf8")).blogname, "embodiedrelationshipscenter");
  // A deploy that renames the site is refused ("Access denied"), so a note says what to set instead.
  assert.ok(r.notes.some((n) => /set it to "Embodied Relationships Counseling Center" in WordPress/.test(n)), r.notes.join(" | "));
  assert.ok(files.has("resources/templates/g99-404/resource.json") && files.has("resources/pages/blog/resource.json"));
  assert.ok(r.notes.some((n) => /Site Kit/.test(n)), r.notes.join(" | "));
  fs.rmSync(site, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

// Magnolia / White Orchid, 9 Nov 2026: a repo with no active kit. Styles became g99-* kit classes whose rules were
// never written anywhere; the pages lost the gold button marks, breadcrumb, hours and membership styling.
// Twin Cities Periodontics, Dec 2026: the same repo shape shipped with no kit at all (Elementor's default colours).
// Now the ship adds the kit resource (the deploy adopts the site's "default-kit" post), and every class has its rule.
t("no kit resource in the repo: the kit is added, every g99-* class the page uses has its rule in it", () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "g99-std-nokit-"));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "g99-std-nokit-repo-"));
  fs.mkdirSync(path.join(site, "assets"), { recursive: true });
  fs.writeFileSync(path.join(site, "index.html"), PAGE);
  fs.writeFileSync(path.join(site, "assets", SS.MARK), JSON.stringify({ pages: [{ file: "index.html", slug: "home" }], businessName: "Magnolia" }));
  fs.mkdirSync(path.join(repo, "resources"), { recursive: true });
  fs.writeFileSync(path.join(repo, "resources", "site.json"), JSON.stringify({ blogname: "magnolia", show_on_front: "page" }));
  const d0 = doc();
  d0.elements[0].elements.push({ id: "t1", elType: "widget", widgetType: "text-editor", elements: [],
    settings: { editor: '<p><span style="display:block;white-space:nowrap">Monday – Friday</span><span style="color:#8a7d6b">8:00 am – 5:00 pm</span></p>' } });
  d0.document_settings.custom_css = ".elementor-element-b1 .elementor-button::after{content:'';width:6px;height:6px;background:#B8945A}";
  const files = new Map([
    ["resources/pages/home/elementor.json", JSON.stringify(d0)],
    ["resources/pages/home/resource.json", JSON.stringify({ slug: "home", page_template: "elementor_header_footer" })],
  ]);
  const r = SS.applySiteStandard(files, site, { repoDir: repo, topLevelChunks });
  const out = files.get("resources/pages/home/elementor.json");
  const res = JSON.parse(files.get("resources/templates/default-kit/resource.json"));
  assert.deepStrictEqual([res.slug, res.git_id, res.elementor_template_type, res.is_active_kit, res.publication_approved], ["default-kit", "template-default-kit", "kit", true, true]);
  const kitDoc = JSON.parse(files.get("resources/templates/default-kit/elementor.json")).document_settings;
  assert.ok(kitDoc.system_colors.length === 4 && kitDoc.custom_colors.length > 0, "the kit has the design's colours");
  const kitCss = kitDoc.custom_css || "";
  for (const c of new Set((out.replace(/g99-(?:sec|form-embed)\b[\w-]*/g, "").match(/g99-[a-z][\w-]*/g) || []))) assert.ok(kitCss.includes("." + c), `class ${c} has no rule in the kit`);
  assert.ok(r.notes.some((n) => /Site Kit resource added/.test(n)), r.notes.join(" | "));
  assert.ok(!r.warnings.some((w) => /Site Kit not written|No active kit/.test(w)), r.warnings.join(" | "));
  fs.rmSync(site, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

t("no _standard.json: the push hook does nothing (other flows unchanged)", () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "g99-std-none-"));
  const files = new Map([["resources/pages/home/resource.json", JSON.stringify({ page_template: "elementor_header_footer" })]]);
  assert.strictEqual(SS.applySiteStandard(files, site, { repoDir: site, topLevelChunks }), null);
  assert.strictEqual(JSON.parse(files.get("resources/pages/home/resource.json")).page_template, "elementor_header_footer");
  fs.rmSync(site, { recursive: true, force: true });
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
