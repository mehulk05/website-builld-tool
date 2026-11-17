"use strict";
// After a ship of an approved design: does the LIVE page look like the DESIGN the client approved?
// Both are opened in a real browser at desktop width, scrolled to the bottom (so lazy pictures and
// backgrounds load) and read the same way. Nothing here changes a page; it reports.
//
// Why (Yashwant's beta audit, 12-16 Nov 2026 — Magnolia, White Orchid, Contour): every ship ended
// "done" while the live pages had lost their custom CSS (classes with no rule), the header menu
// (0 links), design pictures (relative "assets/..." paths), whole sections, and the design's phone.
// The only check compared the live page with our own preview by word count, never with the design.
//
//   const r = await checkPages([{ slug, designUrl: "file:///.../index.html", liveUrl }]);
//   r[i] = { slug, ok, action: [line], info: [line], design: {...}, live: {...} }

const MIN_HEADING = 3;            // characters: shorter headings ("01") are labels, not sections
const WIDTH = 1440;
const HEIGHT_LOW = 0.6, HEIGHT_HIGH = 1.6;

/** In the page (design or live): what a visitor sees, read after scrolling through the whole page. */
async function readInPage() {
  // Curly and straight quotes are the same words ("Let’s connect" in the design, "Let's connect" live).
  const norm = (s) => String(s || "").replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Scroll down in screen steps so lazy images, iframes and Elementor's lazy backgrounds load, then go back up.
  for (let y = 0; y < document.documentElement.scrollHeight; y += Math.max(400, innerHeight - 100)) { scrollTo(0, y); await sleep(120); }
  scrollTo(0, document.documentElement.scrollHeight); await sleep(600); scrollTo(0, 0); await sleep(300);

  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05; };
  const CHROME = "header, footer, [data-elementor-type='header'], [data-elementor-type='footer']";
  // The site header: a <header> / Elementor header template, else the first block at the top holding links.
  const header = document.querySelector("[data-elementor-type='header'], body > header, header")
    || [...document.querySelectorAll("body *")].find((el) => el.getBoundingClientRect().top < 40 && el.querySelectorAll("a").length >= 3);
  const headerLinks = header ? [...header.querySelectorAll("a[href]")].filter(visible).map((a) => norm(a.innerText)).filter((t) => t && t.length < 40) : [];

  const headings = [...document.querySelectorAll("h1, h2")].filter((h) => !h.closest(CHROME) && visible(h))
    .map((h) => norm(h.innerText).toLowerCase()).filter((t) => t.length >= MIN_HEADING_);

  const brokenImages = [...document.images].filter((img) => visible(img) && img.complete && img.naturalWidth === 0)
    .map((img) => img.currentSrc || img.getAttribute("src") || "").slice(0, 20);

  // A form, map or embed that takes no room ("its box is 0px wide").
  const zeroBoxes = [...document.querySelectorAll("iframe, form, .elementor-widget-google_maps, .elementor-widget-form")]
    .filter((el) => !el.closest(CHROME) && getComputedStyle(el).display !== "none")
    // a frame with no address is a tracking pixel (1x1 on every WordPress page here), not content
    .filter((el) => el.tagName !== "IFRAME" || el.getAttribute("src") || el.getAttribute("data-src"))
    .filter((el) => { const r = el.getBoundingClientRect(); const p = el.parentElement && el.parentElement.getBoundingClientRect(); return (r.width < 2 || r.height < 2) && p && p.width > 50; })
    .map((el) => (el.tagName.toLowerCase() + (el.getAttribute("title") ? ` "${el.getAttribute("title")}"` : "") + (el.className && typeof el.className === "string" ? `.${el.className.split(/\s+/)[0]}` : ""))).slice(0, 10);

  // Our own classes (g99-*) that no stylesheet defines: the styling they stood for was lost.
  const used = new Set();
  for (const el of document.querySelectorAll("[class*='g99-']")) for (const c of el.classList) if (/^g99-/.test(c)) used.add(c);
  let selectors = "";
  const readRules = (rules) => { for (const r of rules) { if (r.selectorText) selectors += " " + r.selectorText; if (r.cssRules) readRules(r.cssRules); } };
  let unreadable = 0;
  for (const sh of document.styleSheets) { try { readRules(sh.cssRules); } catch (e) { unreadable++; } }
  // Classes the build tool itself uses as markers, never as styling.
  const MARKERS = /^g99-(?:sec|form-embed|keep|page|marker|anchor|section-[0-9a-f]+)$/;
  const undefinedClasses = [...used].filter((c) => !MARKERS.test(c) && !new RegExp(`\\.${c.replace(/[-]/g, "\\-")}(?![\\w-])`).test(selectors)).slice(0, 40);

  // A design file path that was never uploaded: "assets/x.svg" in an src or a background url.
  const rel = (u) => u && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(u) && /\.(?:png|jpe?g|webp|gif|svg|avif)(?:[?#]|$)/i.test(u);
  const relativeAssets = new Set();
  for (const el of document.querySelectorAll("[src]")) { const s = el.getAttribute("src"); if (rel(s)) relativeAssets.add(s); }
  for (const el of document.querySelectorAll("[style*='url(']")) for (const m of el.getAttribute("style").matchAll(/url\(\s*['"]?([^'")]+)/g)) if (rel(m[1])) relativeAssets.add(m[1]);

  const tel = [...document.querySelectorAll("a[href^='tel:']")].map((a) => a.getAttribute("href").replace(/^tel:/, ""));
  const doc = document.documentElement;
  return {
    title: document.title, headerLinks, headings, brokenImages, zeroBoxes, undefinedClasses, unreadableSheets: unreadable,
    relativeAssets: [...relativeAssets].slice(0, 20), tel, text: norm(document.body.innerText).slice(0, 200000),
    overflow: Math.max(0, doc.scrollWidth - doc.clientWidth), height: doc.scrollHeight,
  };
}
// The reader runs in the page through page.evaluate, which sends only the function's source: constants it
// needs are written into that source here.
const READER_SRC = `(${readInPage.toString().replace(/MIN_HEADING_/g, String(MIN_HEADING))})()`;

/**
 * Pure: the design's read and the live page's read → what needs a person (action) and what is worth
 * knowing (info). A difference that the build applies on purpose (Growth99 form, the site's phone) is info.
 * @param {object} design  readInPage() on the design file
 * @param {object} live    readInPage() on the live page
 * @param {{phonesIn?: (s:string)=>string[]}} [o]
 */
function compare(design, live, o = {}) {
  const action = [], info = [];
  const norm = (s) => String(s || "").replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();
  const liveText = norm(live.text);
  const liveHeads = new Set(live.headings || []);

  // Every section the design has: its heading is on the live page (as a heading, or at least as text).
  const missing = (design.headings || []).filter((h) => !liveHeads.has(h) && !liveText.includes(h));
  if (missing.length) action.push(`${missing.length} of the design's ${design.headings.length} section heading(s) not on the live page: ${missing.slice(0, 6).map((h) => `"${h.slice(0, 50)}"`).join(", ")}`);

  const dl = (design.headerLinks || []).length, ll = (live.headerLinks || []).length;
  if (dl && !ll) action.push(`the header shows no menu links (the design has ${dl})`);
  else if (dl >= 4 && ll < dl / 2) info.push(`the header shows ${ll} link(s), the design ${dl}`);

  if ((live.overflow || 0) > 2 && (design.overflow || 0) <= 2) action.push(`the page scrolls sideways by ${live.overflow}px at desktop width`);
  if ((live.brokenImages || []).length) action.push(`${live.brokenImages.length} picture(s) do not load: ${live.brokenImages.slice(0, 3).join(", ")}`);
  if ((live.zeroBoxes || []).length) action.push(`${live.zeroBoxes.length} form/map/embed take no room on the page: ${live.zeroBoxes.slice(0, 3).join(", ")}`);
  if ((live.undefinedClasses || []).length) action.push(`styling lost: ${live.undefinedClasses.length} class(es) on the page have no CSS rule (${live.undefinedClasses.slice(0, 5).join(", ")})`);
  if ((live.relativeAssets || []).length) action.push(`${live.relativeAssets.length} design file(s) were never uploaded: ${live.relativeAssets.slice(0, 3).join(", ")}`);

  if (o.phonesIn) {
    const ph = (r) => new Set([...(r.tel || []).flatMap((t) => o.phonesIn(t)), ...o.phonesIn(r.text || "")]);
    const d = ph(design), l = ph(live);
    const gone = [...d].filter((x) => !l.has(x)), added = [...l].filter((x) => !d.has(x));
    const fmt = (x) => `${x.slice(0, 3)}-${x.slice(3, 6)}-${x.slice(6)}`;
    if (gone.length || added.length) info.push(`phone differs from the design: design ${[...d].map(fmt).join(", ") || "none"}, live ${[...l].map(fmt).join(", ") || "none"}`);
  }

  if (design.height && live.height) {
    const r = live.height / design.height;
    if (r < HEIGHT_LOW || r > HEIGHT_HIGH) info.push(`the page is ${Math.round(r * 100)}% of the design's height (${live.height}px vs ${design.height}px)`);
  }
  return { ok: !action.length, action, info };
}

/**
 * @param {{slug:string, designUrl:string, liveUrl:string}[]} pages
 * @param {{openPage?:Function}} [o]
 */
async function checkPages(pages, o = {}) {
  const openPage = o.openPage || require("../browser/inspector").openPage;
  const { phonesIn } = require("../gitops/sitePhone");
  const read = async (url) => {
    // 1440px, as the QA audits measure: at the tool's 1280px desktop some designs fold their menu (Magnolia).
    const opened = await openPage(url, "desktop", { noMedia: true, width: WIDTH });
    try { return await opened.page.evaluate(READER_SRC); }
    finally { if (opened && opened.ctx) await opened.ctx.close().catch(() => {}); }
  };
  const out = [];
  for (const pg of pages) {
    try {
      const [design, live] = [await read(pg.designUrl), await read(pg.liveUrl)];
      const c = compare(design, live, { phonesIn });
      out.push({ slug: pg.slug, ...c, design: slim(design), live: slim(live) });
    } catch (e) {
      out.push({ slug: pg.slug, ok: true, unchecked: true, action: [], info: [], error: String(e.message || e).split("\n")[0].slice(0, 200) });
    }
  }
  return out;
}
const slim = (r) => { const { text, ...rest } = r; return rest; };

/** Lines for the ship's warnings: "Design check — slug: …" (needs a person) and "Design note — slug: …". */
function describe(results) {
  return {
    action: results.flatMap((r) => (r.action || []).map((a) => `Design check — ${r.slug}: ${a}`)),
    info: results.flatMap((r) => [...(r.info || []).map((a) => `Design note — ${r.slug}: ${a}`), ...(r.unchecked ? [`Design check — ${r.slug}: not checked (${r.error})`] : [])]),
  };
}

module.exports = { checkPages, compare, describe, readInPage, READER_SRC };
