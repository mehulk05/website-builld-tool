// The site header/footer as shared Theme Builder templates, made AFTER a restyle ship that could not make them.
//
// A ship makes them from the converted home page (lib/oneshot/chrome.js saveChrome). When that page does not
// mark them, every page ships with its own copy and the header's Nav Menu widget points at a menu that does
// not exist (Elevate, restyle-ship-1793292066950: logo + Book Now only, no menu, on every new page). Re-shipping
// would redo every page's conversion, so this works on what is already in the site's GitOps repo:
//   1. find a page whose document marks "Site header" / "Site footer" (home first), or
//   2. convert the approved design's own <header>/<footer> with the Elementor agent (Claude), once, and
//   3. write them as the g99-header / g99-footer templates + the main menu, and take each page's own copy out
//      (applyChrome) so every page shows the one shared header.
"use strict";
const fs = require("fs");
const path = require("path");
const cheerio = require("cheerio");
const CH = require("../oneshot/chrome");
const { wordsOfDoc, sameWords, textOf } = require("./siteStandard");

/** resources/** of a GitOps checkout as the Map applyChrome edits ({rel → text}). Pages, templates and menus. */
function readResources(repoDir) {
  const files = new Map();
  for (const kind of ["pages", "templates"]) {
    const dir = path.join(repoDir, "resources", kind);
    for (const slug of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      for (const f of ["elementor.json", "resource.json"]) {
        const abs = path.join(dir, slug, f);
        if (fs.existsSync(abs)) files.set(`resources/${kind}/${slug}/${f}`, fs.readFileSync(abs, "utf8"));
      }
    }
  }
  // The site's menu, so a repair without one keeps it (Drip Docx dry run: 6 top items became 3 built from pages).
  const menus = path.join(repoDir, "resources", "menus.json");
  if (fs.existsSync(menus)) files.set("resources/menus.json", fs.readFileSync(menus, "utf8"));
  return files;
}

// A header "is the design's" when most of its words are the design's header's. Drip Docx (2026-11-03): the repair
// took laser-services' header - a service page built in the OLD style - and wrote it over the restyle's header
// template, so every page went back to the old header and the restyled pages showed the design's as well.
const SAME_HEADER = 0.5;
const isDesigns = (el, designWords) => !designWords || sameWords(wordsOfDoc(el), designWords) >= SAME_HEADER;

/** The words of the design's own <header> (and <footer>), "" when it has none. */
function designChromeWords(designHtml) {
  const $ = cheerio.load(String(designHtml || ""), { decodeEntities: false });
  const header = $("header").first();
  return { header: header.length ? textOf($.html(header)) : "", footer: textOf($.html($("footer").last()) || "") };
}

/**
 * The first page (home first) whose document marks its header and footer: {header, footer, css, from} or null.
 * With the design's header words, only a page whose marked header IS the design's counts.
 */
function findChrome(files, designWords = "") {
  const slugs = [...files.keys()].map((k) => (k.match(/^resources\/pages\/([^/]+)\/elementor\.json$/) || [])[1]).filter(Boolean);
  slugs.sort((a, b) => (a === "home" ? -1 : b === "home" ? 1 : 0));
  for (const slug of slugs) {
    let doc;
    try { doc = JSON.parse(files.get(`resources/pages/${slug}/elementor.json`)); } catch { continue; }
    if (CH.chromeProblems(doc).some((p) => /first element|last element/.test(p))) continue;
    const { header, footer } = CH.chromeEls(doc);
    if (!isDesigns(header, designWords)) continue;
    return { header, footer, css: (doc.document_settings || {}).custom_css || "", from: slug };
  }
  return null;
}

/** The site's header/footer templates already in the repo, when the header is the design's (an earlier ship made it). */
function templateChrome(files, designWords) {
  const read = (slug) => { try { return JSON.parse(files.get(`resources/templates/${slug}/elementor.json`)); } catch { return null; } };
  const h = read("g99-header"), f = read("g99-footer");
  const header = h && (h.elements || [])[0], footer = f && (f.elements || [])[0];
  if (!header || !footer || !designWords || !isDesigns(header, designWords)) return null;
  return { header, footer, css: (h.document_settings || {}).custom_css || "", from: "template" };
}

// ---- the site's phone, never the mockup's (lib/gitops/sitePhone.js) ----------------------------------------
const PH = require("./sitePhone");
/** The site's own phone: the number its current header/footer templates show most (null when none or a tie). */
const sitePhone = (files) => PH.mainPhone(["g99-header", "g99-footer"].map((slug) => files.get(`resources/templates/${slug}/elementor.json`) || ""));
const usePhone = (json, phone) => { const r = PH.usePhone(json, phone); return { json: r.text, swapped: r.swapped }; };

/**
 * The design's header and footer as a page of their own, for the Elementor agent: the <head> styles, the
 * <header>, an empty <main>, the <footer>. Null when the design has no <header>.
 */
function chromePage(designHtml) {
  const $ = cheerio.load(String(designHtml || ""), { decodeEntities: false });
  const header = $("header").first();
  if (!header.length) return null;
  const footer = $("footer").last();
  // An image the zip holds ("assets/logo.svg") is on no server the page can reach, and the agent's gate refuses a
  // relative url (Elevate, real run 2026-10-30: three images). It becomes its alt text, the wordmark the shipped
  // header already uses; an image with a full url stays.
  $(header).add(footer).find("img").each((i, img) => {
    const src = String($(img).attr("src") || "");
    if (/^https?:\/\//i.test(src)) return;
    const alt = String($(img).attr("alt") || "").trim();
    if (alt) $(img).replaceWith(`<span class="logo-text">${alt.replace(/</g, "&lt;")}</span>`); else $(img).remove();
  });
  const head = $("head").html() || "";
  return `<!DOCTYPE html><html><head>${head}</head><body>${$.html(header)}<main></main>${footer.length ? $.html(footer) : ""}</body></html>`;
}

/**
 * @param {object} o
 * @param {string} o.repoDir     a checkout of the site's deploy branch
 * @param {Array} [o.menu]       the main menu ({label, href, children}); empty → built from the pages
 * @param {string} [o.designHtml] the approved design's home page, for the agent when no page marks a header
 * @param {string} [o.designDir] its folder (stylesheets the agent reads)
 * @param {Function} [o.call]    CLAUDE.claudeCall, for the agent
 * @param {Function} [o.log]
 * @returns {Promise<{found:boolean, from:string, pages:number, menu:number, summary:string}>} files written into repoDir
 */
async function repairChrome(o) {
  const log = o.log || (() => {});
  const files = readResources(o.repoDir);
  // The design's header wins: a page's marked header or the header template counts only when it is the design's.
  const design = designChromeWords(o.designHtml);
  const phone = sitePhone(files);   // read before the templates are rewritten
  let chrome = findChrome(files, design.header);
  let from = chrome ? `the ${chrome.from} page` : "";
  if (!chrome && design.header && (chrome = templateChrome(files, design.header))) from = "the site's header template (already the design's)";
  if (!chrome && o.designHtml && o.call) {
    const html = chromePage(o.designHtml);
    if (html) {
      log("No page marks the site header: converting the design's own header and footer with the Elementor agent…");
      // An agent that could not run (usage limit, no credential) is "not found", for the banner to say.
      const r = await require("./elementor-agent").convertPage({ slug: "site-chrome", html, siteDir: o.designDir, call: o.call, chrome: true, log })
        .catch((e) => ({ doc: null, reason: `agent did not run: ${String(e.message || e).slice(0, 160)}` }));
      const doc = r.doc;
      if (doc && !CH.chromeProblems(doc).some((p) => /first element|last element/.test(p))) {
        const { header, footer } = CH.chromeEls(doc);
        chrome = { header, footer, css: (doc.document_settings || {}).custom_css || "" };
        from = "the design's header (Elementor agent)";
      } else log(`Agent did not produce a marked header/footer: ${r.reason || "first/last element not Site header/footer"}`);
    }
  }
  // The design has a header the agent could not make: nothing is written. Another page's header (an older
  // style) over the template is what put Drip Docx back on its old header.
  if (!chrome) return { found: false, from: "", pages: 0, menu: 0, summary: "No site header found in the pages or the design" };
  let phoneNote = "";
  if (phone) {
    const h = usePhone(JSON.stringify(chrome.header), phone), f = usePhone(JSON.stringify(chrome.footer), phone);
    chrome = { ...chrome, header: JSON.parse(h.json), footer: JSON.parse(f.json) };
    const swapped = [...new Set([...h.swapped, ...f.swapped])];
    if (swapped.length) phoneNote = ` · the design's phone ${swapped.join(", ")} replaced by the site's ${phone}`;
  }
  // The pages too: a restyled page keeps the mockup's number in its own sections (Drip Docx: each "Visit"
  // section), and a page someone revised in WordPress is not shipped again. Only the mockup's numbers change.
  const before = new Map(files);
  const mockPhones = phone ? PH.phonesIn(o.designHtml || "").filter((d) => d !== phone) : [];
  let pagePhones = 0;
  if (mockPhones.length) {
    for (const [rel, text] of [...files]) {
      if (!/^resources\/(pages|templates)\/[^/]+\/elementor\.json$/.test(rel)) continue;
      const r = PH.usePhone(text, phone, [], mockPhones);
      if (r.swapped.length) { files.set(rel, r.text); pagePhones++; }
    }
    if (pagePhones) phoneNote += ` · the mockup's phone replaced on ${pagePhones} page(s)/section(s)`;
  }
  const unmarked = markOwnChrome(files, { header: [wordsOfDoc(chrome.header), design.header] });
  const said = CH.applyChrome(files, { header: chrome.header, footer: chrome.footer, css: chrome.css, menu: Array.isArray(o.menu) ? o.menu : [] }, { pagesOnly: false });
  // No menu given: the site's own menu stays. applyChrome would build one from the pages (Drip Docx dry run:
  // 3 items in place of the live site's full menu).
  const menuKept = !(Array.isArray(o.menu) && o.menu.length) && before.has("resources/menus.json");
  if (menuKept) files.set("resources/menus.json", before.get("resources/menus.json"));
  else if (before.has("resources/menus.json")) { CH.keepExistingMenuSlugs(files, before.get("resources/menus.json")); CH.mergeExistingMenus(files, before.get("resources/menus.json")); }
  let pages = 0;
  for (const [rel, text] of files) {
    if (before.get(rel) === text) continue;
    const abs = path.join(o.repoDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    if (/^resources\/pages\/[^/]+\/elementor\.json$/.test(rel)) pages++;
  }
  let menu = 0;
  try { menu = (JSON.parse(files.get("resources/menus.json")).menus[0].items || []).filter((i) => !i.parent_source_id).length; } catch { /* none */ }
  return { found: true, from, pages, menu, keptOwn: unmarked.kept,
    summary: `Shared header from ${from}: ${menuKept ? said.replace(/menu (\S+) \([^)]*\)/, "menu $1 (the site's own, kept)") : said}${phoneNote}` + (unmarked.kept.length ? ` · own header kept (not recognised) on ${unmarked.kept.join(", ")}` : "") };
}

const walkAny = (n, fn) => {
  if (Array.isArray(n)) return n.some((x) => walkAny(x, fn));
  if (!n || typeof n !== "object") return false;
  if (fn(n)) return true;
  return Object.values(n).some((v) => v && typeof v === "object" && walkAny(v, fn));
};
const htmlOf = (n) => String(((n || {}).settings || {}).html || "");
// The restyle's own header: its Nav Menu widget shows the shared menu (9001). An older design's header never does.
const looksHeader = (el) => walkAny(el, (n) => n.widgetType === "nav-menu" && String((n.settings || {}).menu) === CH.MENU_ID);
const looksFooter = (el) => /footer/i.test(String((el.settings || {})._title || ""))
  || walkAny(el, (n) => (n.widgetType === "html" && /<footer\b/i.test(htmlOf(n))) || /©|&copy;/.test(JSON.stringify(n.settings || {})));

// A saved section placed with the Template widget (siteStandard savedSections): the section it shows. Drip Docx's
// restyled pages carried the design's header that way ("Section: vienna, va studio · mobile iv"), not as a block.
function placedSection(el, files) {
  let id = null;
  walkAny(el, (n) => { if (n.widgetType === "template" && (n.settings || {}).template_id) { id = String(n.settings.template_id); return true; } return false; });
  if (!id) return el;
  const title = String((el.settings || {})._title || "").trim();
  for (const [rel, text] of files) {
    const m = rel.match(/^resources\/templates\/([^/]+)\/resource\.json$/);
    if (!m) continue;
    let r; try { r = JSON.parse(text); } catch { continue; }
    // By title first: saved sections of one push have shared one wp_post_id (Drip Docx: four on 990910).
    if (title ? r.title !== title : String(r.wp_post_id) !== id) continue;
    try { return (JSON.parse(files.get(`resources/templates/${m[1]}/elementor.json`)).elements || [])[0] || el; } catch { return el; }
  }
  return el;
}
const like = (el, words) => { const w = wordsOfDoc(el); return words.some((x) => x && sameWords(w, x) >= SAME_HEADER); };

/**
 * Pages that carry an UNMARKED copy of the new header: the first block whose Nav Menu shows the shared menu, or
 * whose words are the new header's (or the design's), and the last block with a <footer> or © (never by its
 * words: a page's closing Instagram strip is not the footer), are marked so applyChrome takes them out and puts the page on the header/footer template.
 * A block placed as a saved section is judged by the section it shows. Otherwise a page would show the shared
 * header AND its own. A page from an older design is left exactly as it is, on its own template.
 * kept: pages on the header/footer template whose own header could not be recognised (they may show two).
 */
function markOwnChrome(files, words = { header: [] }) {
  const kept = [];
  for (const [rel, text] of [...files]) {
    const m = rel.match(/^resources\/pages\/([^/]+)\/elementor\.json$/);
    if (!m) continue;
    let doc, res = {};
    try { doc = JSON.parse(text); res = JSON.parse(files.get(`resources/pages/${m[1]}/resource.json`) || "{}"); } catch { continue; }
    const els = (doc.elements || []).filter((e) => String((e.settings || {})._title || "") !== "Kept sections' CSS");
    if (!els.length) continue;
    const t = (e) => String((e.settings || {})._title || "").trim().toLowerCase();
    const hasHeader = els.some((e) => t(e) === "site header"), hasFooter = els.some((e) => t(e) === "site footer");
    let changed = false;
    if (!hasHeader) {
      const first = placedSection(els[0], files);
      if (looksHeader(first) || like(first, words.header)) { els[0].settings = { ...(els[0].settings || {}), _title: CH.HEADER }; changed = true; }
      else if (res.page_template === "elementor_header_footer") kept.push(m[1]);
      else continue;   // an older design's page: untouched
    }
    const last = els[els.length - 1], lastShown = placedSection(last, files);
    if (!hasFooter && els.length > 1 && looksFooter(lastShown)) { last.settings = { ...(last.settings || {}), _title: CH.FOOTER }; changed = true; }
    if (changed) files.set(rel, JSON.stringify(doc, null, 4));
  }
  return { kept };
}

module.exports = { repairChrome, findChrome, templateChrome, chromePage, readResources, markOwnChrome, sitePhone, usePhone, designChromeWords };
