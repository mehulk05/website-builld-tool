"use strict";
/**
 * Crawl the reference's inner pages for raw material.
 *
 * The home-page-only scrape yields 17 images on ruma.com, and after the face and
 * quality filters in images.js just 6 survive. Six photographs cannot carry four
 * pages — that shortage is why the Milestone B contact page shipped with a single
 * image and read as thin.
 *
 * So this goes deeper: the four core pages plus the individual treatment pages,
 * which is where a med spa keeps its actual photography.
 *
 * Two things come back, and the distinction matters:
 *
 *   images — taken and used directly. Hotlinked, per the standing decision.
 *
 *   outlines — what each treatment page is ABOUT and how it is laid out: its
 *     headings, how many bands it runs to, whether it carries an FAQ. This is
 *     reference material for OUR writing, never copy to reuse. The reference's
 *     prose describes the reference's practice; that confusion is what put
 *     "Discover the RUMA Difference" on a NUVO page and cost a day.
 *
 * Nothing here returns body prose, so nothing here can be pasted into a page.
 */

const { fetchReferenceHtml, BROWSER_HEADERS } = require("../designgen");

const TREATMENT_HINT = /(treatment|service|procedure|injectable|filler|botox|laser|facial|skin|body|contour|wellness|aesthetic|peel|micro|morpheus|ipl|hydra)/i;
const SKIP = /(blog|news|post|privacy|terms|policy|career|job|login|account|cart|checkout|gift|shop\/?$|\.(jpg|png|pdf|webp|svg)$)/i;

const textOf = (s) => String(s).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** The four pages we are building. Their counterparts are always worth reading. */
const CORE_HINT = /(^|\/)(about|about-us|our-story|team|contact|location|visit|find-us|services?)(\/|$)/i;

/**
 * Same-origin candidate links.
 *
 * Core pages are taken first and unconditionally. Sorting purely by
 * treatment-likeness filled the whole budget with treatment pages on ruma.com and
 * never read /about-us or the location page at all — which are exactly the two
 * whose counterparts we have to write.
 */
function findPages(html, baseUrl, max) {
  const origin = new URL(baseUrl).origin;
  const seen = new Set([new URL(baseUrl).pathname.replace(/\/$/, "")]);
  const core = [];
  const treatments = [];
  const rest = [];
  for (const m of html.matchAll(/<a\b[^>]*?href=["']([^"'#]+)["']/gi)) {
    let u;
    try { u = new URL(m[1], baseUrl); } catch (e) { continue; }
    if (u.origin !== origin) continue;
    const p = u.pathname.replace(/\/$/, "");
    if (!p || seen.has(p) || SKIP.test(p)) continue;
    seen.add(p);
    const row = { url: u.origin + u.pathname, path: p };
    if (CORE_HINT.test(p)) core.push(row);
    else if (TREATMENT_HINT.test(p)) treatments.push(row);
    else rest.push(row);
  }
  // Core first, then treatment pages — they carry most of the photography.
  return [...core, ...treatments, ...rest].slice(0, Math.max(max, core.length));
}

/** Headings and shape. Deliberately NOT the body copy. */
function outline(html, url) {
  const headings = [...html.matchAll(/<(h1|h2|h3)[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((m) => ({ level: m[1].toLowerCase(), text: textOf(m[2]).slice(0, 90) }))
    .filter((h) => h.text && h.text.length > 2)
    .slice(0, 18);
  // No band count here on purpose. Counting <section> reported 0 for every page
  // on ruma.com, which builds its layout from divs — a metric that is wrong the
  // same way on every input is worse than no metric, because it reads as a fact.
  return {
    url,
    title: textOf((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [, ""])[1]).slice(0, 90),
    headings,
    hasFaq: /faq|frequently asked/i.test(html),
    hasForm: /<form\b/i.test(html),
  };
}

/**
 * The site's own nav links — label + destination — read straight off the home
 * page's <nav>, or the whole page if it has none. Reused later to build the
 * FULL real nav on the new site, not the ~4-link version this tool used to ship.
 */
function navLinks(html, baseUrl) {
  const origin = new URL(baseUrl).origin;
  const scope = (html.match(/<nav\b[\s\S]*?<\/nav>/gi) || []).join(" ") || html;
  const out = [];
  const seen = new Set();
  for (const m of scope.matchAll(/<a\b[^>]*?href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u;
    try { u = new URL(m[1], baseUrl); } catch (e) { continue; }
    const label = textOf(m[2]).slice(0, 40);
    if (!label || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    out.push({ label, path: u.pathname.replace(/\/$/, ""), sameOrigin: u.origin === origin });
  }
  return out.slice(0, 40);
}

/**
 * The reference's menu MARKUP, cleaned down to structure: tags, href and class.
 *
 * navLinks() flattens a menu to label→path pairs, and on real sites that loses
 * what matters. Squarespace (dripdocx, 2026-09-25) makes each dropdown parent a
 * <button> — not an <a>, so it vanished — and ships a mobile copy of the menu
 * whose folder links carry screen-reader text ("Folder: Skin Treatments") and a
 * "Back" link per submenu. Those came out as 22 flat nav items. Every builder has
 * its own version of this, so the markup goes to the model (navBlock) and the
 * model reads the structure; code only makes it small.
 */
function navMarkup(html) {
  const blocks = html.match(/<nav\b[\s\S]*?<\/nav>/gi) || html.match(/<header\b[\s\S]*?<\/header>/gi) || [];
  const seen = new Set();
  const out = [];
  for (const b of blocks) {
    const clean = b
      .replace(/<(script|style|svg|noscript)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/<img\b[^>]*>/gi, "")
      // Keep href and class (class is how a page says "visually-hidden" or
      // "folder"); drop every other attribute.
      .replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi, (m, tag, attrs) => {
        const keep = [...attrs.matchAll(/\b(href|class|aria-hidden)\s*=\s*("[^"]*"|'[^']*')/gi)].map((a) => `${a[1]}=${a[2]}`);
        return `<${tag}${keep.length ? " " + keep.join(" ") : ""}>`;
      })
      .replace(/\s+/g, " ")
      .trim();
    if (!clean || seen.has(clean)) continue;   // desktop menus are often rendered twice
    seen.add(clean);
    out.push(clean);
  }
  return out.join("\n").slice(0, 14000);
}

function imageUrls(html, baseUrl) {
  const out = new Set();
  const abs = (u) => { try { return new URL(u, baseUrl).href; } catch (e) { return null; } };
  for (const m of html.matchAll(/<img\b[^>]*?\b(?:data-lazy-src|data-src|src)=["']([^"']+)["']/gi)) {
    const u = abs(m[1]);
    // data: URIs are lazy-load spacers; images.js drops them anyway, but there is
    // no reason to carry a few hundred KB of them through the pipeline first.
    if (u && !/^data:/i.test(u)) out.add(u);
  }
  for (const m of html.matchAll(/style=["'][^"']*background-image\s*:\s*url\((['"]?)([^)'"]+)\1\)/gi)) {
    const u = abs(m[2]);
    if (u && !/^data:/i.test(u)) out.add(u);
  }
  return [...out];
}

/**
 * Measure every candidate at once in a real browser.
 *
 * Parsing width/height attributes is unreliable — most of these images carry
 * none, or carry the CSS size rather than the file's. naturalWidth is the truth,
 * and it doubles as a liveness check: anything that fails to decode reports 0
 * and drops out here instead of shipping as a broken image.
 */
async function measure(urls, log) {
  if (!urls.length) return [];
  const { chromium } = require("playwright");
  const br = await chromium.launch();
  try {
    const page = await (await br.newContext({ userAgent: BROWSER_HEADERS["User-Agent"] })).newPage();
    await page.setContent("<!doctype html><html><body></body></html>");
    const out = await page.evaluate(async (list) => {
      const one = (src) => new Promise((res) => {
        const i = new Image();
        i.onload = () => res({ src, w: i.naturalWidth, h: i.naturalHeight });
        i.onerror = () => res({ src, w: 0, h: 0 });
        i.src = src;
        setTimeout(() => res({ src, w: i.naturalWidth || 0, h: i.naturalHeight || 0 }), 12000);
      });
      const done = [];
      for (let i = 0; i < list.length; i += 10) done.push(...await Promise.all(list.slice(i, i + 10).map(one)));
      return done;
    }, urls);
    const live = out.filter((im) => im.w > 0 && im.h > 0);
    log(`images: measured ${urls.length}, ${live.length} decoded`);
    return live.map((im) => ({ ...im, alt: "" }));
  } finally {
    await br.close();
  }
}

/**
 * @param {string} url  the reference site
 * @param {object} opts { log, maxPages }
 * @returns {{home, outlines: Array, images: Array}}
 */
async function crawlReference(url, opts = {}) {
  const log = opts.log || (() => {});
  const maxPages = opts.maxPages || 8;

  const full = /^https?:\/\//i.test(url) ? url : "https://" + url;
  const home = await fetchReferenceHtml(full, log);
  const base = home.finalUrl;

  const targets = findPages(home.html, base, maxPages);
  log(`crawl: ${targets.length} inner page(s) — ${targets.map((t) => t.path).join(", ")}`);

  const outlines = [outline(home.html, base)];
  const urls = new Set(imageUrls(home.html, base));

  for (const t of targets) {
    try {
      const r = await fetchReferenceHtml(t.url, () => {});
      outlines.push(outline(r.html, t.url));
      const before = urls.size;
      for (const u of imageUrls(r.html, r.finalUrl)) urls.add(u);
      log(`  ${t.path}  +${urls.size - before} image(s)`);
    } catch (e) {
      // One unreachable inner page is not a reason to lose the crawl.
      log(`  ${t.path}  skipped: ${e.message.slice(0, 60)}`);
    }
  }

  const images = await measure([...urls], log);
  const nav = navLinks(home.html, base);
  return { home: base, outlines, images, nav, navHtml: navMarkup(home.html) };
}

module.exports = { crawlReference, findPages, outline, imageUrls, measure, navLinks, navMarkup };
