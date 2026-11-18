"use strict";
// Before a push replaces the site's menu (resources/menus.json): which links does the site's header show today that
// the new menu does not have? A deploy makes the WordPress menu equal to the file, so links somebody added in
// WordPress and that never reached the repo disappear (Magnolia, 18 Nov 2026: eight items of the Services dropdown,
// built by hand, were gone after a push; nothing had compared the two). Reported on the ship, never a reason to stop.

const cheerio = require("cheerio");

const label = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
/** "/services/botox/", from a full address, a {{SITE_URL}} address or a path; "" for "#", anchors and other sites' links. */
function pathOf(href, origin) {
  let h = String(href || "").trim().replace(/^\{\{SITE_URL\}\}/, "");
  if (!h || h.startsWith("#")) return "";
  if (/^(?:mailto|tel|sms|javascript):/i.test(h)) return "";
  if (/^https?:\/\//i.test(h)) {
    try { const u = new URL(h); if (origin && u.origin !== origin) return ""; h = u.pathname; } catch (e) { return ""; }
  }
  h = h.split(/[?#]/)[0];
  return ("/" + h.replace(/^\/+|\/+$/g, "") + "/").replace(/\/{2,}/g, "/");
}

/** The links of the header's menu in a page's HTML: [{label, href}]. Elementor's header template first, else <header>. */
function headerLinksIn(html) {
  const $ = cheerio.load(String(html || ""));
  const header = $("[data-elementor-type='header']").first().length ? $("[data-elementor-type='header']").first() : $("header").first();
  if (!header.length) return [];
  const scope = header.find("nav").length ? header.find("nav") : header;
  const seen = new Set(), out = [];
  scope.find("a[href]").each((i, a) => {
    const l = $(a).text().replace(/\s+/g, " ").trim(), href = String($(a).attr("href") || "");
    // Elementor prints the menu twice (desktop and the mobile dropdown): one of each.
    const k = label(l) + "|" + href;
    if (!l || l.length > 60 || seen.has(k)) return;
    seen.add(k); out.push({ label: l, href });
  });
  return out;
}

/** The header menu of the site as it is now. [] when the site does not answer. */
async function liveHeaderLinks(siteUrl, { fetchImpl = fetch } = {}) {
  const base = String(siteUrl || "").replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) return [];
  try {
    const r = await fetchImpl(base + "/", { signal: AbortSignal.timeout(20000), headers: { "User-Agent": "g99-build-tool" } });
    if (!r.ok) { try { await r.body?.cancel(); } catch (_) { /* drained */ } return []; }
    const origin = new URL(base).origin;
    return headerLinksIn(await r.text()).map((x) => ({ ...x, path: pathOf(x.href, origin) }));
  } catch (e) { return []; }
}

/**
 * @param {{label:string, href:string, path?:string}[]} live  the header's links today
 * @param {object} menusDoc                                    the menus.json about to be pushed
 * @returns {string[]} the labels of live links that no item of any pushed menu matches (by label or by page)
 */
function lostMenuLinks(live, menusDoc) {
  const items = ((menusDoc && menusDoc.menus) || []).flatMap((m) => m.items || []);
  const labels = new Set(items.map((it) => label(it.title)));
  const paths = new Set(items.map((it) => (it.object_slug ? `/${it.object_slug}/` : pathOf(it.url))).filter(Boolean));
  const lost = [];
  for (const l of live || []) {
    const p = l.path !== undefined ? l.path : pathOf(l.href);
    if (labels.has(label(l.label)) || (p && p !== "/" && paths.has(p))) continue;
    if (!lost.includes(l.label)) lost.push(l.label);
  }
  return lost;
}

/** One line for the ship's warnings, or null. */
function describe(lost) {
  if (!lost || !lost.length) return null;
  return `Menu check: ${lost.length} link(s) in the site's current header menu are not in the menu this push writes (${lost.slice(0, 8).join(", ")}${lost.length > 8 ? "…" : ""}). `
    + "If they were added in WordPress, add them again after the deploy.";
}

module.exports = { headerLinksIn, liveHeaderLinks, lostMenuLinks, describe, pathOf };
