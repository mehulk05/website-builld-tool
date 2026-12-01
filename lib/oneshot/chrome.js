// Site header + footer as Elementor Pro Theme Builder templates, and the header menu as a real WordPress
// menu shown by Pro's Nav Menu widget (reviewer findings, tedtest 2026-10-09: the one-shot pages carried
// their own header/footer and an html-widget menu).
//
// The agent marks them (PROMPT.md): every page's first top-level element is "Site header" (with a nav-menu
// widget whose menu is MENU_ID), the last is "Site footer". The build saves them and build/menu.json to
// <siteDir>/assets/_chrome.json; the push (Pro sites) writes resources/templates/g99-header|g99-footer,
// resources/menus.json, and ships each page without its own copy, on the elementor_header_footer template.
"use strict";
const fs = require("fs");
const path = require("path");

const MENU_ID = "9001";
const MENU_SLUG = "g99-main";
const HEADER = "Site header", FOOTER = "Site footer";
const TEMPLATES = [
  { slug: "g99-header", title: "Header", type: "header", conditions: ["include/general"] },
  { slug: "g99-footer", title: "Footer", type: "footer", conditions: ["include/general"] },
];

const titled = (el, t) => !!el && ((el.settings || {})._title || "").trim().toLowerCase() === t.toLowerCase();
// A page whose mockup sections were kept as html (sectionFallback.js) starts with a hidden "Kept sections' CSS"
// holder. It is not content: the header is the first element after it (Elevate, restyle-ship-1793292066950:
// home began with the holder, so its marked "Site header" was missed, no templates or menu were made and the
// header's Nav Menu widget showed menu 9001, which did not exist, on every page).
const CSS_HOLDER = "Kept sections' CSS";
function chromeEls(doc) {
  const els = ((doc && doc.elements) || []).filter((e) => !titled(e, CSS_HOLDER));
  return { header: els[0], footer: els[els.length - 1] };
}
function walk(n, fn) {
  if (Array.isArray(n)) return n.forEach((x) => walk(x, fn));
  if (!n || typeof n !== "object") return;
  fn(n);
  for (const v of Object.values(n)) if (v && typeof v === "object") walk(v, fn);
}

/** What is wrong with a page's header/footer for Theme Builder + Nav Menu (empty = fine). */
function chromeProblems(doc) {
  const p = [];
  const { header, footer } = chromeEls(doc);
  if (!titled(header, HEADER)) p.push(`first element is not the "${HEADER}" container`);
  if (!titled(footer, FOOTER)) p.push(`last element is not the "${FOOTER}" container`);
  if (titled(header, HEADER)) {
    let nav = 0, htmlLinks = 0;
    walk(header, (o) => {
      if (o.widgetType === "nav-menu" && String((o.settings || {}).menu) === MENU_ID) nav++;
      if (o.widgetType === "html" && /<a\s[^>]*href/i.test(String((o.settings || {}).html || ""))) htmlLinks++;
    });
    if (!nav) p.push(`header has no nav-menu widget with "menu": "${MENU_ID}"`);
    // One row: the nav-menu's parent container is a non-wrapping row that also holds the logo
    // (tedtest 2026-10-09: menu on its own row under logo + button — two rows on desktop, three on tablet).
    const parentOf = (n, child) => { for (const e of n.elements || []) { if (e === child) return n; const r = parentOf(e, child); if (r) return r; } return null; };
    let menuEl = null;
    walk(header, (o) => { if (!menuEl && o.widgetType === "nav-menu") menuEl = o; });
    const row = menuEl && parentOf(header, menuEl);
    if (row) {
      const s = row.settings || {};
      const dirs = [s.flex_direction, s.flex_direction_tablet || s.flex_direction, s.flex_direction_mobile || s.flex_direction_tablet || s.flex_direction];
      let logo = false;
      walk(row, (o) => { if (o.widgetType === "image" || o.widgetType === "theme-site-logo") logo = true; });
      if (dirs.some((d) => d !== "row") || /^wrap/.test(s.flex_wrap || "") || !logo)
        p.push("header is not one row: put logo, nav-menu and button in one container, flex_direction row on every device, no wrap");
    }
    if (htmlLinks) p.push("header has links in an html widget (use the nav-menu widget)");
  }
  if (titled(footer, FOOTER)) {
    let htmlLinks = 0;
    walk(footer, (o) => { if (o.widgetType === "html" && /<a\s[^>]*href/i.test(String((o.settings || {}).html || ""))) htmlLinks++; });
    if (htmlLinks) p.push("footer has links in an html widget (use icon-list or text widgets)");
  }
  return p;
}

/** The header + footer of the home document and the menu, saved for the push. Null when not marked. */
function saveChrome(siteDir, homeDoc, menu) {
  if (!homeDoc || chromeProblems(homeDoc).some((x) => /first element|last element/.test(x))) return null;
  const { header, footer } = chromeEls(homeDoc);
  const chrome = { header, footer, css: (homeDoc.document_settings || {}).custom_css || "", menu: Array.isArray(menu) ? menu : [] };
  fs.mkdirSync(path.join(siteDir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(siteDir, "assets", "_chrome.json"), JSON.stringify(chrome, null, 2));
  return chrome;
}
function loadChrome(siteDir) {
  try { return JSON.parse(fs.readFileSync(path.join(siteDir, "assets", "_chrome.json"), "utf8")); } catch (e) { return null; }
}

/** A page document without its own header/footer (they come from the templates). */
function stripChrome(doc) {
  // By title, not position: the push may prepend a CSS block (withInlineCss).
  const els = (doc.elements || []).filter((e) => !titled(e, HEADER) && !titled(e, FOOTER));
  return { ...doc, elements: els };
}

/** build/menu.json → resources/menus.json (g99-control MenuConfig format). */
// Labels stay the client's own, except shouting: NUVO's live menu writes "HOME" and "SHOP" next to
// "Conditions" and "About Us", and the beta header copied that verbatim (tedtest, 12 Oct 2026). When the
// menu mixes all-caps labels with normal ones, the all-caps ones become Title Case; a menu that is all caps
// is the client's style and stays. Short all-caps words inside a label (IV, HRT, FAQ) are kept as acronyms.
const SMALL_WORDS = new Set(["a", "an", "and", "the", "of", "or", "to", "in", "on", "at", "for", "by", "with"]);
// Short words that are words, not acronyms.
const SHORT_WORDS = new Set(["us", "me", "my", "our", "new", "all", "spa", "day", "men", "art", "eye", "lip", "leg", "arm", "fat", "top", "you", "why", "who", "how"]);
const isShouting = (l) => /[A-Z]{2}/.test(l) && l === l.toUpperCase() && l !== l.toLowerCase();
function titleCase(label) {
  return String(label).split(/(\s+)/).map((w, i) => {
    const bare = w.replace(/[^A-Za-z]/g, "");
    if (!bare) return w;
    const lower = bare.toLowerCase();
    if (SMALL_WORDS.has(lower)) return i === 0 ? w.charAt(0) + w.slice(1).toLowerCase() : w.toLowerCase();
    if (bare.length <= 3 && !SHORT_WORDS.has(lower)) return w;
    return w.replace(/[A-Za-z][A-Za-z'’]*/g, (x) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase());
  }).join("");
}
/** The menu tree with all-caps labels title-cased when the menu mixes them with normal case. */
function normaliseMenuCase(menu) {
  const labels = [];
  const walk = (list) => { for (const it of list || []) { if (/[A-Za-z]/.test(String(it.label || ""))) labels.push(String(it.label)); walk(it.children); } };
  walk(menu);
  const mixed = labels.some(isShouting) && labels.some((l) => !isShouting(l));
  const fix = (list) => (list || []).map((it) => ({ ...it, label: mixed && isShouting(String(it.label || "")) ? titleCase(it.label) : it.label,
    ...(it.children ? { children: fix(it.children) } : {}) }));
  return fix(menu);
}

function menusDoc(menu) {
  menu = normaliseMenuCase(menu);
  const items = [];
  let id = 90010, order = 1;
  const url = (it) => {
    const h = String(it.href || "#");
    if (/^https?:\/\//i.test(h) || h === "#" || h.startsWith("#") || /^(mailto|tel):/i.test(h)) return h;
    return "{{SITE_URL}}" + (h.startsWith("/") ? h : "/" + h);
  };
  const add = (list, parent) => {
    for (const it of list || []) {
      const sid = id++;
      items.push({ source_id: sid, parent_source_id: parent, menu_order: order++, title: String(it.label || ""), url: url(it),
        type: "custom", object: "custom", object_git_id: null, object_slug: null, target: it.external ? "_blank" : "",
        attr_title: "", description: "", classes: [], xfn: "", elementskit_settings: null });
      add(it.children, sid);
    }
  };
  add(menu, 0);
  return { schema_version: 1, source_url: "{{SITE_URL}}",
    menus: [{ source_id: Number(MENU_ID), slug: MENU_SLUG, name: "Main menu (Growth99)", description: "", locations: [], items }] };
}

// Pages that are not services: they get their own top-level menu entry (or none).
const CORE_SLUGS = ["home", "about", "services", "contact"];
const NOT_IN_MENU = new Set(["home", "sample-page", "privacy-policy", "terms-of-use", "terms-and-conditions", "accessibility-statement", "thank-you", "g99-media"]);

/**
 * A menu built from the pages themselves, for when the agent sent none. Aesthetics Montecito (11 Oct 2026):
 * build/menu.json was empty, resources/menus.json shipped with no menu, and the Nav Menu widget on every core
 * page pointed at menu 9001 that did not exist, so the pages showed no header.
 * About · Services (every other page under it) · Contact, labelled with each page's title.
 */
function menuFromPages(files) {
  const pages = [];
  for (const [rel, content] of files) {
    const m = rel.match(/^resources\/pages\/([^/]+)\/resource\.json$/);
    if (!m || NOT_IN_MENU.has(m[1])) continue;
    let title = m[1];
    try { title = String(JSON.parse(content).title || m[1]); } catch { /* slug as label */ }
    // "Aesthetics Montecito | Botox & Neurotoxins in Santa Barbara" -> "Botox & Neurotoxins in Santa Barbara"
    title = title.replace(/^[^|]*\|\s*/, "").replace(/\s+[–-]\s+.*$/, "").trim() || m[1];
    pages.push({ slug: m[1], label: title });
  }
  // Page titles are SEO titles: "Dermal Fillers in Santa Barbara", "Botox & Neurotoxins, Santa Barbara".
  // A place that ends two or more titles is the city, not part of the treatment's name.
  const tails = new Map();
  for (const p of pages) {
    const m = p.label.match(/(?:,|\s+in)\s+([A-Z][\w.' -]+)$/);
    if (m) tails.set(m[1], (tails.get(m[1]) || 0) + 1);
  }
  const city = [...tails].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).map(([c]) => c)[0];
  if (city) {
    const esc = city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const p of pages) p.label = p.label.replace(new RegExp(`(?:,|\\s+in)\\s+${esc}$`), "").trim() || p.label;
  }
  for (const p of pages) if (p.slug === "about") p.label = "About"; else if (p.slug === "contact") p.label = "Contact";
  const by = new Map(pages.map((p) => [p.slug, p]));
  const item = (p) => ({ label: p.label, href: `/${p.slug}/` });
  const services = pages.filter((p) => !CORE_SLUGS.includes(p.slug)).sort((a, b) => a.label.localeCompare(b.label));
  const menu = [];
  if (by.has("about")) menu.push(item(by.get("about")));
  if (by.has("services")) menu.push({ ...item(by.get("services")), label: "Services", children: services.map(item) });
  else menu.push(...services.map(item));
  if (by.has("contact")) menu.push(item(by.get("contact")));
  return menu;
}

/**
 * The push's part, into a compiled `files` map: templates + menus (unless pagesOnly) and every page shipped
 * without its own header/footer on the elementor_header_footer template.
 * @returns {string} what it did, for the log
 */
/**
 * Rows whose items touch: a container laid out as a row, holding two or more items, with a column gap
 * under 16px. On infratest (2026-10-12) every image + text split had flex_gap column 0 and the image sat
 * against the copy. Elementor's default gap (no flex_gap set) is 20px, so only an explicit small gap counts.
 */
function rowGapProblems(doc) {
  const p = [];
  const visit = (o) => {
    if (!o || typeof o !== "object") return;
    const s = o.settings || {};
    const kids = o.elements || [];
    if (o.elType === "container" && (s.flex_direction || "") === "row" && kids.length >= 2 && s.flex_gap
        && s.flex_gap.column !== undefined && s.flex_gap.column !== "" && Number(s.flex_gap.column) < 16) {
      p.push(`container ${o.id || "?"} is a row of ${kids.length} items with a ${Number(s.flex_gap.column) || 0}px column gap: set flex_gap column to 24-40px so images and text do not touch${/^wrap/.test(s.flex_wrap || "") ? ", and narrow the items so widths + gaps = 100%" : ""}`);
    }
    kids.forEach(visit);
  };
  ((doc && doc.elements) || []).forEach(visit);
  return p;
}

function applyChrome(files, chrome, { pagesOnly = false, templatesInRepo = true } = {}) {
  let pages = 0;
  for (const [rel, content] of [...files]) {
    const m = rel.match(/^resources\/pages\/([^/]+)\/elementor\.json$/);
    if (!m) continue;
    const doc = JSON.parse(content);
    const out = stripChrome(doc);
    if (out.elements.length === (doc.elements || []).length) continue;
    files.set(rel, JSON.stringify(out, null, 4));
    const rr = `resources/pages/${m[1]}/resource.json`;
    if (files.has(rr)) { const r = JSON.parse(files.get(rr)); r.page_template = "elementor_header_footer"; files.set(rr, JSON.stringify(r, null, 4)); }
    pages++;
  }
  // A pages-only push still ships the templates + menu when the site has none yet: otherwise the pages
  // lose their own header and get the theme's bare one (infratest 2026-10-12, service pages push).
  const shipTemplates = !pagesOnly || !templatesInRepo;
  if (shipTemplates) {
    const docs = { "g99-header": [chrome.header], "g99-footer": [chrome.footer] };
    for (const t of TEMPLATES) {
      files.set(`resources/templates/${t.slug}/resource.json`, JSON.stringify({ schema_version: 1, git_id: `template-${t.slug}`, type: "elementor_library",
        slug: t.slug, title: t.title, elementor_template_type: t.type, status: "publish", publication_approved: true, conditions: t.conditions, is_active_kit: false }, null, 4) + "\n");
      files.set(`resources/templates/${t.slug}/elementor.json`, JSON.stringify({ schema_version: 1, elementor_version: "3",
        document_settings: { custom_css: chrome.css || "" }, elements: docs[t.slug] }, null, 4));
    }
    // The header's Nav Menu widget shows menu 9001; it must exist, so an empty one is built from the pages.
    const menu = chrome.menu.length ? chrome.menu : menuFromPages(files);
    if (menu.length) files.set("resources/menus.json", JSON.stringify(menusDoc(menu), null, 4) + "\n");
    chrome = { ...chrome, menu, menuFromPages: !chrome.menu.length };
  }
  return `${pages} page(s) on the site header/footer templates` + (!shipTemplates ? "" : ` · templates g99-header, g99-footer · menu ${MENU_SLUG} (${chrome.menu.length} top items${chrome.menuFromPages ? ", built from the pages: the agent sent none" : ""})`);
}

/**
 * The menu we ship keeps the slug the site already uses for a menu of the same name. WordPress refuses a
 * second menu with an existing name, and g99-control finds menus by slug: a repo whose menu is
 * main-menu-growth99 (made before MENU_SLUG existed) got g99-main in the push, the plugin tried to create
 * "Main menu (Growth99)" again and rejected the whole deploy (Aivi Aesthetics, 2026-11-30). The header's
 * Nav Menu widget points at the menu's source_id, which the plugin maps to whichever menu it reconciles,
 * so only the slug changes. Returns the slugs it changed.
 */
function keepExistingMenuSlugs(files, existingMenusText) {
  if (!files.has("resources/menus.json") || !existingMenusText) return [];
  let doc, before;
  try { doc = JSON.parse(files.get("resources/menus.json")); before = JSON.parse(existingMenusText); } catch (e) { return []; }
  const key = (n) => String(n || "").trim().toLowerCase();
  const oldBySlug = new Set((before.menus || []).map((m) => m.slug));
  const oldByName = new Map((before.menus || []).filter((m) => key(m.name)).map((m) => [key(m.name), m.slug]));
  const taken = new Set((doc.menus || []).map((m) => m.slug));
  const changed = [];
  for (const m of doc.menus || []) {
    if (oldBySlug.has(m.slug)) continue;
    const slug = oldByName.get(key(m.name));
    if (!slug || slug === m.slug || taken.has(slug)) continue;
    changed.push(m.slug + " -> " + slug);
    taken.delete(m.slug); taken.add(slug);
    m.slug = slug;
  }
  if (changed.length) files.set("resources/menus.json", JSON.stringify(doc, null, 4) + "\n");
  return changed;
}

/**
 * A ship that writes the header menu MERGES with the site's menus instead of replacing them (Aivi Aesthetics,
 * 2026-11-30: the ship wrote one menu, so WordPress lost "Header Right Nav" (About, Contact, Shop) and two
 * more, and the new Rejuran page landed at the top level next to Services). Runs after keepExistingMenuSlugs:
 *   - every menu the site has that the ship does not write is kept as it is;
 *   - in the shipped main menu, a top-level item the site nests under a parent stays under that parent;
 *   - a new service page at the top level goes under the menu's Services-like item (core pages stay top level).
 * Returns notes (empty when nothing changed). Never throws.
 */
const CORE_TOP = /^\/(?:|home|about(?:-us)?|contact(?:-us)?|blog|news|pricing|prices|specials|offers|concerns|shop|store|book|faq|team|our-team|gallery|reviews|testimonials)\/$/;
function mergeExistingMenus(files, existingMenusText) {
  if (!files.has("resources/menus.json") || !existingMenusText) return [];
  let doc, before;
  try { doc = JSON.parse(files.get("resources/menus.json")); before = JSON.parse(existingMenusText); } catch (e) { return []; }
  if (!Array.isArray(doc.menus) || !doc.menus.length || !Array.isArray(before.menus)) return [];
  const notes = [];
  const pathOf = (u) => {
    const h = String(u || "").replace(/^\{\{SITE_URL\}\}/, "").replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0];
    return ("/" + h.replace(/^\/+|\/+$/g, "") + "/").replace(/\/{2,}/g, "/");
  };
  const key = (n) => String(n || "").trim().toLowerCase();
  // The shipped main menu and the site's main menu: by slug, by name, else the site's menu that reads as the main one.
  const isMainLike = (m) => /main|primary|header/i.test(m.slug + " " + m.name) && !/right|left|mobile|footer|secondary|top-bar|utility/i.test(m.slug + " " + m.name);
  const main = doc.menus.find((m) => m.slug === MENU_SLUG) || doc.menus.find(isMainLike) || doc.menus[0];
  const old = before.menus.find((m) => m.slug === main.slug) || before.menus.find((m) => key(m.name) === key(main.name))
    || (doc.menus.length === 1 ? before.menus.find(isMainLike) : null);
  // 1. keep the site's other menus (not the one the shipped main menu replaces)
  const shipped = new Set(doc.menus.map((m) => m.slug));
  for (const m of before.menus) {
    if (m === old || shipped.has(m.slug) || doc.menus.some((x) => key(x.name) && key(x.name) === key(m.name))) continue;
    doc.menus.push(m);
    notes.push("kept menu " + m.slug);
  }
  // 2. nesting in the shipped main menu
  const items = main.items || [];
  const oldItems = old ? old.items || [] : [];
  const oldById = new Map(oldItems.map((i) => [i.source_id, i]));
  const group = items.find((i) => !Number(i.parent_source_id) && /service|treatment|aesthetic/i.test(String(i.title || "")));
  let nested = false;
  for (const it of items) {
    if (Number(it.parent_source_id)) continue;
    const p = pathOf(it.url);
    const was = oldItems.find((o) => pathOf(o.url) === p || (it.object_slug && o.object_slug === it.object_slug));
    let parent = null;
    if (was && Number(was.parent_source_id)) {
      const oldParent = oldById.get(was.parent_source_id);
      parent = oldParent ? items.find((x) => x !== it && !Number(x.parent_source_id) && (key(x.title) === key(oldParent.title) || pathOf(x.url) === pathOf(oldParent.url))) : null;
    } else if (!was && group && it !== group && !CORE_TOP.test(p)) parent = group;
    if (parent) { it.parent_source_id = parent.source_id; nested = true; notes.push(it.title + " under " + parent.title); }
  }
  // 3. children the site has under a parent the shipped menu still has, but the ship left out, come back
  // (Magnolia on the sandbox, 2026-11-30: the About ship's menu had Services without its 12 dropdown links).
  const maxId = () => Math.max(0, ...doc.menus.flatMap((m) => (m.items || []).map((i) => Number(i.source_id) || 0)));
  const has = (o) => items.some((x) => pathOf(x.url) === pathOf(o.url) || (o.object_slug && x.object_slug === o.object_slug) || key(x.title) === key(o.title));
  const restore = (oldParent, newParent) => {
    for (const c of oldItems.filter((o) => Number(o.parent_source_id) === Number(oldParent.source_id))) {
      let mine = items.find((x) => pathOf(x.url) === pathOf(c.url) && Number(x.parent_source_id) === Number(newParent.source_id));
      if (!mine && !has(c)) {
        mine = { ...c, source_id: maxId() + 1, parent_source_id: newParent.source_id, menu_order: 9999 };
        items.push(mine); nested = true; notes.push("kept " + c.title + " under " + newParent.title);
      }
      if (mine) restore(c, mine);
    }
  };
  for (const op of oldItems.filter((o) => oldItems.some((c) => Number(c.parent_source_id) === Number(o.source_id)))) {
    const np = items.find((x) => key(x.title) === key(op.title) || (pathOf(x.url) === pathOf(op.url) && pathOf(op.url) !== "/"));
    if (np && !Number(op.parent_source_id)) restore(op, np);
  }
  main.items = items;
  if (nested) {
    // The importer creates items in menu_order: each child must come right after its parent.
    let order = 1;
    const place = (parent) => {
      for (const c of items.filter((i) => Number(i.parent_source_id) === Number(parent.source_id)).sort((a, b) => (a.menu_order || 0) - (b.menu_order || 0))) { c.menu_order = order++; place(c); }
    };
    for (const t of items.filter((i) => !Number(i.parent_source_id)).sort((a, b) => (a.menu_order || 0) - (b.menu_order || 0))) { t.menu_order = order++; place(t); }
  }
  if (notes.length) files.set("resources/menus.json", JSON.stringify(doc, null, 4) + "\n");
  return notes;
}

module.exports = { keepExistingMenuSlugs, mergeExistingMenus, chromeEls, chromeProblems, rowGapProblems, saveChrome, loadChrome, stripChrome, menusDoc, menuFromPages, normaliseMenuCase, titleCase, applyChrome, MENU_ID, HEADER, FOOTER };
