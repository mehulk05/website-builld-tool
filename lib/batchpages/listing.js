"use strict";
/**
 * Links and cards to pages that went to draft (dedupe.js), on every page of the site: a card in a grid
 * (/services/: one container per treatment) is removed when the grid already has a card for the kept page,
 * else re-pointed to the kept page; any other link is re-pointed. Nothing links to a draft afterwards, and
 * no grid shows the same treatment twice.
 */

const esc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, (c) => "\\" + c);
// A site link to a page: after the site address ({{SITE_URL}}, https://host) or right after a quote (a relative
// href), optionally through /portfolio/ (Astra portfolio items: /botox-dysport/ redirects to /portfolio/botox-dysport/).
const linkRe = (slug, flags) => new RegExp(`(\\{\\{SITE_URL\\}\\}|https?://[^/"'\\s\\\\]+|\\\\?["'(=])(/portfolio)?/${esc(slug)}(/?)(?=\\\\?["'\\s?#<)]|$)`, flags);
/** Does this element (with its children) link to the page /slug/ (or /portfolio/slug/)? Any setting: link.url, html, editor text, items. */
function linksTo(el, slug) {
  return linkRe(slug, "i").test(JSON.stringify(el));
}
function anySlugIn(el, slugs) { return slugs.find((s) => linksTo(el, s)) || null; }

/** Re-point every link to the page `from` to the path `to` ("/x/" or "/portfolio/x/"); keeps the address form. */
function repoint(value, from, to) {
  const toPath = "/" + String(to).replace(/^\/+|\/+$/g, "");
  return JSON.parse(JSON.stringify(value).replace(linkRe(from, "gi"), (m, pre, _pf, slash) => `${pre}${toPath}${slash}`));
}

/**
 * @param {object} doc an Elementor page document
 * @param {Array<{from: string, to: string, toUrl?: string}>} moves  drafted slug → kept slug (toUrl: its path, /portfolio/x/ for a portfolio item)
 * @returns {{doc, removed: string[], repointed: string[]}}
 */
function fixLinks(doc, moves, pageSlugs = [], once = []) {
  if (!moves.length && !once.length) return { doc, removed: [], repointed: [] };
  const removed = [], repointed = [];
  const known = [...new Set([...pageSlugs, ...once, ...moves.flatMap((m) => [m.from, m.to])])];
  // The treatment pages an element links to. A card links to exactly one; a section of cards links to many
  // (aiviaesthetics /services/, 2026-12-01: treating any container that links to the page as its "card"
  // removed whole sections — 136 kB → 55 kB).
  const pagesOf = (el) => known.filter((s) => linksTo(el, s));
  const isBox = (e) => e && (e.elType === "container" || e.elType === "section" || e.elType === "column");
  // The cards of one top-level section: the outermost box that links to exactly one treatment page and sits among
  // 2+ sibling boxes (a grid row). Outermost, so a card's own image/text wrappers are not cards; never the section
  // itself. Compared across the whole section, not one row: aivi's "Explore every treatment" grid had the kept card
  // and the duplicate's card in different rows, and repointing the duplicate showed HydraFacial twice (2026-12-01).
  const cardsIn = (section) => {
    const found = [];
    const walk = (parent) => {
      const kids = parent.elements || [];
      const grid = kids.filter(isBox).length >= 2;
      for (const k of kids) {
        const p = isBox(k) ? pagesOf(k) : [];
        if (grid && p.length === 1) found.push({ node: k, parent, slug: p[0] });
        else walk(k);
      }
    };
    walk(section);
    return found;
  };
  const out = JSON.parse(JSON.stringify(doc));
  for (const section of out.elements || []) {
    const cards = cardsIn(section);
    for (const m of moves) {
      const mine = cards.filter((c) => c.slug === m.from);
      if (!mine.length) continue;
      const kept = cards.some((c) => c.slug === m.to);
      // The section already shows the kept page (or shows the duplicate twice): drop the duplicate card(s).
      const drop = kept ? mine : mine.slice(1);
      for (const c of drop) { c.parent.elements = c.parent.elements.filter((k) => k !== c.node); removed.push(m.from); }
    }
    // One card per page per section for the pages this batch wrote (an earlier run may have left two).
    for (const slug of once) {
      const mine = cardsIn(section).filter((c) => c.slug === slug);
      for (const c of mine.slice(1)) { c.parent.elements = c.parent.elements.filter((k) => k !== c.node); removed.push(slug); }
    }
  }
  let res = out;
  for (const m of moves) {
    if (linksTo(res, m.from)) { res = repoint(res, m.from, m.toUrl || `/${m.to}/`); repointed.push(m.from); }
  }
  return { doc: res, removed, repointed };
}

module.exports = { fixLinks, linksTo, repoint, anySlugIn };
