"use strict";
// Import a beta site the build tool did not build (made in WordPress/Elementor by hand, an old build):
// its published pages become version 1 of the client's page history, so TED's Pages & approval can show
// them (TED "Sync pages", Revitalize Medi-Spa / Dr. Chloe Goldman, 17 Nov 2026).
//
// Pages only (published), never blog posts. Empty placeholder stubs are skipped. A page that cannot be
// read is named and left out; the rest are imported. Nothing is written until at least one page was read,
// so a beta that does not answer leaves no client row behind.

const { isPlaceholderHtml } = require("../placeholder");

const slugOfPath = (p) => String(p || "").replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() || "home";

// Legal / system pages are not content to approve. Same list as TED's site inventory "other" kind
// (SiteInventoryScanner.OTHER), plus WordPress 404 page slugs ("custom-404").
const UTILITY = /^(privacy|privacy-policy|terms.*|accessibility.*|hipaa.*|disclaimer|legal|cookie.*|sitemap|thank-?you.*|thanks|cart|checkout|my-account|account|login|sample-page|coming-soon|maintenance|404|custom-404|page-not-found|search|notice-of-privacy-practices|refund.*|return.*|shipping.*)$/i;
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
 * Lists, reads and stores a beta site's published pages for a client the history does not have yet.
 * @param {object} o
 * @param {string} o.betaUrl
 * @param {number} [o.tedClientId]
 * @param {object} o.db            lib/history/db (upsertClient, startGeneration, savePage, finishGeneration)
 * @param {Function} o.betaPageList (betaUrl) => {ok, pages: [{path, title}]}  (lib/coverage/scan)
 * @param {Function} o.fetchText    (url) => html
 * @returns {Promise<{clientId, imported: string[], skipped: string[], failed: string[], listed: number}>}
 */
async function importBeta({ betaUrl, tedClientId, db, betaPageList, fetchText }) {
  const list = await betaPageList(betaUrl).catch((e) => { throw fail(502, "could not read the beta site's pages: " + e.message); });
  if (!list || !list.ok) throw fail(502, `the beta site did not list its pages (${betaUrl} /wp-json/wp/v2/pages) — is WordPress REST on and the site public?`);
  const utility = list.pages.filter((p) => isUtility(slugOfPath(p.path))).map((p) => slugOfPath(p.path));
  const content = list.pages.filter((p) => !isUtility(slugOfPath(p.path)));
  if (!content.length) throw fail(409, "the beta site has no published pages to import");

  const { got, bad, stubs } = await readBetaPages(content, betaUrl, fetchText);
  if (!got.length) {
    throw fail(409, "no page on the beta site could be imported"
      + (bad.length ? ` (could not read: ${bad.join(", ")})` : "") + (stubs.length ? ` (empty placeholders: ${stubs.join(", ")})` : ""));
  }

  const clientId = await db.upsertClient({ betaSiteUrl: betaUrl, tedClientId });
  if (!clientId) throw fail(503, "the history database did not answer, so the beta pages could not be stored");
  const gen = await db.startGeneration({ clientId, engine: "beta-import", jobDraftId: `beta-import-${Date.now()}` });
  if (!gen) throw fail(503, "the history database did not answer, so the beta pages could not be stored");
  for (const x of got) await db.savePage(gen.id, x.slug, x.html);
  await db.finishGeneration(gen.id, { status: "done", brand: { engine: "beta-import" } });
  return { clientId, imported: got.map((x) => x.slug), skipped: stubs, failed: bad, utility, listed: list.pages.length };
}

module.exports = { importBeta, readBetaPages, slugOfPath, isUtility };
