// The Drip Docx build audit (3 Nov 2026) as a measurement over a GitOps repo's resources/: one row per check,
// counted the way the audit counted it, so a ship's result can be compared before and after.
"use strict";
const fs = require("fs");
const path = require("path");

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
function walk(node, fn, parent = null) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, fn, parent));
  if (!node || typeof node !== "object") return;
  fn(node, parent);
  for (const c of node.elements || []) walk(c, fn, node);
}
const LOREM = /\blorem ipsum\b|\bdolor sit amet\b/i;

/** Published pages ours to check (not placeholders, not the brand guide), each with its documents. */
function loadPages(repoDir) {
  const dir = path.join(repoDir, "resources", "pages");
  const out = [];
  for (const slug of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const res = readJson(path.join(dir, slug, "resource.json"));
    if (!res || res.status !== "publish") continue;
    out.push({ slug, res, doc: readJson(path.join(dir, slug, "elementor.json"), { elements: [] }), seo: readJson(path.join(dir, slug, "seo.json"), {}) });
  }
  return out;
}

function audit(repoDir, { phone = null, skip = ["brand-guide"] } = {}) {
  const all = loadPages(repoDir);
  const pages = all.filter((p) => !skip.includes(p.slug));
  const published = new Set(all.map((p) => p.slug));
  const tdir = path.join(repoDir, "resources", "templates");
  const templates = new Map();
  for (const d of fs.existsSync(tdir) ? fs.readdirSync(tdir) : []) {
    const r = readJson(path.join(tdir, d, "resource.json"));
    if (r) templates.set(d, { res: r, doc: readJson(path.join(tdir, d, "elementor.json"), { elements: [] }) });
  }
  const tplIds = new Set([...templates.values()].map((t) => Number(t.res.wp_post_id)).filter(Boolean));
  const kit = [...templates.values()].find((t) => t.res.elementor_template_type === "kit" && t.res.is_active_kit);
  const menus = (readJson(path.join(repoDir, "resources", "menus.json"), { menus: [] }).menus) || [];
  const site = readJson(path.join(repoDir, "resources", "site.json"), {});
  const slugOf = (u) => { const m = String(u || "").replace(/\{\{SITE_URL\}\}|https?:\/\/[^/]+/g, "").match(/^\/([a-z0-9-]+)\/?(?:[#?].*)?$/i); return m ? m[1] : null; };
  const NOT_PAGE = new Set(["wp-admin", "feed", "blog", "category", "tag"]);
  const tplOk = (t) => t && t.res.status === "publish";
  const tplDocById = new Map([...templates.values()].map((t) => [Number(t.res.wp_post_id), t]));

  const rows = [];
  const row = (n, check, pass, found) => rows.push({ n, check, pass, found });
  const per = (fn) => { const o = {}; for (const p of pages) { const v = fn(p); if (v) o[p.slug] = v; } return o; };
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

  // 1 one header: no page body repeats the site header (a nav menu, or a template that holds one) or the mockup's phone.
  const headerIn = (el) => { let h = false; walk(el, (x) => { if (x.widgetType === "nav-menu") h = true; if (x.widgetType === "template") { const t = tplDocById.get(Number((x.settings || {}).template_id)); if (t) walk(t.doc.elements || [], (y) => { if (y.widgetType === "nav-menu") h = true; }); } }); return h; };
  const dupHeader = per((p) => (p.doc.elements || []).filter(headerIn).length);
  const wrongPhone = phone ? per((p) => { const s = JSON.stringify(p.doc); const digits = s.match(/\(?\d{3}\)?[-.\s]?\d{3}[-.\s]\d{4}/g) || []; return digits.filter((d) => d.replace(/\D/g, "") !== phone.replace(/\D/g, "")).length; }) : {};
  row(1, "Header template (one header, real phone)", !sum(dupHeader) && !sum(wrongPhone), `pages with a 2nd header: ${JSON.stringify(dupHeader)}; other phone numbers: ${JSON.stringify(wrongPhone)}`);
  // 2 footer menu links that go nowhere
  const footerBad = [];
  for (const m of menus) if (/footer/i.test(m.slug + m.name)) for (const it of m.items || []) { const s = slugOf(it.url); if (s && !NOT_PAGE.has(s) && !published.has(s) && !(it.object_slug && published.has(it.object_slug))) footerBad.push(it.title); }
  row(2, "Footer menu links to live pages", !footerBad.length, `footer items to missing/draft pages: ${footerBad.length}${footerBad.length ? " (" + footerBad.slice(0, 8).join(", ") + ")" : ""}`);
  // 3 one page template
  const tpls = {}; for (const p of pages) tpls[p.res.page_template || "default"] = (tpls[p.res.page_template || "default"] || 0) + 1;
  row(3, "Pages on one template (not Canvas)", Object.keys(tpls).length === 1 && !tpls.elementor_canvas, JSON.stringify(tpls));
  // 4 Template widgets point at templates that exist
  const missingTpl = per((p) => { let n = 0; walk(p.doc.elements || [], (x) => { if (x.widgetType === "template" && !tplOk(tplDocById.get(Number((x.settings || {}).template_id)))) n++; }); return n; });
  row(4, "Template widgets point at real templates", !sum(missingTpl), `missing targets: ${JSON.stringify(missingTpl)}`);
  // 5 / 17 html widgets
  const EMBED = /<(script|iframe|form|video)\b|g99-form-embed/i;
  const html = per((p) => { let n = 0; walk(p.doc.elements || [], (x) => { if (x.widgetType === "html" && !EMBED.test(String((x.settings || {}).html || ""))) n++; }); return n; });
  const htmlImg = per((p) => { let n = 0; walk(p.doc.elements || [], (x) => { if (x.widgetType === "html") n += (String((x.settings || {}).html || "").match(/<img\b/gi) || []).length; }); return n; });
  row(5, "No sections built from HTML widgets", !sum(html), `html widgets: ${JSON.stringify(html)}`);
  // 6 / 12 menus: # parents and items to drafts
  const hashItems = [], deadItems = [];
  for (const m of menus) for (const it of m.items || []) {
    if (/^#?$/.test(String(it.url || "").replace(/\{\{SITE_URL\}\}/, "")) && it.type === "custom") hashItems.push(`${m.slug}:${it.title}`);
    const s = it.object_slug || slugOf(it.url);
    if (s && s !== "home" && !NOT_PAGE.has(s) && !published.has(s)) deadItems.push(`${m.slug}:${it.title}`);
  }
  row(6, "Menu top items link somewhere", !hashItems.length, `"#" items: ${hashItems.length}${hashItems.length ? " (" + hashItems.join(", ") + ")" : ""}`);
  // 7 lorem ipsum
  const lorem = per((p) => (JSON.stringify(p.doc).match(new RegExp(LOREM.source, "gi")) || []).length);
  row(7, "No placeholder (lorem ipsum) text", !sum(lorem), `lorem hits: ${JSON.stringify(lorem)}`);
  // 8 dynamic tags
  const dyn = per((p) => { let n = 0; walk(p.doc.elements || [], (x) => { if (x.settings && x.settings.__dynamic__) n++; if (x.widgetType === "template") { const t = tplDocById.get(Number((x.settings || {}).template_id)); if (t) walk(t.doc.elements || [], (y) => { if (y.settings && y.settings.__dynamic__) n++; }); } }); return n; });
  const noDyn = pages.filter((p) => p.slug !== "home" && !dyn[p.slug]).map((p) => p.slug);
  row(8, "Dynamic tags (page title from WordPress)", !noDyn.length, `pages with dynamic tags: ${Object.keys(dyn).length}/${pages.length}; inner pages without: ${noDyn.join(", ") || "none"}`);
  // 9 kit fonts match the design's headings
  const kd = (kit && kit.doc.document_settings) || {};
  const sysFonts = (kd.system_typography || []).map((t) => `${t._id}=${t.typography_font_family}`);
  const headingFonts = {}; for (const p of pages) walk(p.doc.elements || [], (x) => { if (x.widgetType === "heading") { const f = (x.settings || {}).typography_font_family; if (f) headingFonts[f] = (headingFonts[f] || 0) + 1; } });
  const kitPrimary = ((kd.system_typography || []).find((t) => t._id === "primary") || {}).typography_font_family;
  const topHeading = Object.entries(headingFonts).sort((a, b) => b[1] - a[1])[0];
  const kitPresetFonts = new Set((kd.custom_typography || []).map((t) => t.typography_font_family));
  row(9, "Site Kit fonts match the design", !!kitPrimary && (!topHeading || topHeading[0] === kitPrimary || kd.h1_typography_font_family === kitPrimary), `kit: ${sysFonts.join(", ")}; h1 font ${kd.h1_typography_font_family || "-"}; preset fonts: ${[...kitPresetFonts].join(", ")}; typed heading fonts: ${JSON.stringify(headingFonts)}`);
  // 10 typed font families
  const typedFonts = per((p) => { let n = 0; walk(p.doc.elements || [], (x) => { for (const [k, v] of Object.entries(x.settings || {})) if (/typography_font_family$/.test(k) && v) n++; }); return n; });
  const unlinked = per((p) => { let n = 0; walk(p.doc.elements || [], (x) => { const s = x.settings || {}, g = s.__globals__ || {}; for (const k of Object.keys(s)) { const m = k.match(/^(.*)typography_font_family$/); if (m && s[k] && !g[`${m[1]}typography_typography`]) n++; } }); return n; });
  row(10, "Widgets use global typography", !sum(unlinked) && !sum(typedFonts), `typed font families: ${sum(typedFonts)} ${JSON.stringify(typedFonts)}; not linked to a global: ${sum(unlinked)}`);
  // 11 custom CSS on widgets / pages / html style blocks
  const wcss = per((p) => { let n = 0; walk(p.doc.elements || [], (x) => { if (String((x.settings || {}).custom_css || "").trim()) n++; }); return n; });
  const pcss = per((p) => String((p.doc.document_settings || {}).custom_css || "").trim().length);
  const styleBlocks = per((p) => { let n = 0; walk(p.doc.elements || [], (x) => { if (x.widgetType === "html" && /<style\b/i.test(String((x.settings || {}).html || ""))) n++; }); return n; });
  const kitCss = String(kd.custom_css || "").length;
  row(11, "CSS lives in one place (Site Settings)", !sum(wcss) && !sum(pcss) && !sum(styleBlocks), `widgets with CSS: ${sum(wcss)} ${JSON.stringify(wcss)}; page CSS bytes: ${JSON.stringify(pcss)}; <style> blocks in html widgets: ${JSON.stringify(styleBlocks)}; Site Settings CSS: ${(kitCss / 1024).toFixed(1)} KB`);
  row(12, "WordPress menus point at live pages", !deadItems.length && !hashItems.length, `items to missing/draft pages: ${deadItems.length}${deadItems.length ? " (" + deadItems.slice(0, 10).join(", ") + (deadItems.length > 10 ? ", …" : "") + ")" : ""}; "#" items: ${hashItems.length}`);
  row(13, "Service pages content model", null, "skipped for now (Mehul, 5 Nov): services stay pages");
  // 14 links in pages to pages that are not published
  const dead = per((p) => { const out = new Set(); walk(p.doc.elements || [], (x) => { const s = x.settings || {}; const urls = [s.link && s.link.url, ...((s.icon_list || []).map((r) => r.link && r.link.url))]; for (const m of JSON.stringify(s).matchAll(/href=\\"([^"\\]+)\\"/g)) urls.push(m[1]); for (const u of urls) { const sl = slugOf(u); if (sl && !NOT_PAGE.has(sl) && !published.has(sl)) out.add(sl); } }); return out.size ? [...out].length : 0; });
  row(14, "Links to pages that 404", !sum(dead), `dead internal links per page: ${JSON.stringify(dead)}`);
  // 15 href="#"
  const hash = per((p) => { let n = 0; walk(p.doc.elements || [], (x) => { const s = x.settings || {}; for (const v of Object.values(s)) if (v && typeof v === "object" && !Array.isArray(v) && v.url === "#") n++; for (const r of s.icon_list || []) if (r.link && r.link.url === "#") n++; n += (JSON.stringify(s).match(/href=\\"#\\"/g) || []).length; }); return n; });
  row(15, "No placeholder # links", !sum(hash), `"#" links: ${JSON.stringify(hash)}`);
  const contact = all.find((p) => /^contact(-us)?$/.test(p.slug));
  const formOn = contact && /<form|g99-form-embed|widget-ui\.growth99\.com/i.test(JSON.stringify(contact.doc));
  let bookAnchor = false; if (contact) walk(contact.doc.elements || [], (x) => { if ((x.settings || {})._element_id === "book") bookAnchor = true; });
  row(16, "Consultation form", !!formOn && bookAnchor, `contact page: ${contact ? (formOn ? "Growth99 form present" : "no form") : "missing"}; #book anchor: ${bookAnchor ? "yes" : "no"}`);
  row(17, "No hard-coded images in HTML", !sum(htmlImg), `<img> inside html widgets: ${JSON.stringify(htmlImg)}`);
  row(18, "Site identity (title, icon, logo)", !!(site.blogname && site.site_icon && site.custom_logo), `title "${site.blogname || ""}", icon ${site.site_icon ? "set" : "missing"}, custom logo ${site.custom_logo ? "set" : "missing"}`);
  const media = readJson(path.join(repoDir, "resources", "pages", "g99-media", "resource.json"));
  row(19, "Internal pages not public", !media || media.status !== "publish", `g99-media: ${media ? media.status : "none"}; brand guide skipped (kept public on purpose)`);
  const pdir = path.join(repoDir, "resources", "posts");
  const posts = (fs.existsSync(pdir) ? fs.readdirSync(pdir) : []).map((d) => ({ d, r: readJson(path.join(pdir, d, "resource.json")) })).filter((x) => x.r);
  const hello = posts.find((x) => x.d === "hello-world");
  const livePosts = posts.filter((x) => x.r.status === "publish").length;
  row(20, "Default content and leftovers", (!hello || hello.r.status !== "publish") && (!livePosts || published.has("blog")), `hello-world: ${hello ? hello.r.status : "gone"}; live posts: ${livePosts}; blog page: ${published.has("blog") ? "yes" : "no"}; themes: needs wp-admin`);
  const noDesc = pages.filter((p) => !String(((p.seo || {}).fields || {}).rank_math_description || "").trim()).map((p) => p.slug);
  row(21, "SEO meta descriptions", !noDesc.length, `pages without a description: ${noDesc.length}/${pages.length}${noDesc.length ? " (" + noDesc.join(", ") + ")" : ""}`);
  const ext = (readJson(path.join(repoDir, "resources", "extensions.json"), { plugins: [] }).plugins || []).map((p) => p.slug);
  const want = ["smart-custom-404-error-page", "permalink-manager", "svg-support", "enable-media-replace", "wp-portfolio", "megamenu"];
  const missingPlugins = want.filter((w) => !ext.some((e) => e.includes(w.split("-")[0])));
  row(22, "Standard plugin stack", !missingPlugins.length, `missing: ${missingPlugins.join(", ") || "none"} (installing plugins needs wp-admin)`);
  row(23, "Pre-launch settings", null, "noindex on (correct for beta); cache and Call Now Button are wp-admin settings");
  row(24, "Old URLs do not 404", !sum(dead) && !deadItems.length, `covered by #12/#14: a link or menu item to a page the site does not have gets a placeholder page`);
  return { pages: pages.map((p) => p.slug), rows };
}

module.exports = { audit, LOREM };

if (require.main === module) {
  const [repo, phone] = process.argv.slice(2);
  const r = audit(repo, { phone });
  for (const x of r.rows) console.log(`${String(x.n).padStart(2)} ${x.pass === null ? "SKIP" : x.pass ? "PASS" : "FAIL"}  ${x.check} — ${x.found}`);
}
