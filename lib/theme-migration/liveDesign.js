"use strict";
// Which design a beta page is in, read from the live page itself, so pages changed outside TED and the build tool
// (rebuilt by hand in Elementor, built by another tool) are counted right. page_designs only knows the pages a TED
// move shipped: Aivi's About was rebuilt by hand in the new design and still showed "Old design" (1 Dec 2026).
//
// Measured on Aivi's 16 beta pages before choosing the rule (1 Dec 2026): every new-design page renders inside
// the site's shared Elementor header and footer (the same template ids as the home page: 36 / 35) and has no
// menu of its own; every old page is an "Elementor canvas" page that draws its own header and menu inside the
// page. A section-by-section match against the template page could not tell them apart (new pages 27%, old 27%).
//
//   classify(html, ref) → { design: "new"|"old"|"empty"|"missing", why }
//   ref = { header, footer } — the shared template ids of a page known to be in the new design (the home page)
//   refOf(html) → { header, footer } | null

const cheerio = require("cheerio");

function refOf(html) {
  const $ = cheerio.load(String(html || ""));
  const header = $("[data-elementor-type=header]").first().attr("data-elementor-id") || null;
  const footer = $("[data-elementor-type=footer]").first().attr("data-elementor-id") || null;
  return header && footer ? { header, footer } : null;
}

function classify(html, ref, status = 200) {
  if (status === 404 || status === 410) return { design: "missing", why: "the page is not on the beta site (404)" };
  const $ = cheerio.load(String(html || ""));
  const body = String($("body").attr("class") || "");
  if (/\berror404\b/.test(body)) return { design: "missing", why: "the page is not on the beta site (404)" };
  const page = $("[data-elementor-type=wp-page], [data-elementor-type=wp-post]").first();
  const text = page.length ? page.text().replace(/\s+/g, " ").trim() : "";
  if (page.find(".g99-placeholder").length || (page.length && page.find("[data-widget_type]").length <= 2 && text.length < 300)) {
    return { design: "empty", why: "a placeholder page with no content yet" };
  }
  const own = refOf(html);
  const ownMenu = page.find("nav, .elementor-nav-menu, [data-widget_type^='nav-menu']").length > 0;
  const canvas = /elementor-template-canvas|elementor_canvas/.test(body);
  if (ref && own && own.header === ref.header && own.footer === ref.footer && !ownMenu && !canvas) {
    return { design: "new", why: "uses the new design's shared header and footer" };
  }
  const why = canvas || ownMenu ? "draws its own header and menu (the old design's canvas layout)"
    : !own ? "has no shared header and footer" : "uses a different header or footer than the new design";
  return { design: "old", why };
}

/**
 * Fetch and classify pages of one beta site. pages = [{ slug, path }]. ref comes from the home page (or the first
 * page given in the new design). fetchPage(url) → { status, html } (injectable for tests). Up to 6 at a time.
 * Returns { ref, pages: { slug: { design, why } } }; a page that could not be read is left out.
 */
async function detect(betaUrl, pages, { fetchPage = defaultFetch, refPath = "/" } = {}) {
  const base = String(betaUrl || "").replace(/\/+$/, "");
  const home = await fetchPage(base + refPath).catch(() => null);
  const ref = home && home.status === 200 ? refOf(home.html) : null;
  const out = {};
  if (!ref) return { ref: null, pages: out };
  const queue = [...pages];
  const worker = async () => {
    while (queue.length) {
      const p = queue.shift();
      try { const r = await fetchPage(base + (p.path || `/${p.slug}/`)); out[p.slug] = classify(r.html, ref, r.status); }
      catch (e) { /* unreadable now: no answer for this page */ }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return { ref, pages: out };
}

async function defaultFetch(url) {
  const r = await fetch(url + (url.includes("?") ? "&" : "?") + "g99check=" + Date.now(), { redirect: "follow", signal: AbortSignal.timeout(20000) });
  return { status: r.status, html: await r.text() };
}

module.exports = { classify, refOf, detect };
