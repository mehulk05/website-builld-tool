"use strict";
// Import a beta site the build tool did not build (made in WordPress/Elementor by hand, an old build):
// its published pages become version 1 of the client's page history, so TED's Pages & approval can show
// them (TED "Sync pages", Revitalize Medi-Spa / Dr. Chloe Goldman, 17 Nov 2026).
//
// Published pages and Astra Portfolio items (service pages on some betas), never blog posts. Empty placeholder stubs are skipped. A page that cannot be
// read is named and left out; the rest are imported. Nothing is written until at least one page was read,
// so a beta that does not answer leaves no client row behind.

const { isPlaceholderHtml } = require("../placeholder");

const slugOfPath = (p) => String(p || "").replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() || "home";

// Legal / system pages are not content to approve. Same list as TED's site inventory "other" kind
// (SiteInventoryScanner.OTHER), plus WordPress 404 page slugs ("custom-404").
const UTILITY = /^(privacy|privacy-policy|terms.*|accessibility.*|hipaa.*|disclaimer|legal|cookie.*|sitemap|thank-?you.*|thanks|cart|checkout|my-account|account|login|sample-page|coming-soon|maintenance|404|custom-404|page-not-found|search|notice-of-privacy-practices|refund.*|return.*|shipping.*|(.+-)?dashboard)$/i;
const isUtility = (slug) => UTILITY.test(String(slug || ""));

/** An error the HTTP layer answers with its status. */
function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

/**
 * Reads each listed page as the beta renders it.
 * @returns {Promise<{got: {slug, html}[], bad: string[], stubs: string[]}>}
 */
async function readBetaPages(list, betaUrl, fetchText) {
  const origin = new URL(betaUrl).origin;
  const seen = new Set();
  const unique = list.filter((p) => { const s = slugOfPath(p.path); if (seen.has(s)) return false; seen.add(s); return true; });
  const all = await Promise.all(unique.map(async (p) => ({
    slug: slugOfPath(p.path), html: String((await fetchText(origin + (p.path || "/")).catch(() => "")) || ""),
  })));
  const bad = all.filter((x) => x.html.length < 500 || !/<html|<body/i.test(x.html)).map((x) => x.slug);
  const stubs = all.filter((x) => !bad.includes(x.slug) && isPlaceholderHtml(x.html)).map((x) => x.slug);
  const got = all.filter((x) => !bad.includes(x.slug) && !stubs.includes(x.slug));
  return { got, bad, stubs };
}

/**
 * Published Astra Portfolio items: some betas keep their service pages there, not as WordPress pages
 * (Dr. Chloe Goldman: 19 "… in Miami, FL" treatment pages). TED's site inventory counts them as services.
 * A site without the post type answers 404/HTML: that is "none", not an error.
 */
async function portfolioList(betaUrl, fetchText) {
  const origin = new URL(betaUrl).origin;
  const out = [];
  for (let n = 1; n <= 5; n++) {
    let rows = null;
    try { rows = JSON.parse(String(await fetchText(`${origin}/wp-json/wp/v2/astra-portfolio?per_page=100&page=${n}&_fields=link,title,status`) || "")); } catch (e) { rows = null; }
    if (!Array.isArray(rows)) break;
    for (const r of rows) {
      if (r.status && r.status !== "publish") continue;
      try { out.push({ path: new URL(r.link).pathname, title: String((r.title && r.title.rendered) || "").replace(/<[^>]+>/g, "") }); } catch (e) { /* skip */ }
    }
    if (rows.length < 100) break;
  }
  return out;
}

/**
 * Lists, reads and stores a beta site's published pages (WordPress pages + Astra Portfolio items).
 * With `existing` (slugs the history already has), only the missing ones are imported: a re-sync adds what
 * is new on the beta and never re-imports a page that is there (its edits go through review, not a re-import).
 * @param {object} o
 * @param {string} o.betaUrl
 * @param {number} [o.tedClientId]
 * @param {object} o.db            lib/history/db (upsertClient, startGeneration, savePage, finishGeneration)
 * @param {Function} o.betaPageList (betaUrl) => {ok, pages: [{path, title}]}  (lib/coverage/scan)
 * @param {Function} o.fetchText    (url) => html
 * @param {string[]} [o.existing]  slugs already stored (a re-sync)
 * @returns {Promise<{clientId, imported: string[], skipped: string[], failed: string[], utility: string[], listed: number}>}
 */
async function importBeta({ betaUrl, tedClientId, db, betaPageList, fetchText, existing = null }) {
  const list = await betaPageList(betaUrl).catch((e) => { throw fail(502, "could not read the beta site's pages: " + e.message); });
  if (!list || !list.ok) throw fail(502, `the beta site did not list its pages (${betaUrl} /wp-json/wp/v2/pages) — is WordPress REST on and the site public?`);
  const portfolio = await portfolioList(betaUrl, fetchText).catch(() => []);
  const listed = [...list.pages, ...portfolio];
  const utility = listed.filter((p) => isUtility(slugOfPath(p.path))).map((p) => slugOfPath(p.path));
  const have = new Set(existing || []);
  const content = listed.filter((p) => !isUtility(slugOfPath(p.path)) && !have.has(slugOfPath(p.path)));
  if (existing) {
    if (!content.length) return { clientId: null, imported: [], skipped: [], failed: [], utility, listed: listed.length };
  } else if (!content.length) {
    throw fail(409, "the beta site has no published pages to import");
  }

  const { got, bad, stubs } = await readBetaPages(content, betaUrl, fetchText);
  if (!got.length) {
    if (existing) return { clientId: null, imported: [], skipped: stubs, failed: bad, utility, listed: listed.length };
    throw fail(409, "no page on the beta site could be imported"
      + (bad.length ? ` (could not read: ${bad.join(", ")})` : "") + (stubs.length ? ` (empty placeholders: ${stubs.join(", ")})` : ""));
  }

  const clientId = await db.upsertClient({ betaSiteUrl: betaUrl, tedClientId });
  if (!clientId) throw fail(503, "the history database did not answer, so the beta pages could not be stored");
  const gen = await db.startGeneration({ clientId, engine: "beta-import", jobDraftId: `beta-import-${Date.now()}` });
  if (!gen) throw fail(503, "the history database did not answer, so the beta pages could not be stored");
  for (const x of got) await db.savePage(gen.id, x.slug, x.html);
  await db.finishGeneration(gen.id, { status: "done", brand: { engine: "beta-import" } });
  return { clientId, imported: got.map((x) => x.slug), skipped: stubs, failed: bad, utility, listed: listed.length };
}

module.exports = { importBeta, readBetaPages, portfolioList, slugOfPath, isUtility };
