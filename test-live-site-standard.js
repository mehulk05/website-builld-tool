// The second round of the Embodied build audit fixes (2026-10-20): live-site URLs and menu, links that keep
// their meaning, the design's logo + site icon, the bottom bar in the footer template, inline styles and page
// CSS moved to where Elementor keeps them, every colour/typography group on globals, media de-duplication.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const LU = require("./lib/gitops/liveUrls");
const RP = require("./lib/gitops/restylePrep");
const POL = require("./lib/gitops/elementorPolish");
const SS = require("./lib/gitops/siteStandard");
const SP = require("./lib/site-plan");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

// Embodied's live menu (embodiedrelationshipscenter.com, 2026-10-20), as parseMenu reads it.
const LIVE_HOME = `<header><ul id="menu-main" class="menu">
<li><a href="/">Home</a></li><li><a href="/our-team">Our Team</a></li>
<li><a href="/our-services">Our Services</a><ul class="sub-menu"><li><a href="/concentric-sex-therapy">Concentric Sex Therapy</a></li><li><a href="/relationship-therapy">Relationship Therapy</a></li></ul></li>
<li><a href="/workshops">Workshops</a><ul class="sub-menu"><li><a href="/therapist-training">Therapist Training</a></li><li><a href="/embodied-intimacy-master-class">Embodied Intimacy Master Class</a></li></ul></li>
<li><a href="/contact-us">Contact Us</a></li></ul></header>
<main><a href="/relationship-therapy">Couples Counseling</a> <a href="/concentric-sex-therapy">Sex Therapy</a></main>`;
const words = (s, n) => Array.from({ length: n }, () => s).join(" ");
const live = {
  origin: "https://client.example", menu: SP.parseMenu(LIVE_HOME, "header"), links: LU.homeLinks(LIVE_HOME, "https://client.example"),
  pages: [
    { path: "/our-team/", label: "Our Team", tokens: (words("clinician supervisor melissa anna", 20)).split(" ") },
    { path: "/our-services/", label: "Our Services", tokens: (words("services couples individual", 20)).split(" ") },
    { path: "/therapist-training/", label: "Therapist Training", tokens: (words("training therapists somatic curriculum continuing education", 30)).split(" ") },
    { path: "/embodied-intimacy-master-class/", label: "Embodied Intimacy Master Class", tokens: (words("master class couples intimacy workshop", 30)).split(" ") },
    { path: "/concentric-sex-therapy/", label: "Concentric Sex Therapy", tokens: (words("concentric sex therapy desire", 20)).split(" ") },
    { path: "/contact-us/", label: "Contact Us", tokens: (words("phone address directions hours", 10)).split(" ") },
  ],
};
const page = (slug, title, body) => ({ slug, title, html: `<body><main><h1>${title}</h1><p>${body}</p></main></body>` });

t("page → live URL: by its title, else clearly by its words; ambiguous pages keep their URL", () => {
  const r = LU.mapPagesToLive([
    page("home", "Home", "x"), page("services", "Our Services", "services we offer"), page("contact", "Contact Us", "call us"),
    page("sex-therapy", "Somatic", words("training therapists somatic curriculum continuing education", 25)),
    page("couples-counseling", "Master Classes", words("master class couples intimacy workshop", 25)),
    page("about", "About", "a little of everything clinician training couples"),
  ], live);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(r.map).map(([k, v]) => [k, `${v.path} ${v.keepsMeaning ? "follows" : "new"}`])), {
    services: "/our-services/ follows", contact: "/contact-us/ follows", "sex-therapy": "/therapist-training/ new", "couples-counseling": "/embodied-intimacy-master-class/ new" });
  assert.ok(r.notes.some((n) => /^about: no clear live page/.test(n)), r.notes.join(" | "));
});

t("the beta menu is the live menu with its own URLs (no '#')", () => {
  const m = LU.betaMenu(live);
  assert.deepStrictEqual(m.map((i) => `${i.label}=${i.href}`), ["Home=/", "Our Team=/our-team/", "Our Services=/our-services/", "Workshops=/workshops/", "Contact Us=/contact-us/"]);
  assert.strictEqual(m[3].children[0].href, "/therapist-training/");
});

t("links: zip names follow their page, a renamed-by-name page takes its links, a slug with new content keeps its meaning", () => {
  const renames = { services: { slug: "our-services", keepsMeaning: true }, "sex-therapy": { slug: "therapist-training", keepsMeaning: false } };
  const map = RP.linkMap([{ file: "training-foundation.html", slug: "sex-therapy" }], renames);
  const betaPaths = new Set(["/", "/our-services/", "/therapist-training/", "/about/"]);
  const html = `<body><a href="training-foundation.html">Train</a><a href="services.html#a">All</a><a href="sex-therapy.html">Sex Therapy</a>
    <a href="couples-counseling.html">Couples Counseling</a><a href="emdr.html">EMDR</a><a href="index.html#how">How</a>
    <div class="card"><h3>Sex Therapy</h3><a href="sex-therapy.html">Learn more</a></div><a href="tel:+1">Call</a><a href="#top">Top</a></body>`;
  const r = RP.resolveLinks(html, { map, betaPaths, liveLinks: live.links, sameThing: SP.sameThing });
  const hrefs = [...r.html.matchAll(/href="([^"]*)"[^>]*>([^<]*)/g)].map((m) => `${m[2]}=${m[1]}`);
  assert.deepStrictEqual(hrefs, ["Train=/therapist-training/", "All=/our-services/#a", "Sex Therapy=/concentric-sex-therapy/", "Couples Counseling=/relationship-therapy/",
    "EMDR=/emdr/", "How=/#how", "Learn more=/concentric-sex-therapy/", "Call=tel:+1", "Top=#top"]);
});

t("the design's logo replaces a text brand in the header and footer; the bottom bar leaves every page", () => {
  const html = `<html><head><style>.sticky-cta{display:none;position:fixed}@media (max-width:760px){.sticky-cta{display:block}}</style></head><body>
    <header><a class="brand" href="/"><span class="mark">ER</span><span>Embodied</span></a></header><main><img src="a.jpg"><h2>Our team</h2></main>
    <footer><div class="foot-brand"><div class="g99-foot-name">Embodied Relationships Counseling Center</div></div></footer>
    <div class="sticky-cta"><div class="in"><a class="btn btn-ghost" href="tel:+1">Call</a><a class="btn btn-primary" href="contact.html#consult">Request a Consultation</a></div></div></body></html>`;
  const a = RP.useDesignLogo(html, { logo: "assets/logo.png", logoLight: "assets/logo-light.png", alt: "Embodied Relationships Counseling Center" });
  assert.ok(a.header && a.footer);
  assert.ok(/<header>[\s\S]*<img class="logo" src="assets\/logo.png"/.test(a.html) && /<footer>[\s\S]*src="assets\/logo-light.png"/.test(a.html));
  const b = RP.takeStickyBar(a.html);
  assert.deepStrictEqual(b.bar, { buttons: [{ label: "Call", href: "tel:+1", primary: false }, { label: "Request a Consultation", href: "contact.html#consult", primary: true }], desktop: false, mobileOnly: true });
  assert.ok(!/sticky-cta"/.test(b.html));
  const c = RP.fillAltText(b.html);
  assert.strictEqual(c.n, 1);
  assert.ok(/<img src="a.jpg" alt="Our team">/.test(c.html));
});

t("site icon: the logo's symbol, square, 512px", async () => {
  const f = "generated/design-packages/ted-9/assets/logo.png";
  if (!fs.existsSync(f)) return console.log("       (no Embodied design package here: skipped)");
  const r = await require("./lib/artifact/siteIcon").siteIconFromLogo(fs.readFileSync(f));
  assert.strictEqual(r.from, "symbol");
  const m = await require("sharp")(r.buf).metadata();
  assert.deepStrictEqual([m.width, m.height, m.hasAlpha], [512, 512, true]);
});

t("rgba colours are colours: #RRGGBBAA, opaque ones six digits", () => {
  assert.strictEqual(SS.hexOf("rgba(68,43,35,.08)"), "#442B2314");
  assert.strictEqual(SS.hexOf("rgba(255,255,255,1)"), "#FFFFFF");
  assert.strictEqual(SS.hexOf("#FFFFFFFF"), "#FFFFFF");
  assert.strictEqual(SS.hexOf("#fff"), "#FFFFFF");
});

t("every typography group links to a preset (nav-menu, tabs titles), and a colour used twice joins the kit", () => {
  const d = { elements: [{ id: "a", elType: "widget", widgetType: "nav-menu", settings: { menu_typography_typography: "custom", menu_typography_font_family: "Albert Sans", menu_typography_font_size: { unit: "px", size: 15 }, color_menu_item: "rgba(68,43,35,.6)" } },
    { id: "b", elType: "widget", widgetType: "nested-tabs", settings: { title_typography_typography: "custom", title_typography_font_family: "Albert Sans", title_typography_font_size: { unit: "px", size: 15 }, tabs_title_color: "rgba(68,43,35,.6)" } }] };
  const kit = SS.buildKit({ htmls: [":root{--ink:#2C1D18}body{color:var(--ink)}"], docs: [d] });
  assert.ok(kit.settings.custom_colors.some((c) => c.color === "#442B2399"), JSON.stringify(kit.settings.custom_colors));
  const r = SS.linkGlobals(d, kit);
  assert.strictEqual(r.typos, 2);
  assert.strictEqual(d.elements[0].settings.__globals__.menu_typography_typography, d.elements[1].settings.__globals__.title_typography_typography);
  assert.ok(d.elements[0].settings.__globals__.color_menu_item.startsWith("globals/colors?id="));
});

t("inline styles become kit classes, kit colours as variables", () => {
  const d = { elements: [{ id: "w", elType: "widget", widgetType: "text-editor", settings: { editor: '<p>A <b style="color:#CA722A;font-weight:600">word</b> <a class="x" style="color:#123456">link</a></p>' } }] };
  const r = POL.inlineStyles([d], (h) => (h === "#CA722A" ? "accent" : null), SS.hexOf);
  assert.strictEqual(r.replaced, 2);
  assert.ok(!/style=/.test(d.elements[0].settings.editor));
  // Readable names (#13 of the 21 Oct verification: hashed g99s-81fed9 meant nothing to an editor).
  assert.ok(/<b class="g99-text-accent-bold">/.test(d.elements[0].settings.editor), d.elements[0].settings.editor);
  assert.ok(/<a class="x g99-text-[a-z0-9-]+">/.test(d.elements[0].settings.editor));
  assert.ok(/color:var\(--e-global-color-accent\);font-weight:600/.test(r.css) && /color:#123456/.test(r.css));
});

t("page CSS: one element's rule → its own Custom CSS; a rule two elements share → a kit class; kit background dropped; templates drop other pages' rules", () => {
  const a = { name: "pages home", doc: { document_settings: { custom_css: "body{background:#FBF4EB}.elementor-element-w1 p::before,.elementor-element-w2 p::before{content:'';width:22px}@media (max-width:767px){.elementor-element-c1{padding:0}}" },
    elements: [{ id: "c1", elType: "container", settings: {}, elements: [{ id: "w1", elType: "widget", settings: {} }, { id: "w2", elType: "widget", settings: {} }] }] } };
  const tpl = { name: "templates g99-header", foreign: true, doc: { document_settings: { custom_css: ".elementor-element-w1 p::before{content:'';width:22px}.elementor-element-h1{top:0}" }, elements: [{ id: "h1", elType: "container", settings: {}, elements: [] }] } };
  const r = POL.liftPageCss([a, tpl], "#FBF4EB");
  assert.strictEqual(a.doc.document_settings.custom_css, "");
  assert.strictEqual(tpl.doc.document_settings.custom_css, "");
  const w1 = a.doc.elements[0].elements[0].settings, c1 = a.doc.elements[0].settings;
  assert.ok(/^g99-[a-z][a-z0-9-]*$/.test(w1._css_classes) && !/[0-9a-f]{6}/.test(w1._css_classes) && w1._css_classes === a.doc.elements[0].elements[1].settings._css_classes, w1._css_classes);
  assert.ok(new RegExp(`\\.${w1._css_classes} p::before\\{content:'';width:22px\\}`).test(r.kitCss));
  assert.strictEqual(c1.custom_css, "@media (max-width:767px){selector{padding:0}}");
  assert.strictEqual(tpl.doc.elements[0].settings.custom_css, "selector{top:0}");
});

t("rename: the page moves to the live slug with its own git_id and the live title", () => {
  const files = new Map([["resources/pages/services/resource.json", JSON.stringify({ git_id: "page-services-g99gen", slug: "services", title: "Our Services" })], ["resources/pages/services/elementor.json", "{}"]]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g99-ren-"));
  const r = POL.renamePages(files, { services: { slug: "our-services", label: "Our Services" } }, dir);
  assert.deepStrictEqual(r.done, ["services → /our-services/"]);
  assert.deepStrictEqual([...files.keys()].sort(), ["resources/pages/our-services/elementor.json", "resources/pages/our-services/resource.json"]);
  assert.deepStrictEqual(JSON.parse(files.get("resources/pages/our-services/resource.json")), { git_id: "page-services-g99gen", slug: "our-services", title: "Our Services" });
  // A page of someone else already at that URL: not moved.
  fs.mkdirSync(path.join(dir, "resources", "pages", "contact-us"), { recursive: true });
  fs.writeFileSync(path.join(dir, "resources", "pages", "contact-us", "resource.json"), JSON.stringify({ git_id: "page-77" }));
  files.set("resources/pages/contact/resource.json", JSON.stringify({ git_id: "page-contact-g99gen", slug: "contact" }));
  assert.strictEqual(POL.renamePages(files, { contact: { slug: "contact-us", label: "Contact Us" } }, dir).skipped.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

t("the bottom bar is one fixed container, phones only, button colours from the kit", () => {
  const c = POL.stickyBarContainer({ buttons: [{ label: "Call", href: "tel:+1", primary: false }, { label: "Request a Consultation", href: "/contact-us/#consult", primary: true }], desktop: false, mobileOnly: true });
  assert.strictEqual(c.settings._position, "fixed");
  assert.strictEqual(c.settings.hide_desktop, "hidden-desktop");
  assert.strictEqual(c.settings.hide_tablet, "hidden-tablet");
  assert.strictEqual(c.elements[1].settings.link.url, "{{SITE_URL}}/contact-us/#consult");
  assert.strictEqual(c.elements[1].settings.__globals__.background_color, "globals/colors?id=accent");
  assert.strictEqual(c.elements[0].settings.link.url, "tel:+1");
});

t("an upload identical to a library file reuses it; unused saved-section templates of ours are removed", () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "g99-al-")), repo = fs.mkdtempSync(path.join(os.tmpdir(), "g99-alr-"));
  fs.mkdirSync(path.join(site, "assets", "_media"), { recursive: true }); fs.mkdirSync(path.join(repo, "resources", "media"), { recursive: true });
  fs.writeFileSync(path.join(site, "assets", "_media", "new.webp"), "same bytes"); fs.writeFileSync(path.join(repo, "resources", "media", "old.webp"), "same bytes");
  fs.writeFileSync(path.join(repo, "resources", "media", "old.json"), JSON.stringify({ ref: "old-ref", file: "old.webp" }));
  assert.deepStrictEqual([...POL.mediaAliases({ media: [{ ref: "new-ref", file: "new.webp" }] }, site, repo)], [["new-ref", "old-ref"]]);
  for (const [d, id] of [["g99-section-aaa", 990910], ["g99-section-bbb", 990911]]) {
    fs.mkdirSync(path.join(repo, "resources", "templates", d), { recursive: true });
    fs.writeFileSync(path.join(repo, "resources", "templates", d, "resource.json"), JSON.stringify({ git_id: "template-" + d, wp_post_id: id }));
  }
  const files = new Map([["resources/pages/home/elementor.json", JSON.stringify({ elements: [{ settings: { template_id: "990911" } }] })]]);
  assert.deepStrictEqual(POL.orphanTemplates(files, repo), ["g99-section-aaa"]);
  fs.rmSync(site, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

t("a video at …mp4#t=0.5 still gets its library id; the push sets its poster and real aspect ratio; a reused file takes the alt; the manifest stays whole", () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "g99-v-")), repo = fs.mkdtempSync(path.join(os.tmpdir(), "g99-vr-"));
  fs.mkdirSync(path.join(site, "assets", "_media"), { recursive: true });
  fs.mkdirSync(path.join(repo, "resources", "media"), { recursive: true });
  fs.mkdirSync(path.join(repo, "resources", "templates", "default-kit"), { recursive: true });
  fs.writeFileSync(path.join(repo, "resources", "templates", "default-kit", "resource.json"), JSON.stringify({ elementor_template_type: "kit", is_active_kit: true }));
  fs.writeFileSync(path.join(repo, "resources", "site.json"), JSON.stringify({ blogname: "Embodied Relationships Counseling Center" }));
  // an earlier run's copy of the same photo, no alt
  fs.writeFileSync(path.join(repo, "resources", "media", "photo-old.webp"), "photo bytes");
  fs.writeFileSync(path.join(repo, "resources", "media", "photo-old.json"), JSON.stringify({ ref: "photo-old", file: "photo-old.webp", alt: "" }));
  fs.writeFileSync(path.join(site, "assets", "_media", "photo-new.webp"), "photo bytes");
  const manifest = { monthPath: "2026/10", media: [
    { ref: "vid", file: "vid.mp4", src: "assets/v.mp4", poster: "vid-poster", width: 1080, height: 1080 },
    { ref: "vid-poster", file: "vid-poster.webp", src: "assets/v.mp4#poster" },
    { ref: "photo-new", file: "photo-new.webp", alt: "Care for the heart", src: "https://old.example/cdn/photo" }] };
  fs.writeFileSync(path.join(site, "assets", "_media.json"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(site, "assets", SS.MARK), JSON.stringify({ pages: [], businessName: "Embodied" }));
  const doc = { elements: [
    { id: "v1", elType: "widget", widgetType: "video", elements: [], settings: { video_type: "hosted", aspect_ratio: "169", hosted_url: { url: "{{SITE_URL}}/wp-content/uploads/2026/10/vid.mp4#t=0.5", id: "" } } },
    { id: "i1", elType: "widget", widgetType: "image", elements: [], settings: { image: { url: "https://old.example/cdn/photo", id: "" } } }] };
  const files = new Map([["resources/pages/home/elementor.json", JSON.stringify(doc)], ["resources/pages/home/resource.json", JSON.stringify({ slug: "home", page_template: "default" })]]);
  SS.applySiteStandard(files, site, { repoDir: repo, topLevelChunks: require("./lib/gitops/compile").topLevelChunks });
  const out = JSON.parse(files.get("resources/pages/home/elementor.json"));
  const v = out.elements[0].settings, img = out.elements[1].settings.image;
  assert.strictEqual(v.hosted_url.id, "media:vid");
  assert.strictEqual(v.poster.id, "media:vid-poster");
  assert.strictEqual(v.aspect_ratio, "11");
  assert.strictEqual(img.id, "media:photo-old", "the identical earlier file is reused");
  assert.strictEqual(JSON.parse(files.get("resources/media/photo-old.json")).alt, "Care for the heart");
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(site, "assets", "_media.json"), "utf8")).media.length, 3, "manifest untouched");
  fs.rmSync(site, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 4).join("\n       ")}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
