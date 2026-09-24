"use strict";
/**
 * Assemble one page from reviewed parts, then look at the whole thing.
 *
 * Sections are reviewed alone, which catches everything inside a band but nothing
 * between two of them. A page can be four individually clean sections and still
 * repeat the same sentence twice, use the same photograph twice, or lurch between
 * spacings. Only a full-page screenshot shows that, so there is a second review
 * here with a deliberately narrow brief: cross-section problems only.
 */

const path = require("path");
const { planPage, PAGE_TITLES } = require("./blueprint.js");
const { buildSection } = require("./section.js");
const { render } = require("./render.js");
const { reviewPage } = require("./review.js");
const { tokensCss } = require("./tokens.js");

/**
 * Divide the image pool across a page's sections up front, so two sections can
 * never claim the same photograph. Biggest images go to the sections that show
 * them largest, which in practice means whatever comes first.
 */
function allocateImages(specs, pool) {
  const left = pool.slice().sort((a, b) => b.w * b.h - a.w * a.h);
  return specs.map((s) => left.splice(0, s.images));
}

/** The shipped document. Chrome is injected verbatim — same string, every page. */
function composePage(pageKey, sections, chrome, tokens, client) {
  const title = `${PAGE_TITLES[pageKey] || pageKey} · ${client.name || "Clinic"}`;
  return [
    "<!doctype html>",
    "<html lang='en'>",
    "<head>",
    "<meta charset='utf-8'>",
    "<meta name='viewport' content='width=device-width,initial-scale=1'>",
    `<title>${title}</title>`,
    "<link rel='preconnect' href='https://fonts.googleapis.com'>",
    "<link rel='preconnect' href='https://fonts.gstatic.com' crossorigin>",
    `<link rel='stylesheet' href='${tokens.fonts.href}'>`,
    `<style>${tokensCss(tokens)}</style>`,
    "<link rel='stylesheet' href='assets/base.css'>",
    "</head>",
    "<body>",
    chrome.header,
    "<main>",
    ...sections,
    "</main>",
    chrome.footer,
    "</body>",
    "</html>",
  ].join("\n");
}

/** What render() needs: one string, no <html> wrapper, chrome included. */
function pageBody(sections, chrome) {
  return [chrome.header, "<main>", ...sections, "</main>", chrome.footer].join("\n");
}

/**
 * @param {string} pageKey  index | services | about | contact
 * @param {object} ctx  { tokens, client, chrome, call, log, shotDir, rounds }
 * @returns {{html, body, clean, sections, pageDefects, height, shotPath}}
 */
async function buildPage(pageKey, ctx) {
  const log = ctx.log || (() => {});
  const specs = planPage(pageKey, ctx.client);
  const alloc = allocateImages(specs, ctx.tokens.images || []);

  log(`${pageKey}: ${specs.length} sections — ${specs.map((s) => s.type).join(", ")}`);

  const built = [];
  for (let i = 0; i < specs.length; i++) {
    built.push(await buildSection(specs[i], { ...ctx, images: alloc[i] }));
  }

  const dirty = built.filter((b) => !b.clean);
  const body = pageBody(built.map((b) => b.html), ctx.chrome);

  const shotPath = ctx.shotDir ? path.join(ctx.shotDir, `page-${pageKey}.jpg`) : null;
  const r = await render(body, ctx.tokens, { shotPath, title: pageKey });
  const page = await reviewPage(r.shot, pageKey, ctx.call);

  const pageHigh = page.defects.filter((d) => d.severity === "high");
  log(`${pageKey}: assembled ${r.height}px — ${dirty.length} unclean section(s), ${pageHigh.length} page-level defect(s)`);

  return {
    page: pageKey,
    html: composePage(pageKey, built.map((b) => b.html), ctx.chrome, ctx.tokens, ctx.client),
    body,
    sections: built,
    // A page is clean only if every section passed AND the page holds together.
    // Reporting the page-level findings without acting on them is how designgen
    // shipped: the repair loop is a later row, and until it exists an unclean
    // page must read as unclean rather than as "passed with notes".
    clean: dirty.length === 0 && pageHigh.length === 0,
    pageDefects: page.defects,
    height: r.height,
    imageCount: r.imageCount,
    shotPath,
  };
}

module.exports = { buildPage, composePage, pageBody, allocateImages };
