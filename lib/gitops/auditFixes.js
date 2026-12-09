// The Drip Docx build audit (3 Nov 2026), fixed after the site standard pass: each function takes the push's
// compiled resources (a Map of repo-relative path → JSON text) and leaves them the way the audit asks. Nothing
// here stops a ship (Mehul, 5 Nov): what cannot be fixed is reported in the job's warnings.
"use strict";
const fs = require("fs");
const path = require("path");
const cheerio = require("cheerio");
const { usePhone } = require("./sitePhone");

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
function walk(node, fn, parent = null) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, fn, parent));
  if (!node || typeof node !== "object") return;
  fn(node, parent);
  for (const c of node.elements || []) walk(c, fn, node);
}
const docsIn = (files, re) => [...files.keys()].filter((k) => re.test(k));
const PAGE_DOC = /^resources\/pages\/[^/]+\/elementor\.json$/;
const TPL_DOC = /^resources\/templates\/[^/]+\/elementor\.json$/;
const get = (files, rel) => JSON.parse(files.get(rel));
const put = (files, rel, doc) => files.set(rel, JSON.stringify(doc, null, 4));
const plain = (s) => String(s || "").replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&amp;/g, " ").replace(/\s+/g, " ").trim();
const LOREM = /\blorem ipsum\b|\bdolor sit amet\b|\bconsectetur adipiscing\b/i;
const idHex = (s) => require("crypto").createHash("md5").update(String(s)).digest("hex").slice(0, 7);

/** The repo's resources not in this push yet (earlier ships' pages), loaded so every pass sees the whole site. */
function loadRepo(files, repoDir, re) {
  const base = path.join(repoDir, "resources");
  (function scan(dir, rel) {
    for (const d of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) scan(path.join(dir, d.name), r);
      else if (re.test("resources/" + r) && !files.has("resources/" + r)) files.set("resources/" + r, fs.readFileSync(path.join(dir, d.name), "utf8"));
    }
  })(base, "");
}
const statusOf = (files, slug) => { const rel = `resources/pages/${slug}/resource.json`; return files.has(rel) ? (get(files, rel).status || "") : null; };
const slugOf = (u) => { const m = String(u || "").replace(/\{\{SITE_URL\}\}|https?:\/\/[^/]+/g, "").match(/^\/([a-z0-9-]+)\/?(?:[#?].*)?$/i); return m ? m[1] : null; };

// ----------------------------------------------------------- #1 one header ---
/**
 * A page's own copy of the site header's strip (the mockup's "Vienna, VA studio · 703-677-1103" bar, placed at the
 * top of the page as a saved section) and its own copy of the footer's copyright line: the site header and footer
 * templates already show both on every page. Then every phone number that is not the site's becomes the site's.
 */
function oneHeader(files, { phone = null, keep = [] } = {}) {
  const notes = [];
  if (!files.has("resources/templates/g99-header/elementor.json")) return notes;
  const tplById = new Map();
  for (const rel of docsIn(files, /^resources\/templates\/[^/]+\/resource\.json$/)) { const r = get(files, rel); if (r.wp_post_id) tplById.set(Number(r.wp_post_id), rel.replace(/resource\.json$/, "elementor.json")); }
  const textOf = (el) => {
    let t = "";
    walk(el, (x) => {
      const s = x.settings || {};
      t += " " + plain([s.title, s.editor, s.text, s.html, ...((s.icon_list || []).map((r) => r.text))].filter(Boolean).join(" "));
      if (x.widgetType === "template") { const rel = tplById.get(Number(s.template_id)); if (rel && files.has(rel)) t += " " + textOf({ elements: get(files, rel).elements || [] }); }
    });
    return t.trim();
  };
  const hasHeading = (el) => { let h = false; walk(el, (x) => { if (x.widgetType === "heading" && /^h[1-3]$/.test((x.settings || {}).header_size || "h2")) h = true; }); return h; };
  const isStrip = (el) => { const t = textOf(el); return t.split(" ").length <= 40 && !hasHeading(el) && (/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}/.test(t) || /\b(studio|hours|mon|open)\b/i.test(t)); };
  const isCopyright = (el) => { const t = textOf(el); return t.split(" ").length <= 25 && /©|&copy;|all rights reserved/i.test(t); };
  for (const rel of docsIn(files, PAGE_DOC)) {
    const doc = get(files, rel), slug = rel.split("/")[2];
    const before = (doc.elements || []).length;
    // Only above the first heading section (the hero), and only at the end for the copyright.
    const firstHero = (doc.elements || []).findIndex((e) => hasHeading(e));
    doc.elements = (doc.elements || []).filter((e, i) => !((firstHero < 0 || i < firstHero) && isStrip(e)) && !(i === doc.elements.length - 1 && isCopyright(e)));
    if (doc.elements.length !== before) { put(files, rel, doc); notes.push(`${slug}: ${before - doc.elements.length} copy of the site header/footer removed`); }
  }
  if (phone) {
    let swapped = 0;
    for (const rel of [...docsIn(files, PAGE_DOC), ...docsIn(files, TPL_DOC)]) {
      const r = usePhone(files.get(rel), phone, keep);   // the design's other kept numbers (a fax line) stay
      if (r.swapped.length) { files.set(rel, r.text); swapped++; }
    }
    if (swapped) notes.push(`site phone on ${swapped} document(s)`);
  }
  return notes;
}

// ------------------------------------------------- #4 template widgets that exist ---
function realTemplates(files) {
  const ids = new Set();
  for (const rel of docsIn(files, /^resources\/templates\/[^/]+\/resource\.json$/)) { const r = get(files, rel); if (r.wp_post_id && r.status === "publish") ids.add(String(r.wp_post_id)); }
  let gone = 0;
  for (const rel of docsIn(files, PAGE_DOC)) {
    const doc = get(files, rel);
    let n = 0;
    const prune = (els) => (els || []).filter((e) => {
      if (e.widgetType === "template" && !ids.has(String((e.settings || {}).template_id))) { n++; return false; }
      if (e.elements) e.elements = prune(e.elements);
      return !(e.elType === "container" && n && !(e.elements || []).length && /^(Section|CTA|Instagram): /.test(String((e.settings || {})._title || "")));
    });
    doc.elements = prune(doc.elements);
    if (n) { put(files, rel, doc); gone += n; }
  }
  return gone ? [`${gone} Template widget(s) to a template the site does not have removed`] : [];
}

// ------------------------------------------------------- #3 one page template ---
function oneTemplate(files) {
  let n = 0;
  for (const rel of docsIn(files, /^resources\/pages\/[^/]+\/resource\.json$/)) {
    const r = get(files, rel);
    if (!["elementor_header_footer", "elementor_canvas"].includes(r.page_template)) continue;
    r.page_template = "default";
    files.set(rel, JSON.stringify(r, null, 4) + "\n");
    const d = rel.replace(/resource\.json$/, "elementor.json");
    if (files.has(d)) { const doc = get(files, d); doc.document_settings = { ...(doc.document_settings || {}), hide_title: "yes" }; put(files, d, doc); }
    n++;
  }
  return n ? [`${n} page(s) moved to the Default template`] : [];
}

// ------------------------------------------- #5 #11 #17 html widgets → native ---
// An html widget that is only a <style> block: its CSS goes to Site Settings. One that is markup (a section kept
// as html): headings, paragraphs and links become a Text Editor, every <img> its own Image widget. Embeds that
// need their markup as written (scripts, iframes, forms, video, the Growth99 form) stay html.
const EMBED = /<(script|iframe|form|input|select|textarea|video|object|embed|svg)\b|data-g99-form|g99-form-embed/i;
function nativeHtml(files, { toKit = true } = {}) {
  const notes = [];
  const seen = new Set();
  let css = "", styles = 0, converted = 0, images = 0;
  for (const rel of [...docsIn(files, PAGE_DOC), ...docsIn(files, TPL_DOC)]) {
    if (/default-kit/.test(rel)) continue;
    const doc = get(files, rel);
    let changed = false;
    const fix = (els) => {
      const out = [];
      for (const e of els || []) {
        if (e.widgetType !== "html") { if (e.elements) e.elements = fix(e.elements); out.push(e); continue; }
        let h = String((e.settings || {}).html || "");
        const blocks = [...h.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1].trim()).filter(Boolean);
        // No kit to move them to: the <style> blocks stay where they are (removing them lost the page's styles).
        if (blocks.length && toKit) { for (const b of blocks) if (!seen.has(b)) { seen.add(b); css += b + "\n"; } styles++; changed = true; h = h.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ""); }
        const rest = h.replace(/<div hidden data-g99-css>\s*<\/div>/gi, "").trim();
        if (EMBED.test(rest)) { e.settings.html = rest; out.push(e); continue; }
        if (!plain(rest) && !/<img\b/i.test(rest)) { changed = true; continue; }   // nothing left to show
        const $ = cheerio.load(`<div id="g99root">${rest}</div>`, { decodeEntities: false }, false);
        const parts = [];
        let buf = "";
        const flush = () => { if (plain(buf)) parts.push({ t: "text", html: buf.trim() }); buf = ""; };
        const visit = (node) => {
          $(node).contents().each((i, c) => {
            if (c.type === "tag" && c.name === "img") { flush(); parts.push({ t: "img", src: $(c).attr("src") || "", alt: $(c).attr("alt") || "" }); return; }
            if (c.type === "tag" && $(c).find("img").length) {
              // A wrapper around images: keep its own classes on the text around them, take the images out.
              visit(c); return;
            }
            buf += $.html(c);
          });
        };
        visit($("#g99root"));
        flush();
        const repl = parts.map((p, i) => p.t === "img"
          ? { id: idHex(e.id + "img" + i), elType: "widget", widgetType: "image", elements: [], settings: { image: { url: p.src, id: "", alt: /^drop a|placeholder/i.test(p.alt) ? "" : p.alt }, image_size: "full", _title: "Image (was html)" } }
          : { id: idHex(e.id + "txt" + i), elType: "widget", widgetType: "text-editor", elements: [], settings: { editor: p.html, _title: (e.settings || {})._title || "Text (was html)", ...(e.settings.__globals__ ? {} : {}) } });
        images += parts.filter((p) => p.t === "img").length;
        converted++; changed = true;
        out.push(...repl);
      }
      return out;
    };
    doc.elements = fix(doc.elements);
    // A container that only held the CSS widget is empty now.
    doc.elements = (doc.elements || []).filter((e) => !(e.elType === "container" && !(e.elements || []).length && /CSS/i.test(String((e.settings || {})._title || ""))));
    if (changed) put(files, rel, doc);
  }
  if (styles) notes.push(`${styles} <style> block(s) from html widgets moved to Site Settings (${(css.length / 1024).toFixed(1)} KB)`);
  if (converted) notes.push(`${converted} html widget(s) rebuilt as Text Editor${images ? ` + ${images} Image widget(s)` : ""}`);
  return { notes, css };
}

/** #11 Every element's own CSS moves to Site Settings under the element's own class (Elementor prints it on every element). */
// The converter numbers elements the same way on every page (c000050, w000011…), so a rule moved to Site
// Settings as .elementor-element-c000050 styled every page's c000050: Botox Cosmetic's watermark landed on White
// Orchid's Home and About closing sections and pushed both 101px sideways (beta, 18 Nov 2026). Such ids get a
// stable per-document id first, and the document's CSS follows them.
const NUMBERED_ID = /^[a-z]\d{6}$/;
function uniqueIds(doc, rel) {
  const map = new Map();
  walk(doc.elements || [], (el) => { if (el.id && NUMBERED_ID.test(el.id)) { const id = idHex(rel + ":" + el.id); map.set(el.id, id); el.id = id; } });
  if (!map.size) return false;
  const re = new RegExp(`elementor-element-(${[...map.keys()].join("|")})(?![\\w-])`, "g");
  const fix = (s) => String(s).replace(re, (m, id) => `elementor-element-${map.get(id)}`);
  walk(doc.elements || [], (el) => { if (el.settings && typeof el.settings.custom_css === "string") el.settings.custom_css = fix(el.settings.custom_css); });
  if (doc.document_settings && typeof doc.document_settings.custom_css === "string") doc.document_settings.custom_css = fix(doc.document_settings.custom_css);
  return true;
}

function cssToKit(files) {
  let css = "", n = 0;
  for (const rel of [...docsIn(files, PAGE_DOC), ...docsIn(files, TPL_DOC)]) {
    if (/default-kit/.test(rel)) continue;
    const doc = get(files, rel);
    let changed = uniqueIds(doc, rel);
    walk(doc.elements || [], (el) => {
      const s = el.settings || {};
      const c = String(s.custom_css || "").trim();
      if (!c) return;
      css += c.replace(/\bselector\b/g, `.elementor-element.elementor-element-${el.id}`) + "\n";
      delete s.custom_css; n++; changed = true;
    });
    const page = String((doc.document_settings || {}).custom_css || "").trim();
    if (page) { css += page + "\n"; delete doc.document_settings.custom_css; changed = true; }
    if (changed) put(files, rel, doc);
  }
  return { css, notes: n ? [`${n} element(s)' own CSS moved to Site Settings`] : [] };
}

// ------------------------------------------------------- #7 placeholder text ---
function noLorem(files) {
  const notes = [];
  for (const rel of [...docsIn(files, PAGE_DOC), ...docsIn(files, TPL_DOC)]) {
    const doc = get(files, rel);
    let n = 0;
    const prune = (el) => {
      if (!el.elements) return;
      // A Nested Accordion/Tabs item is a title in the widget's list plus a child container at the same index.
      if (["nested-accordion", "nested-tabs"].includes(el.widgetType)) {
        const key = el.widgetType === "nested-accordion" ? "items" : "tabs";
        const items = (el.settings || {})[key] || [];
        const keep = items.map((it, i) => !LOREM.test(JSON.stringify(it)) && !LOREM.test(JSON.stringify((el.elements || [])[i] || {})));
        if (keep.some((k) => !k)) {
          n += keep.filter((k) => !k).length;
          el.settings[key] = items.filter((_, i) => keep[i]);
          el.elements = (el.elements || []).filter((_, i) => keep[i] !== false);
        }
      }
      el.elements = el.elements.filter((c) => {
        if (c.elType === "widget" && !["nested-accordion", "nested-tabs"].includes(c.widgetType) && LOREM.test(JSON.stringify(c.settings || {}))) { n++; return false; }
        return true;
      });
      el.elements.forEach(prune);
    };
    const root = { elements: doc.elements || [] };
    prune(root);
    // A section left with no widget at all (its only text was placeholder) goes too.
    const empty = (e) => { let w = 0; walk(e, (x) => { if (x.elType === "widget") w++; }); return !w; };
    doc.elements = root.elements.filter((e) => !(e.elType === "container" && empty(e)));
    if (n) { put(files, rel, doc); notes.push(`${rel.split("/")[2]}: ${n} placeholder (lorem ipsum) item(s) removed`); }
  }
  return notes;
}

// --------------------------------------------------- #9 #10 fonts from the kit ---
/** The kit's heading font is the one the pages' headings use (the design styles its h1 by class, not by tag). */
function kitFonts(files, kitRel) {
  if (!kitRel || !files.has(kitRel)) return [];
  const count = new Map();
  for (const rel of docsIn(files, PAGE_DOC)) walk(get(files, rel).elements || [], (x) => {
    if (x.widgetType !== "heading") return;
    const f = (x.settings || {}).typography_font_family;
    if (f) count.set(f, (count.get(f) || 0) + 1);
  });
  const top = [...count].sort((a, b) => b[1] - a[1])[0];
  if (!top) return [];
  const kit = get(files, kitRel), ds = kit.document_settings || (kit.document_settings = {});
  const head = top[0];
  let changed = false;
  for (const t of ds.system_typography || []) if (["primary", "secondary"].includes(t._id) && t.typography_font_family !== head) { t.typography_font_family = head; changed = true; }
  for (const h of ["h1", "h2", "h3", "h4", "h5", "h6"]) if (ds[`${h}_typography_font_family`] !== head) { ds[`${h}_typography_typography`] = "custom"; ds[`${h}_typography_font_family`] = head; changed = true; }
  if (changed) put(files, kitRel, kit);
  return changed ? [`Site Kit heading font: ${head}`] : [];
}

/**
 * Typography the widgets type in: every group linked to a kit preset (or, when none, to the system font it
 * uses) carries only the global. The preset holds the same family, size and weight (siteStandard.buildKit groups
 * by them), so the page looks the same and a font change in the kit reaches every widget.
 */
function globalTypography(files, kitRel) {
  if (!kitRel || !files.has(kitRel)) return [];
  const ds = get(files, kitRel).document_settings || {};
  const presets = [...(ds.custom_typography || []), ...(ds.system_typography || [])];
  const byFamily = new Map();
  for (const id of ["text", "primary", "accent", "secondary"]) { const t = (ds.system_typography || []).find((x) => x._id === id); if (t && !byFamily.has(t.typography_font_family)) byFamily.set(t.typography_font_family, id); }
  const SUFFIX = ["font_family", "font_size", "font_weight", "text_transform", "font_style", "line_height", "letter_spacing", "word_spacing", "text_decoration"];
  let typed = 0, linked = 0;
  const best = (fam, size, weight) => presets.filter((p) => p.typography_font_family === fam)
    .sort((a, b) => Math.abs((Number((a.typography_font_size || {}).size) || 16) - size) + (String(a.typography_font_weight || "400") === weight ? 0 : 50)
      - Math.abs((Number((b.typography_font_size || {}).size) || 16) - size) - (String(b.typography_font_weight || "400") === weight ? 0 : 50))[0];
  for (const rel of [...docsIn(files, PAGE_DOC), ...docsIn(files, TPL_DOC)]) {
    if (rel === kitRel) continue;
    const doc = get(files, rel);
    let changed = false;
    walk(doc.elements || [], (el) => {
      const s = el.settings || {};
      for (const k of Object.keys(s)) {
        const m = k.match(/^(.*)typography_font_family$/);
        if (!m || !s[k]) continue;
        const p = m[1], g = s.__globals__ || (s.__globals__ = {});
        if (!g[`${p}typography_typography`]) {
          const size = Number((s[`${p}typography_font_size`] || {}).size) || 16, w = String(s[`${p}typography_font_weight`] || "400");
          const pick = best(s[k], size, w);
          const id = pick ? pick._id : byFamily.get(s[k]);
          if (!id) continue;
          g[`${p}typography_typography`] = `globals/typography?id=${id}`; linked++;
        }
        // Responsive sizes a widget sets for tablet/phone stay: the kit preset has one size per breakpoint at most.
        for (const x of SUFFIX) if (x === "font_family") { delete s[`${p}typography_${x}`]; typed++; }
        changed = true;
      }
    });
    if (changed) put(files, rel, doc);
  }
  return typed ? [`${typed} typed font famil${typed === 1 ? "y" : "ies"} replaced by the kit's global typography${linked ? ` (${linked} newly linked)` : ""}`] : [];
}

// ------------------------------------------------- #6 #12 #14 #15 #24 links ---
/**
 * Links that go nowhere. "#" on a button → the contact page (every "#" CTA on Drip Docx was a booking button);
 * any other "#" link is dropped. A link to a page the site has as a draft (a teammate took it off the beta) or
 * does not have at all: a menu item goes, a link in a page points at the Services page. Menu parents with "#"
 * point at their hub page ("Skin Treatments" → /skin-services/), else at their first child.
 */
function liveLinks(files, { contactPath = "/contact/" } = {}) {
  const notes = [];
  const pageOk = (slug) => slug === null || ["", "home", "blog", "wp-admin", "feed"].includes(slug) || statusOf(files, slug) === "publish";
  let hashFixed = 0, deadFixed = 0;
  const fixUrl = (link, isButton) => {
    if (!link || typeof link !== "object" || typeof link.url !== "string") return;
    const u = link.url.trim();
    if (u === "#" || u === "") { if (u === "#") { link.url = isButton ? "{{SITE_URL}}" + contactPath : ""; hashFixed++; } return; }
    const slug = slugOf(u);
    // A button still has somewhere useful to go (booking); any other link to a page the site does not have is dropped.
    if (slug && !pageOk(slug)) { link.url = isButton ? "{{SITE_URL}}" + contactPath : ""; deadFixed++; }
  };
  for (const rel of [...docsIn(files, PAGE_DOC), ...docsIn(files, TPL_DOC)]) {
    const doc = get(files, rel);
    const before = JSON.stringify(doc);
    walk(doc.elements || [], (el) => {
      const s = el.settings || {};
      fixUrl(s.link, el.widgetType === "button");
      for (const r of s.icon_list || []) fixUrl(r.link, false);
      for (const k of ["editor", "title", "description_text"]) {
        if (typeof s[k] !== "string") continue;
        s[k] = s[k].replace(/<a\b([^>]*)\bhref="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g, (m, a, u, b, inner) => {
          if (u === "#") { hashFixed++; return `<a${a}href="${contactPath}"${b}>${inner}</a>`; }
          const slug = slugOf(u);
          if (slug && !pageOk(slug)) { deadFixed++; return inner; }
          return m;
        });
      }
    });
    if (JSON.stringify(doc) !== before) put(files, rel, doc);
  }
  if (hashFixed) notes.push(`${hashFixed} "#" link(s) fixed`);
  if (deadFixed) notes.push(`${deadFixed} link(s) to pages not on the site removed (buttons go to ${contactPath})`);

  if (files.has("resources/menus.json")) {
    const menus = get(files, "resources/menus.json");
    let gone = 0, parents = 0;
    const hubFor = (it) => {
      const word = String(it.title || "").toLowerCase().split(/\s+/)[0].replace(/[^a-z]/g, "");
      return ["skin", "wellness", "laser", "injection", "weight", "hair"].includes(word)
        ? [`${word}-services`, `${word}s`, word].find((s) => statusOf(files, s) === "publish") || null : null;
    };
    for (const m of menus.menus || []) {
      const items = m.items || [];
      // Only links to Pages are judged: an item for another post type (a WP Portfolio item) has no folder under
      // resources/pages, and the importer binds it by its git_id. Twin Cities Periodontics, 9 Dec 2026: the 11
      // Portfolio links under Services read as "pages not on the site" and were removed from the menu.
      const dead = new Set(items.filter((it) => {
        if (it.type === "post_type" && it.object && it.object !== "page") return false;
        const s = it.object_slug || slugOf(it.url); return s && !pageOk(s);
      }).map((it) => it.source_id));
      // A parent whose children all went, and which itself goes nowhere, goes too.
      for (;;) {
        const before = dead.size;
        for (const it of items) {
          if (dead.has(it.source_id)) continue;
          const kids = items.filter((k) => k.parent_source_id === it.source_id);
          const nowhere = /^(\{\{SITE_URL\}\})?#?$/.test(String(it.url || "")) && it.type === "custom";
          if (nowhere && !hubFor(it) && kids.length && kids.every((k) => dead.has(k.source_id))) dead.add(it.source_id);
        }
        if (dead.size === before) break;
      }
      gone += dead.size;
      m.items = items.filter((it) => !dead.has(it.source_id));
      for (const it of m.items) {
        if (it.type !== "custom" || !/^(\{\{SITE_URL\}\})?#?$/.test(String(it.url || ""))) continue;
        const hub = hubFor(it);
        const kid = m.items.find((k) => k.parent_source_id === it.source_id);
        const to = hub ? `/${hub}/` : kid ? String(kid.url || "").replace(/\{\{SITE_URL\}\}/, "") || null : null;
        if (to) { it.url = "{{SITE_URL}}" + to; parents++; }
      }
    }
    if (gone || parents) { files.set("resources/menus.json", JSON.stringify(menus, null, 4) + "\n"); }
    if (gone) notes.push(`${gone} menu item(s) to pages not on the site removed`);
    if (parents) notes.push(`${parents} "#" menu parent(s) now open their hub page`);
  }
  return notes;
}

// --------------------------------------------------------- #16 the form ---
/**
 * The contact page with no form gets the business's Growth99 form (from the product service, via TED's
 * /g99-form: an embed whose only per-client part is the business id), in a section with the "book" anchor that
 * every "Book a consultation" button links to. A ship from HTML adds it before conversion
 * (restylePrep.ensureContactForm); this covers pages already on the site.
 */
function contactForm(files, form) {
  if (!form || !form.embedHtml) return [];
  const slug = ["contact", "contact-us"].find((s) => statusOf(files, s) === "publish");
  const rel = slug && `resources/pages/${slug}/elementor.json`;
  if (!rel || !files.has(rel) || /<form\b|data-g99-form|g99-form-embed|widget-ui\.growth99\.com/i.test(files.get(rel))) return [];
  // A form inside a saved section the page shows (a "template" widget) is the page's form too: Magnolia's contact
  // form moved into section 990910 and this step added a second one below it (9 Nov 2026). A saved section that
  // is not in this push cannot be looked into, so no form is added then either.
  const FORM = /<form\b|data-g99-form|g99-form-embed|widget-ui\.growth99\.com/i;
  const usedIds = [...String(files.get(rel)).matchAll(/"template_id"\s*:\s*"?(\d+)"?/g)].map((m) => m[1]);
  if (usedIds.length) {
    const byId = new Map();
    for (const [r, txt] of files) {
      const m = r.match(/^resources\/templates\/([^/]+)\/resource\.json$/);
      if (!m) continue;
      try { const wid = String(JSON.parse(txt).wp_post_id || ""); if (wid) byId.set(wid, `resources/templates/${m[1]}/elementor.json`); } catch (e) { /* not JSON */ }
    }
    for (const tid of usedIds) {
      const doc = byId.get(tid);
      if (!doc || !files.has(doc)) return [`${slug}: form not added (the page shows saved section ${tid}, which this push does not carry)`];
      if (FORM.test(files.get(doc))) return [];
    }
  }
  const doc = get(files, rel);
  let anchored = false;
  walk(doc.elements || [], (x) => { if ((x.settings || {})._element_id === "book") anchored = true; });
  const section = { id: idHex(slug + "form"), elType: "container", isInner: false, elements: [
    { id: idHex(slug + "formh"), elType: "widget", widgetType: "heading", elements: [], settings: { title: "Book a consultation", header_size: "h2", align: "center",
      __globals__: { typography_typography: "globals/typography?id=primary", title_color: "globals/colors?id=text" } } },
    { id: idHex(slug + "formw"), elType: "widget", widgetType: "html", elements: [], settings: { _title: "Growth99 form", html: `<div class="g99-form-embed" data-g99-form="contact">${form.embedHtml}</div>` } },
  ], settings: { _title: "Consultation form", ...(anchored ? {} : { _element_id: "book" }), flex_direction: "column", content_width: "boxed", boxed_width: { unit: "px", size: 760, sizes: [] },
    padding: { unit: "px", top: "72", right: "16", bottom: "72", left: "16", isLinked: false }, flex_gap: { unit: "px", size: 24, column: "24", row: "24" } } };
  // Before the closing consultation band when the page ends with one, else last.
  const els = doc.elements || [];
  const last = els[els.length - 1];
  const beforeCta = last && /consultation|section: /i.test(String((last.settings || {})._title || "")) ? els.length - 1 : els.length;
  els.splice(beforeCta, 0, section);
  doc.elements = els;
  put(files, rel, doc);
  return [`${slug}: Growth99 form added (${form.formName || "form " + form.formId}, business ${form.businessId})`];
}

// --------------------------------------------------------- #8 dynamic tags ---
/**
 * An inner page's H1 reads the page's excerpt (the Post Excerpt tag, as the team's page-title banner does), and the
 * excerpt is set to the same words, so the page looks the same and the headline is edited in one place. The
 * excerpt keeps the headline's inline markup (<em>, <br>): the tag prints it through wp_kses_post.
 */
function dynamicTitles(files) {
  let n = 0;
  for (const rel of docsIn(files, PAGE_DOC)) {
    const slug = rel.split("/")[2], resRel = rel.replace(/elementor\.json$/, "resource.json");
    if (slug === "home" || !files.has(resRel) || get(files, resRel).status !== "publish") continue;
    const doc = get(files, rel);
    let has = false, h1 = null;
    walk(doc.elements || [], (x) => {
      if (x.settings && x.settings.__dynamic__ && Object.keys(x.settings.__dynamic__).length) has = true;
      if (!h1 && x.widgetType === "heading" && (x.settings || {}).header_size === "h1") h1 = x;
    });
    if (has || !h1 || !plain(h1.settings.title)) continue;
    const words = String(h1.settings.title).trim();
    h1.settings.__dynamic__ = { title: `[elementor-tag id="${idHex(slug + "h1")}" name="post-excerpt" settings="${encodeURIComponent(JSON.stringify({}))}"]` };
    put(files, rel, doc);
    const res = get(files, resRel);
    res.excerpt = words;
    files.set(resRel, JSON.stringify(res, null, 4) + "\n");
    n++;
  }
  return n ? [`${n} page headline(s) read from the page (dynamic Post Excerpt tag)`] : [];
}

// ------------------------------------------------------------ #21 SEO ---
/** A page with no meta description gets one from its own first real paragraph (150–160 characters). */
function metaDescriptions(files, siteName = "") {
  let n = 0;
  for (const rel of docsIn(files, /^resources\/pages\/[^/]+\/resource\.json$/)) {
    const res = get(files, rel);
    if (res.status !== "publish") continue;
    const seoRel = rel.replace(/resource\.json$/, "seo.json"), docRel = rel.replace(/resource\.json$/, "elementor.json");
    const seo = files.has(seoRel) ? get(files, seoRel) : { schema_version: 1, provider: "rank_math", fields: {} };
    if (String((seo.fields || {}).rank_math_description || "").trim() || !files.has(docRel)) continue;
    let text = "";
    walk(get(files, docRel).elements || [], (x) => {
      if (text || x.widgetType !== "text-editor") return;
      const t = plain((x.settings || {}).editor);
      if (t.length >= 70 && !LOREM.test(t)) text = t;
    });
    if (!text) text = `${plain(res.excerpt || res.title || "")} from ${siteName || "us"}: treatments, news and answers to common questions.`;
    if (!text) continue;
    let d = text;
    if (d.length > 158) { d = d.slice(0, 157); d = d.slice(0, d.lastIndexOf(" ")).replace(/[,;:\s]+$/, "") + "…"; }
    seo.fields = { ...(seo.fields || {}), rank_math_description: d };
    files.set(seoRel, JSON.stringify(seo, null, 4));
    n++;
  }
  return n ? [`meta description written for ${n} page(s)`] : [];
}

// --------------------------------------------------- #18 #20 site leftovers ---
function siteLeftovers(files, repoDir, warnings = []) {
  const notes = [];
  const sj = path.join(repoDir, "resources", "site.json");
  const site = readJson(sj);
  if (site && !site.custom_logo) {
    // The header's logo: the Site Logo widget, else the first image in the header.
    let ref = null;
    if (files.has("resources/templates/g99-header/elementor.json")) walk(get(files, "resources/templates/g99-header/elementor.json").elements || [], (x) => {
      const id = String(((x.settings || {}).image || {}).id || "");
      if (!ref && /^(theme-site-logo|image)$/.test(x.widgetType || "") && /^media:/.test(id)) ref = id;
    });
    if (ref) { site.custom_logo = ref; fs.writeFileSync(sj, JSON.stringify(site, null, 4)); notes.push(`site logo set (${ref.slice(6)})`); }
    else warnings.push("Site logo not set: the header's logo is not in the Media Library yet (the ship uploads it, then sets it)");
  }
  // Posts that are live need the Blog page that lists them.
  const live = docsIn(files, /^resources\/posts\/[^/]+\/resource\.json$/).filter((r) => get(files, r).status === "publish").length;
  const blogRel = "resources/pages/blog/resource.json";
  if (live && files.has(blogRel) && get(files, blogRel).status !== "publish") {
    files.set(blogRel, JSON.stringify({ ...get(files, blogRel), status: "publish", publication_approved: true }, null, 4) + "\n");
    notes.push(`Blog page published (${live} live post(s))`);
  }
  return notes;
}

/**
 * Run every fix. `repoDir` is the cloned target repo; its pages and templates that this push does not carry are
 * edited too (a page shipped earlier keeps its own copy of the header otherwise). Returns {notes, warnings}.
 */
function applyAuditFixes(files, repoDir, { phone = null, phoneKeep = [], kitRel = null, form = null, kit = true } = {}) {
  loadRepo(files, repoDir, /^resources\/(pages\/[^/]+\/(resource|elementor|seo)\.json|templates\/[^/]+\/(resource|elementor)\.json|posts\/[^/]+\/resource\.json|menus\.json)$/);
  // kit: false — this push does not ship the Site Kit (a ship without the home page, a migration wave: shipScope and
  // keepWaveOnly put the kit back). Nothing may then move to the kit or link to it: Magnolia About, 18 Nov 2026 — 132
  // fonts were replaced by kit presets and the page CSS moved to Site Settings, the kit was put back, and the page
  // went live with no fonts, no colours and no CSS.
  if (!kit) kitRel = null;
  else if (!kitRel) kitRel = docsIn(files, /^resources\/templates\/[^/]+\/resource\.json$/).filter((r) => { const x = get(files, r); return x.elementor_template_type === "kit" && x.is_active_kit; }).map((r) => r.replace(/resource\.json$/, "elementor.json"))[0] || null;
  const notes = [], warnings = [];
  notes.push(...oneHeader(files, { phone, keep: phoneKeep }));
  notes.push(...realTemplates(files));
  notes.push(...oneTemplate(files));
  // CSS leaves a page or template only when it lands in the kit. Without an active kit it stays where it is:
  // Magnolia, 12 Nov 2026 (no kit in the repo) — a migration wave's push emptied the custom CSS of the Services
  // page, the header and the footer, and the CSS went nowhere.
  const hasKit = !!(kitRel && files.has(kitRel));
  const h = nativeHtml(files, { toKit: hasKit }); notes.push(...h.notes);
  notes.push(...noLorem(files));
  notes.push(...kitFonts(files, kitRel));
  notes.push(...globalTypography(files, kitRel));
  const c = hasKit ? cssToKit(files) : { css: "", notes: [] }; notes.push(...c.notes);
  if (!hasKit && kit) warnings.push("No active kit: page and element CSS was left on its pages and templates (not moved to Site Settings)");
  const css = [h.css, c.css].filter(Boolean).join("\n").trim();
  if (css && kitRel && files.has(kitRel)) {
    const kit = get(files, kitRel), ds = kit.document_settings || (kit.document_settings = {});
    const have = String(ds.custom_css || "");
    ds.custom_css = (have.includes(css) ? have : `${have}\n${css}`).trim();
    put(files, kitRel, kit);
  } else if (css) warnings.push(kit ? "CSS from html widgets and elements could not move to Site Settings: no active kit" : "CSS from html widgets could not be kept: this ship does not change Site Settings");
  notes.push(...contactForm(files, form));
  notes.push(...liveLinks(files));
  if (repoDir) notes.push(...siteLeftovers(files, repoDir, warnings));
  notes.push(...dynamicTitles(files));
  notes.push(...metaDescriptions(files, (readJson(path.join(repoDir || "", "resources", "site.json"), {}) || {}).blogname || ""));
  warnings.push("Needs wp-admin (a deploy cannot do it): install Smart Custom 404, Permalink Manager, SVG Support, Enable Media Replace, Mega Menu; delete unused default themes; LiteSpeed cache stays off on the beta");
  return { notes, warnings };
}

module.exports = { contactForm, dynamicTitles, applyAuditFixes, oneHeader, realTemplates, oneTemplate, nativeHtml, cssToKit, noLorem, kitFonts, globalTypography, liveLinks, metaDescriptions, siteLeftovers, loadRepo };
