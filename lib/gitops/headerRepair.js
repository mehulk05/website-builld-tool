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

/** resources/** of a GitOps checkout as the Map applyChrome edits ({rel → text}). Pages and menus only. */
function readResources(repoDir) {
  const files = new Map();
  const pagesDir = path.join(repoDir, "resources", "pages");
  for (const slug of fs.existsSync(pagesDir) ? fs.readdirSync(pagesDir) : []) {
    for (const f of ["elementor.json", "resource.json"]) {
      const abs = path.join(pagesDir, slug, f);
      if (fs.existsSync(abs)) files.set(`resources/pages/${slug}/${f}`, fs.readFileSync(abs, "utf8"));
    }
  }
  return files;
}

/** The first page (home first) whose document marks its header and footer: {header, footer, css, from} or null. */
function findChrome(files) {
  const slugs = [...files.keys()].map((k) => (k.match(/^resources\/pages\/([^/]+)\/elementor\.json$/) || [])[1]).filter(Boolean);
  slugs.sort((a, b) => (a === "home" ? -1 : b === "home" ? 1 : 0));
  for (const slug of slugs) {
    let doc;
    try { doc = JSON.parse(files.get(`resources/pages/${slug}/elementor.json`)); } catch { continue; }
    if (CH.chromeProblems(doc).some((p) => /first element|last element/.test(p))) continue;
    const { header, footer } = CH.chromeEls(doc);
    return { header, footer, css: (doc.document_settings || {}).custom_css || "", from: slug };
  }
  return null;
}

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
  let chrome = findChrome(files);
  let from = chrome ? `the ${chrome.from} page` : "";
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
  if (!chrome) return { found: false, from: "", pages: 0, menu: 0, summary: "No site header found in the pages or the design" };
  const before = new Map(files);
  const unmarked = markOwnChrome(files);
  const said = CH.applyChrome(files, { header: chrome.header, footer: chrome.footer, css: chrome.css, menu: Array.isArray(o.menu) ? o.menu : [] }, { pagesOnly: false });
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
    summary: `Shared header from ${from}: ${said}` + (unmarked.kept.length ? ` · own header kept (not recognised) on ${unmarked.kept.join(", ")}` : "") };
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

/**
 * Pages that carry an UNMARKED copy of the new header (the agent path: no page marked it): the first block whose
 * Nav Menu shows the shared menu, and the last block with a <footer> or ©, are marked so applyChrome takes them
 * out and puts the page on the header/footer template. Otherwise a page would show the shared header AND its
 * own. A page from an older design (no shared-menu widget) is left exactly as it is, on its own template.
 * kept: pages on the header/footer template whose own header could not be recognised (they may show two).
 */
function markOwnChrome(files) {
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
      if (looksHeader(els[0])) { els[0].settings = { ...(els[0].settings || {}), _title: CH.HEADER }; changed = true; }
      else if (res.page_template === "elementor_header_footer") kept.push(m[1]);
      else continue;   // an older design's page: untouched
    }
    const last = els[els.length - 1];
    if (!hasFooter && els.length > 1 && looksFooter(last)) { last.settings = { ...(last.settings || {}), _title: CH.FOOTER }; changed = true; }
    if (changed) files.set(rel, JSON.stringify(doc, null, 4));
  }
  return { kept };
}

module.exports = { repairChrome, findChrome, chromePage, readResources };
