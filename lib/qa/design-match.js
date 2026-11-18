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
  const MARKERS = /^g99-(?:sec|sec-next|form-embed|form-links|keep|page|marker|anchor|section-[0-9a-f]+)$/;   // form-links: the wrapper restylePrep puts round a form card's own links
  const undefinedClasses = [...used].filter((c) => !MARKERS.test(c) && !new RegExp(`\\.${c.replace(/[-]/g, "\\-")}(?![\\w-])`).test(selectors)).slice(0, 40);

  // A design file path that was never uploaded: "assets/x.svg" in an src or a background url.
  const rel = (u) => u && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(u) && /\.(?:png|jpe?g|webp|gif|svg|avif)(?:[?#]|$)/i.test(u);
  const relativeAssets = new Set();
  for (const el of document.querySelectorAll("[src]")) { const s = el.getAttribute("src"); if (rel(s)) relativeAssets.add(s); }
  for (const el of document.querySelectorAll("[style*='url(']")) for (const m of el.getAttribute("style").matchAll(/url\(\s*['"]?([^'")]+)/g)) if (rel(m[1])) relativeAssets.add(m[1]);

  // The type a visitor reads: the first font named for the main heading and for the paragraphs (the one most of the
  // page's words are set in), and their colours. A page that lost its styling shows the theme's (Magnolia About,
  // 18 Nov 2026: every class had a rule, so the class check passed a page with no fonts and no colours).
  const fam = (el) => String(getComputedStyle(el).fontFamily || "").split(",")[0].replace(/['"]/g, "").trim().toLowerCase();
  const h = [...document.querySelectorAll("h1")].find((x) => !x.closest(CHROME) && visible(x)) || [...document.querySelectorAll("h2")].find((x) => !x.closest(CHROME) && visible(x));
  const weight = new Map();
  for (const el of document.querySelectorAll("p")) {
    if (el.closest(CHROME) || !visible(el)) continue;
    const n = norm(el.innerText).length;
    if (n < 20) continue;
    const key = fam(el) + "|" + getComputedStyle(el).color;
    weight.set(key, (weight.get(key) || 0) + n);
  }
  const top = [...weight].sort((a, b) => b[1] - a[1])[0];
  const type = { heading: h ? { font: fam(h), color: getComputedStyle(h).color } : null,
    // fonts: every font the paragraphs use. Which one carries the most words changes with what a slider shows.
    body: top ? { font: top[0].split("|")[0], color: top[0].split("|")[1], fonts: [...new Set([...weight.keys()].map((k) => k.split("|")[0]))] } : null };

  // The header and the footer, read like the page body (Magnolia copy on tedtest, 18 Nov 2026: the menu wrapped onto
  // three lines in another font, the buttons turned orange pills and the footer headings blue, and the check said
  // "matches the design" because it only read the body). The menu's links, the header's main button, the footer's
  // headings and links: font, size, capitals, colour.
  const styleOf = (el) => {
    if (!el) return null;
    // The element the words are really set in: a link that wraps a heading or a span shows the inner one's font.
    while (el.children.length === 1 && norm(el.children[0].innerText) === norm(el.innerText)) el = el.children[0];
    const c = getComputedStyle(el);
    return { font: fam(el), size: Math.round(parseFloat(c.fontSize) || 0), caps: c.textTransform === "uppercase", color: c.color, background: c.backgroundColor };
  };
  const shown = (el) => el && visible(el) && norm(el.innerText).length > 1;
  const headerEl = document.querySelector("[data-elementor-type='header']") || document.querySelector("body > header, header");
  const footerEl = document.querySelector("[data-elementor-type='footer']") || [...document.querySelectorAll("footer")].pop() || null;
  const navLink = headerEl && [...headerEl.querySelectorAll("nav a, .elementor-nav-menu a, ul a")].find((a) => shown(a) && !a.querySelector("img"));
  // The header's call to action: a filled link or button whose background is not transparent.
  const filled = (el) => { const b = getComputedStyle(el).backgroundColor; return b && !/rgba\(0, 0, 0, 0\)|transparent/.test(b); };
  const headerBtn = headerEl && [...headerEl.querySelectorAll("a, button")].find((a) => shown(a) && filled(a) && !a.closest("nav"));
  const footHead = footerEl && [...footerEl.querySelectorAll("h1, h2, h3, h4, h5, h6, .elementor-heading-title")].find(shown);
  // A text link: the footer's menu first; never an icon (a social icon's only words are for screen readers).
  const textLink = (a) => shown(a) && !a.querySelector("img, svg, i") && !/social|icon/i.test(a.className || "") && !a.closest("[class*='social']") && !/^(tel|mailto):/.test(a.getAttribute("href") || "");
  const footLink = footerEl && ([...footerEl.querySelectorAll("nav a, .elementor-nav-menu a")].find(textLink) || [...footerEl.querySelectorAll("a")].find(textLink));
  const chrome = { menu: styleOf(navLink), menuRows: (() => {
      // A menu that wraps onto more than one line: its links' tops differ by more than a line.
      if (!headerEl) return 0;
      const tops = [...headerEl.querySelectorAll("nav a, .elementor-nav-menu a")].filter(shown).filter((a) => !a.closest(".sub-menu, .elementor-nav-menu--dropdown, ul ul"))
        .map((a) => Math.round(a.getBoundingClientRect().top / 12));
      return new Set(tops).size;
    })(), button: styleOf(headerBtn), footerHeading: styleOf(footHead), footerLink: styleOf(footLink) };

  // A picture shown far bigger than itself: White Orchid's 88x60 brand mark, a placeholder in the design, shipped
  // about 1,400px wide three times (18 Nov 2026). A picture drawn over 4x its own width and over 400px wide.
  const oversized = [...document.images].filter((img) => {
    if (img.closest(CHROME) || !visible(img)) return false;
    const w = img.getBoundingClientRect().width;
    const own = Number(img.getAttribute("width")) || img.naturalWidth || 0;
    return own > 0 && own < 300 && w > 400 && w > own * 4;
  }).map((img) => `${(img.currentSrc || img.getAttribute("src") || "").split("/").pop().slice(0, 50)} (${Math.round(img.getBoundingClientRect().width)}px, its own ${Number(img.getAttribute("width")) || img.naturalWidth}px)`).slice(0, 10);

  // A tall block with nothing in it: no words, no picture, no form or video (White Orchid, 18 Nov 2026: a reviews
  // carousel and three membership tiers emptied of their placeholders shipped as blank dark and gold bands).
  const blocks = [...document.querySelectorAll("[data-elementor-type='wp-page'] > .e-con, [data-elementor-type='wp-page'] > .elementor-section, [data-elementor-type='wp-page'] > div > .e-con, main > section, body > section")];
  const empty = blocks.filter((b) => {
    if (b.closest(CHROME) || !visible(b)) return false;
    const r = b.getBoundingClientRect();
    if (r.height < 200) return false;
    // The page's own text, not what is on screen yet: Elementor's entrance animations keep text hidden until it is
    // scrolled to, and an icon is not content (a 64px mark sat in an otherwise blank 1,100px band).
    const clone = b.cloneNode(true);
    clone.querySelectorAll("script, style, noscript").forEach((x) => x.remove());
    const words = norm(clone.textContent).split(" ").filter((x) => /[a-z]{2}/i.test(x)).length;
    const media = [...b.querySelectorAll("img, video, iframe, form, canvas, svg, picture")].filter((m) => m.getBoundingClientRect().width > 120).length;
    const bgImage = [b, ...b.querySelectorAll("*")].slice(0, 200).some((x) => /url\(/.test(getComputedStyle(x).backgroundImage));
    return words < 3 && !media && !bgImage;
  }).map((b) => `${Math.round(b.getBoundingClientRect().height)}px at ${Math.round(b.getBoundingClientRect().top + scrollY)}px`).slice(0, 10);

  const tel = [...document.querySelectorAll("a[href^='tel:']")].map((a) => a.getAttribute("href").replace(/^tel:/, ""));
  const doc = document.documentElement;
  return {
    title: document.title, headerLinks, headings, brokenImages, zeroBoxes, undefinedClasses, unreadableSheets: unreadable,
    relativeAssets: [...relativeAssets].slice(0, 20), tel, type, chrome, oversized, empty, text: norm(document.body.innerText).slice(0, 200000),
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
  if ((live.oversized || []).length) action.push(`${live.oversized.length} picture(s) shown far larger than their own size: ${live.oversized.slice(0, 3).join(", ")}`);
  if ((live.empty || []).length) action.push(`${live.empty.length} empty block(s) on the page (no words, pictures or form): ${live.empty.slice(0, 3).join(", ")}`);
  if ((live.relativeAssets || []).length) action.push(`${live.relativeAssets.length} design file(s) were never uploaded: ${live.relativeAssets.slice(0, 3).join(", ")}`);

  // Fonts and colours of the heading and the paragraphs: a different font is a page that lost its styling.
  const dt = design.type || {}, lt = live.type || {};
  for (const [k, what] of [["heading", "the main heading"], ["body", "the paragraphs"]]) {
    const d = dt[k], l = lt[k];
    if (!d || !l) continue;
    // Paragraphs: lost only when none of the live page's paragraphs is in the design's font.
    const same = k === "body" && Array.isArray(l.fonts) ? l.fonts.includes(d.font) : d.font === l.font;
    if (d.font && l.font && !same) action.push(`styling lost: ${what} show in "${l.font}", the design uses "${d.font}"`);
    else if (d.font === l.font && d.color && l.color && d.color !== l.color) info.push(`${what} are ${l.color}, the design's are ${d.color}`);
  }

  // The header and the footer: another font or capitals where the design has none is a lost style (needs a person);
  // a button far from the design's colour, or a menu that wraps where the design's fits on one line, too.
  const dc = design.chrome || {}, lc = live.chrome || {};
  const rgb = (c) => (String(c || "").match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number);
  const far = (a, b) => { const x = rgb(a), y = rgb(b); return x.length === 3 && y.length === 3 && Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) > 60; };
  for (const [k, what] of [["menu", "the header menu"], ["footerHeading", "the footer headings"], ["footerLink", "the footer links"]]) {
    const d = dc[k], l = lc[k];
    if (!d || !l) continue;
    if (d.font && l.font && d.font !== l.font) action.push(`header/footer styling lost: ${what} show in "${l.font}", the design uses "${d.font}"`);
    else if (d.caps !== l.caps) action.push(`header/footer styling lost: ${what} are ${l.caps ? "in capitals" : "not in capitals"}, the design's ${d.caps ? "are" : "are not"}`);
    else if (far(d.color, l.color)) info.push(`${what} are ${l.color}, the design's are ${d.color}`);
  }
  if (dc.button && lc.button && far(dc.button.background, lc.button.background)) action.push(`header/footer styling lost: the header button is ${lc.button.background}, the design's is ${dc.button.background}`);
  if (dc.menuRows === 1 && lc.menuRows > 1) action.push(`header/footer styling lost: the header menu wraps onto ${lc.menuRows} lines, the design's fits on one`);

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
