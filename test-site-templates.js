// Phase 4 of the beta build standard (Twin Cities Periodontics, Dec 2026): the page-title banner, the closing CTAs
// and the Instagram strip are saved templates, as AIVI has them. Twin Cities' banners carried a breadcrumb and a
// decorative swoosh beside the photo, and its CTAs had eyebrows as headings, so none of them was saved before.
"use strict";
const assert = require("assert");
const SS = require("./lib/gitops/siteStandard");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + (e.stack || e.message).split("\n").slice(0, 3).join("\n       ")); } };
const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const c = (id, settings, elements) => ({ id, elType: "container", settings, elements });

const header = () => c("hd", { _title: "Site header" }, [w("hdl", "heading", { title: "Logo" })]);
const footer = () => c("ft", { _title: "Site footer" }, [w("ftb", "button", { text: "Contact us", link: { url: "/contact" } })]);
const holder = () => c("css", { _title: "Kept sections' CSS" }, [w("cssh", "html", { html: "<div hidden data-g99-css></div>" })]);
// Twin Cities' banner: breadcrumb, H1, a red swoosh (the same SVG on every page), the page's own photo behind.
const banner = (slug, name, photo) => c("bn" + slug, { _title: "Banner", background_background: "classic", background_image: { url: `https://x/${photo}.webp`, id: `media:${photo}` } }, [
  w("cr" + slug, "text-editor", { editor: `<p><a href="/">Home</a><span aria-hidden="true">/</span><span>${name}</span></p>` }),
  w("h1" + slug, "heading", { header_size: "h1", title: `${name.split(" ")[0]} <b>${name.split(" ").slice(1).join(" ") || "Us"}</b>` }),
  w("sw" + slug, "image", { image: { url: "https://x/swoosh.webp", id: "media:swoosh" } }),
]);
const section = (id, text) => c(id, { _title: "Story" }, [w(id + "h", "heading", { title: "Our story", header_size: "h2" }), w(id + "t", "text-editor", { editor: `<p>${text}</p>` })]);
// Twin Cities' two-card CTA: eyebrow (a heading set to p), H2, copy, buttons.
const cta = (slug, a, b, url = "/contact#form") => c("cta" + slug, { _title: "CTA" }, [
  c("ca" + slug, {}, [w("ce" + slug, "heading", { title: a, header_size: "p" }), w("ch" + slug, "heading", { title: `${a} heading`, header_size: "h2" }),
    w("cb" + slug, "button", { text: "Download Patient Forms", link: { url: "/#referred" } })]),
  c("cd" + slug, {}, [w("cf" + slug, "heading", { title: b, header_size: "p" }), w("cg" + slug, "heading", { title: `${b} heading`, header_size: "h2" }),
    w("ck" + slug, "button", { text: "Request an Appointment", link: { url } })]),
]);
const page = (els) => JSON.stringify({ elements: els });
const res = (slug) => JSON.stringify({ slug, title: slug });
const siteFiles = (pages) => {
  const files = new Map();
  for (const [slug, els] of Object.entries(pages)) { files.set(`resources/pages/${slug}/elementor.json`, page(els)); files.set(`resources/pages/${slug}/resource.json`, res(slug)); }
  return files;
};
const doc = (files, slug) => JSON.parse(files.get(`resources/pages/${slug}/elementor.json`));
const tpl = (files, slug) => files.has(`resources/templates/${slug}/elementor.json`) ? JSON.parse(files.get(`resources/templates/${slug}/elementor.json`)) : null;
const tplId = (files, slug) => JSON.parse(files.get(`resources/templates/${slug}/resource.json`)).wp_post_id;
const usesTemplate = (d, id) => JSON.stringify(d.elements).includes(`"template_id":"${id}"`);

const twinCities = () => siteFiles({
  home: [holder(), header(), c("hero", { _title: "Hero" }, [w("hh", "heading", { header_size: "h1", title: "Healthy gums" }), w("hb", "button", { text: "Book now", link: { url: "/contact" } })]), section("s1", "Home words that are long enough to count here."), cta("home", "New Patients", "Get in Touch", "tel:+19529359009"), footer()],
  "about-us": [holder(), header(), banner("a", "About Us", "about-banner"), section("s2", "About words, the practice story and its people."), cta("about", "New Patients", "Get in Touch", "tel:+19529359009"), footer()],
  contact: [header(), banner("c", "Contact Us", "contact-banner"), section("s3", "Contact words, hours and the office address."), cta("contact", "For Patients", "For Referring Dentists"), footer()],
  "gum-disease-treatment": [header(), banner("g", "Gum Disease Treatment", "service-banner"), section("s4", "Gum disease words about treatment and care."),
    c("final", { _title: "Final" }, [w("fh", "heading", { title: "Take the First Step With a Specialist Team", header_size: "h2" }), w("ft", "text-editor", { editor: "<p>Call us.</p>" }), w("fb", "button", { text: "Book Your Consultation", link: { url: "/contact#form" } })]), footer()],
});

t("Twin Cities' banners (breadcrumb + swoosh + photo) become one page-title banner template on the three inner pages", () => {
  const files = twinCities();
  const notes = SS.savedBands(files, {});
  const id = tplId(files, "g99-page-title");
  for (const s of ["about-us", "contact", "gum-disease-treatment"]) assert.ok(usesTemplate(doc(files, s), id), `${s}: ${notes.join(" | ")}`);
  assert.ok(!usesTemplate(doc(files, "home"), id), "the home page keeps its hero");
  assert.ok(!files.has("resources/templates/g99-page-title-2/elementor.json"), "one style, one template");
});

t("the banner's title, breadcrumb and photo are dynamic; the swoosh, the same on every page, stays as it is", () => {
  const files = twinCities();
  SS.savedBands(files, {});
  const s = JSON.stringify(tpl(files, "g99-page-title"));
  assert.ok(/post-excerpt/.test(s), "title");
  const b = tpl(files, "g99-page-title").elements[0];
  assert.ok(/post-featured-image/.test(b.settings.__dynamic__.background_image), "photo is the featured image");
  const crumb = b.elements[0].settings;
  assert.ok(/post-title/.test(crumb.__dynamic__.editor));
  const before = JSON.parse(decodeURIComponent(crumb.__dynamic__.editor.match(/settings="([^"]+)"/)[1])).before;
  assert.ok(/<a href="\/">Home<\/a><span aria-hidden="true">\/<\/span>/.test(before), before);
  assert.ok(!/__dynamic__/.test(JSON.stringify(b.elements[2])), "swoosh is static");
  const r = JSON.parse(files.get("resources/pages/contact/resource.json"));
  assert.strictEqual(r.featured_image, "media:contact-banner");
  assert.strictEqual(r.excerpt, "Contact Us");
});

t("a second banner style gets its own template", () => {
  const files = twinCities();
  files.set("resources/pages/faq/elementor.json", page([header(), c("pl", { background_color: "#FFF" }, [w("pe", "heading", { title: "Questions", header_size: "p" }), w("ph", "heading", { header_size: "h1", title: "FAQ" })]), section("s5", "FAQ words about appointments and insurance."), footer()]));
  files.set("resources/pages/faq/resource.json", res("faq"));
  const notes = SS.savedBands(files, {});
  assert.ok(usesTemplate(doc(files, "faq"), tplId(files, "g99-page-title-2")), notes.join(" | "));
  assert.ok(/post-title/.test(JSON.stringify(tpl(files, "g99-page-title-2"))), "its eyebrow (a heading set to p) is found");
});

t("each distinct closing CTA is a template; pages with the same CTA share one", () => {
  const files = twinCities();
  const notes = SS.savedBands(files, {});
  const main = tplId(files, "g99-consultation-cta");
  assert.ok(usesTemplate(doc(files, "home"), main) && usesTemplate(doc(files, "about-us"), main), notes.join(" | "));
  const others = [...files.keys()].filter((k) => /templates\/g99-cta-[^/]+\/resource\.json$/.test(k));
  assert.strictEqual(others.length, 2, others.join(", "));
  for (const s of ["contact", "gum-disease-treatment"]) assert.ok(others.some((k) => usesTemplate(doc(files, s), JSON.parse(files.get(k)).wp_post_id)), s);
  // The footer stays the last element: the CTA was found before it.
  assert.strictEqual(doc(files, "contact").elements.slice(-1)[0].settings._title, "Site footer");
  const ids = [...files.keys()].filter((k) => /templates\/.*\/resource\.json$/.test(k)).map((k) => JSON.parse(files.get(k)).wp_post_id);
  assert.strictEqual(new Set(ids).size, ids.length, "every template has its own id");
});

t("a hero is never taken for a closing CTA", () => {
  const files = siteFiles({ home: [header(), c("hero", {}, [w("h", "heading", { title: "Book a visit", header_size: "h2" }), w("b", "button", { text: "Book now", link: { url: "/contact" } })]), footer()] });
  SS.savedBands(files, {});
  assert.ok(!files.has("resources/templates/g99-consultation-cta/resource.json"));
});

t("an Instagram strip becomes the Instagram template; a page without one is left alone", () => {
  const files = twinCities();
  const insta = () => c("ig", { _title: "Instagram" }, [w("igt", "text-editor", { editor: "<p>@twincitiesperio</p>" }), w("igh", "heading", { title: "Follow Us On Instagram", header_size: "h2" }),
    w("igb", "button", { text: "Follow", link: { url: "https://instagram.com/twincitiesperio" } }), ...[1, 2, 3, 4].map((n) => w("igi" + n, "image", { image: { url: `https://x/ig${n}.webp` } }))]);
  const d = JSON.parse(files.get("resources/pages/home/elementor.json"));
  d.elements.splice(4, 0, insta());
  files.set("resources/pages/home/elementor.json", JSON.stringify(d));
  const notes = SS.savedBands(files, {});
  assert.ok(usesTemplate(doc(files, "home"), tplId(files, "g99-instagram")), notes.join(" | "));
  assert.ok(!usesTemplate(doc(files, "about-us"), tplId(files, "g99-instagram")));
});

t("a saved section that is a CTA or an Instagram strip is named so in Templates", () => {
  assert.strictEqual(SS.instagramBand(c("x", {}, [w("a", "heading", { title: "Instagram" }), ...[1, 2, 3].map((n) => w("i" + n, "image", {}))])) !== null, true);
  assert.ok(SS.ctaBand(cta("z", "New Patients", "Get in Touch")));
});

t("the footer gets the Growth99 credit beside the copyright line, once, in its colours", () => {
  const rel = "resources/templates/g99-footer/elementor.json";
  const files = new Map([[rel, JSON.stringify({ elements: [c("f", {}, [c("row", { flex_direction: "row" }, [
    w("cp", "text-editor", { editor: "<p>© 2026, Twin Cities Periodontics. All rights reserved.</p>", text_color: "#FFFFFF", __globals__: { typography_typography: "globals/typography?id=text" } }),
    w("pp", "text-editor", { editor: "<p>Privacy</p>" })])])] })]]);
  SS.finishChrome(files, {});
  SS.finishChrome(files, {});
  const row = JSON.parse(files.get(rel)).elements[0].elements[0].elements;
  assert.strictEqual(row.length, 3);
  assert.ok(/growth99\.com/.test(row[1].settings.editor));
  assert.strictEqual(row[1].settings.text_color, "#FFFFFF");
  assert.ok(/current-date-time/.test(row[0].settings.__dynamic__.editor), "year still dynamic");
});

t("service pages of a design ship: menu, breadcrumb, live URL, else not a general page and not in the top menu", () => {
  const { serviceSlugs } = require("./lib/gitops/servicePortfolio");
  const html = { "gum-disease-treatment": '<div class="crumbs"><a href="index.html">Home</a><span aria-hidden="true">/</span><span>Services</span></div><h1>Gum Disease</h1>',
    services: '<h1>Our Services</h1>', "about-us": '<div class="crumbs"><a>Home</a><span>About Us</span></div>' };
  const pages = ["home", "about-us", "services", "gum-disease-treatment", "botox", "morpheus8", "new-patients", "dental-implants"].map((slug) => ({ slug }));
  pages.find((p) => p.slug === "dental-implants").wpSlug = "implants";
  const menu = [{ label: "About", href: "/about-us/" }, { label: "Treatments", href: "#", children: [{ label: "Botox", href: "botox.html" }] }, { label: "Implants", href: "/implants/" }];
  const r = serviceSlugs({ pages, menu, htmlOf: (p) => html[p.slug] || "", livePathOf: (p) => (p.slug === "dental-implants" ? "/services/implants/" : "") });
  assert.deepStrictEqual(r.slugs.sort(), ["botox", "gum-disease-treatment", "implants", "morpheus8"]);
  assert.ok(/breadcrumb/.test(r.why["gum-disease-treatment"]) && /menu/.test(r.why.botox) && /live/.test(r.why.implants));
});

t("the top bar before the nav is part of the header, never a saved section", () => {
  const page = (body) => `<html><body><div id="dc-root"><div class="sc-host"><div>
    <div style="display:flex"><span>3555 Louisiana Ave S, Saint Louis Park</span><span>Tel (952) 935-9009</span><span>Pay Online</span><span>Patient Forms</span></div>
    <div data-screen-label="2a Nav"><a href="about.html">About Us</a><a href="#services">Services</a></div>
    ${body}
    <div data-screen-label="Footer"><p>Footer words for every page of the site here</p></div></div></div></div></body></html>`;
  const shared = '<section data-screen-label="Reviews"><h2>What our patients say about the practice</h2><p>Kind words from many patients here</p></section>';
  const sources = { home: page(shared), about: page(shared) };
  const docOf = () => JSON.stringify({ elements: [
    c("tb", {}, [w("t1", "text-editor", { editor: "<p>3555 Louisiana Ave S, Saint Louis Park Tel (952) 935-9009 Pay Online Patient Forms</p>" })]),
    c("rv", {}, [w("r1", "heading", { title: "What our patients say about the practice" }), w("r2", "text-editor", { editor: "<p>Kind words from many patients here</p>" })]) ] });
  const files = new Map([["resources/pages/home/elementor.json", docOf()], ["resources/pages/about/elementor.json", docOf()]]);
  const out = SS.savedSections(files, sources, { topLevelChunks: require("./lib/gitops/compile").topLevelChunks, repoDir: null });
  assert.strictEqual(out.length, 1, out.join(" | "));
  assert.ok(/patients/.test(out[0]) && !/louisiana/.test(out.join(" ")));
});

t("a saved section this push made that no page uses is not shipped; the repo's own are kept", () => {
  const files = new Map([
    ["resources/templates/g99-section-aaa/resource.json", JSON.stringify({ title: "Section: top bar", wp_post_id: 990910 })],
    ["resources/templates/g99-section-aaa/elementor.json", "{}"],
    ["resources/templates/g99-section-bbb/resource.json", JSON.stringify({ title: "Section: reviews", wp_post_id: 990911 })],
    ["resources/templates/g99-section-bbb/elementor.json", "{}"],
    ["resources/pages/home/elementor.json", JSON.stringify({ elements: [c("x", {}, [w("t", "template", { template_id: "990911" })])] }, null, 4)],
  ]);
  const gone = SS.dropUnusedSections(files, null);
  assert.deepStrictEqual(gone, ["Section: top bar"]);
  assert.ok(!files.has("resources/templates/g99-section-aaa/resource.json") && files.has("resources/templates/g99-section-bbb/resource.json"));
});

// Twin Cities Periodontics, restyle-ship-1796791943172: About moved to the live /about-us/, then the ship scope did
// not count about-us as shipped and put it back. The live About stayed the old page, and its banner and Consultation
// CTA never shipped ("Consultation CTA | not used").
t("a page moved to its live address stays in the ship, with its banner and CTA templates", () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const { topLevelChunks } = require("./lib/gitops/compile");
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "g99-mv-site-"));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "g99-mv-repo-"));
  fs.mkdirSync(path.join(site, "assets"), { recursive: true });
  for (const f of ["index.html", "about.html"]) fs.writeFileSync(path.join(site, f), "<html><body><main><h1>x</h1></main></body></html>");
  fs.writeFileSync(path.join(site, "assets", SS.MARK), JSON.stringify({ pages: [{ file: "index.html", slug: "home" }, { file: "about.html", slug: "about" }],
    renames: { about: { slug: "about-us", label: "About Us" } }, businessName: "Twin Cities Periodontics" }));
  for (const s of ["home", "about-us"]) {
    fs.mkdirSync(path.join(repo, "resources", "pages", s), { recursive: true });
    fs.writeFileSync(path.join(repo, "resources", "pages", s, "resource.json"), JSON.stringify({ slug: s, git_id: `page-${s}-g99gen` }));
  }
  fs.writeFileSync(path.join(repo, "resources", "site.json"), JSON.stringify({ blogname: "tcp", show_on_front: "page" }));
  const files = new Map([
    ["resources/pages/home/elementor.json", page([header(), section("h1s", "Welcome to the practice, gentle gum care for the whole family."), cta("home", "For Patients", "Schedule Today"), footer()])],
    ["resources/pages/home/resource.json", JSON.stringify({ slug: "home", git_id: "page-home-g99gen", page_template: "default" })],
    ["resources/pages/about/elementor.json", page([header(), banner("about", "About Us", "team"), section("as", "Our doctors and team care for gums and implants."), cta("about", "Meet the Team", "Book a Visit"), footer()])],
    ["resources/pages/about/resource.json", JSON.stringify({ slug: "about", git_id: "page-about-g99gen", page_template: "default" })],
  ]);
  const r = SS.applySiteStandard(files, site, { repoDir: repo, topLevelChunks });
  assert.ok(files.has("resources/pages/about-us/elementor.json") && !files.has("resources/pages/about/elementor.json"), [...files.keys()].filter((k) => /pages\//.test(k)).join(" "));
  assert.ok(!r.notes.some((n) => /left as they are.*about-us/.test(n)), r.notes.filter((n) => /left as/.test(n)).join(" | "));
  const about = files.get("resources/pages/about-us/elementor.json");
  const ids = [...about.matchAll(/"template_id":\s*"(\d+)"/g)].map((m) => m[1]);
  const idOf = (slug) => { const x = files.get(`resources/templates/${slug}/resource.json`); return x ? String(JSON.parse(x).wp_post_id) : null; };
  const ctas = [...files.keys()].filter((k) => /templates\/g99-(consultation-cta|cta-[^/]+)\/resource\.json$/.test(k)).map((k) => k.split("/")[2]);
  assert.ok(ctas.length && ctas.some((s) => ids.includes(idOf(s))), `about-us places ${ids.join(",")}; CTAs ${ctas.join(",")}`);
  fs.rmSync(site, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

// Twin Cities Periodontics, 9 Dec 2026 (restyle-ship-1796797371127): the ship's settings give About its live address
// (wpSlug "about-us") before the push moves it there. The test above had no wpSlug, so it passed while the real ship
// still dropped About and kept the old /about-us/.
t("a page whose settings already carry its live address (wpSlug) is shipped there, not the old page", () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const { topLevelChunks } = require("./lib/gitops/compile");
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "g99-mv2-site-"));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "g99-mv2-repo-"));
  fs.mkdirSync(path.join(site, "assets"), { recursive: true });
  for (const f of ["index.html", "about.html"]) fs.writeFileSync(path.join(site, f), "<html><body><main><h1>x</h1></main></body></html>");
  fs.writeFileSync(path.join(site, "assets", SS.MARK), JSON.stringify({ pages: [{ file: "index.html", slug: "home" }, { file: "about.html", slug: "about", wpSlug: "about-us" }],
    renames: { about: { slug: "about-us", label: "About Us", path: "/about-us/" } }, businessName: "Twin Cities Periodontics" }));
  for (const s of ["home", "about-us"]) {
    fs.mkdirSync(path.join(repo, "resources", "pages", s), { recursive: true });
    fs.writeFileSync(path.join(repo, "resources", "pages", s, "resource.json"), JSON.stringify({ slug: s, git_id: `page-${s === "about-us" ? "about" : s}-g99gen` }));
  }
  fs.writeFileSync(path.join(repo, "resources", "site.json"), JSON.stringify({ blogname: "tcp", show_on_front: "page" }));
  const NEW = "Our doctors and team care for gums and implants, the new About.";
  const files = new Map([
    ["resources/pages/home/elementor.json", page([header(), section("h1s", "Welcome to the practice, gentle gum care for the whole family."), footer()])],
    ["resources/pages/home/resource.json", JSON.stringify({ slug: "home", git_id: "page-home-g99gen", page_template: "default" })],
    ["resources/pages/about/elementor.json", page([header(), section("as", NEW), footer()])],
    ["resources/pages/about/resource.json", JSON.stringify({ slug: "about", git_id: "page-about-g99gen", page_template: "default" })],
  ]);
  assert.deepStrictEqual(SS.inThisPush(JSON.parse(fs.readFileSync(path.join(site, "assets", SS.MARK), "utf8")), files).pages.map((p) => p.slug), ["home", "about"]);
  const r = SS.applySiteStandard(files, site, { repoDir: repo, topLevelChunks });
  assert.ok(!r.notes.some((n) => /left as they are.*about-us/.test(n)), r.notes.filter((n) => /left as/.test(n)).join(" | "));
  assert.ok((files.get("resources/pages/about-us/elementor.json") || "").includes("the new About"), "the new About ships at /about-us/");
  fs.rmSync(site, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

t("an old service Page moved to WP Portfolio is unpublished, not left live", () => {
  const SP = require("./lib/gitops/servicePortfolio");
  const files = new Map();
  const old = { "gum-disease-treatment": { resource: { slug: "gum-disease-treatment", git_id: "page-gum-g99gen", status: "publish", publication_approved: true }, doc: '{"elements":[]}' } };
  assert.deepStrictEqual(SP.retireOldPages(files, ["gum-disease-treatment", "new-one"], old), ["gum-disease-treatment"]);
  const r = JSON.parse(files.get("resources/pages/gum-disease-treatment/resource.json"));
  assert.deepStrictEqual([r.status, r.publication_approved, r.git_id], ["draft", false, "page-gum-g99gen"]);
  assert.ok(files.has("resources/pages/gum-disease-treatment/elementor.json") && !files.has("resources/pages/new-one/resource.json"));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
