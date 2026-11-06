"use strict";
/**
 * "Remove Under Eyes" where Under Eyes is one item of an accordion (or tab set):
 * the whole item goes - its title AND the content under it.
 *
 * Gig Harbor TED 95343 item 3: the request quoted the item as the screenshot
 * shows it, title and text together ("Under Eyes Dermal fillers can..."). In
 * the files the title is one field (items.4.item_title of a nested-accordion)
 * and the text sits in a child container, so the joined words were "not on
 * /fillers/ in this site's files" and nothing was done.
 *
 * Here the item is found by its title - the quote is the title, or starts with
 * it - and removed in code with the ::layout command the editor would use:
 *   REMOVE <accordion id> ITEM <n> CONTAINING "<title>"
 * which takes the item's content container and its title row together
 * (gitops-layout.js).
 *
 * match(item, views)            -> { rel, id, n, title } | null   (views: [{ rel, content }] ::doc)
 * applyTedItems(root, items, readView) -> { swaps, handled }
 */
const LOOSE = require("./loose-text");
const GJ = require("../../gitops-json");

const MARK_RE = /<!--G99 ([A-Za-z0-9_-]+) ((?:items|tabs)\.(\d+)\.(?:item_title|tab_title))-->([\s\S]*?)<!--\/G99 \1-->/g;
const REMOVE_WORDS = /\b(remove|delete|take out|get rid of|drop|eliminate)\b/i;
const norm = (s) => LOOSE.readable(s).toLowerCase().replace(/[.!?:]+$/, "").trim();

function isRemoval(it) {
  return !!(it && it.action === "do" && !it.literal && String(it.replaces || "").trim()
    && !["image", "menu", "style", "new-page", "link", "seo"].includes(it.kind)
    && REMOVE_WORDS.test(`${it.quote || ""} ${it.instruction || ""}`));
}

function match(it, views) {
  if (!isRemoval(it)) return null;
  const want = norm(it.replaces);
  const hits = [];
  for (const v of views || []) {
    if (!/elementor\.json::doc$/.test(v.rel || "")) continue;
    MARK_RE.lastIndex = 0;
    for (let m; (m = MARK_RE.exec(v.content || ""));) {
      const title = LOOSE.readable(m[4]);
      const t = norm(m[4]);
      if (t.length < 3) continue;
      if (want === t || want.startsWith(t + " ")) hits.push({ rel: v.rel, id: m[1], n: Number(m[3]), title });
    }
  }
  // Two accordions with the same title: which one is meant is a person's call.
  if (hits.length) return hits.length === 1 ? hits[0] : null;
  // The sender's own words for the item: "remove under eye filler" for the title
  // "Under Eyes" (TED 95343). Every word of a title of two words or more, in order,
  // singular or plural, in the sender's sentence or the quoted words.
  const said = ` ${stems(`${it.quote || ""} ${it.replaces || ""}`).join(" ")} `;
  const loose = [];
  for (const v of views || []) {
    if (!/elementor\.json::doc$/.test(v.rel || "")) continue;
    MARK_RE.lastIndex = 0;
    for (let m; (m = MARK_RE.exec(v.content || ""));) {
      const words = stems(m[4]);
      if (words.length < 2) continue;
      if (said.includes(` ${words.join(" ")} `)) loose.push({ rel: v.rel, id: m[1], n: Number(m[3]), title: LOOSE.readable(m[4]) });
    }
  }
  return loose.length === 1 ? loose[0] : null;
}
// "Under Eyes" -> ["under", "eye"]; "Cheeks and Midface" -> ["cheek", "and", "midface"].
const stems = (s) => LOOSE.readable(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));

function applyTedItems(root, items, readView) {
  const swaps = [], handled = new Set();
  (items || []).forEach((it, i) => {
    if (!isRemoval(it) || !it.files) return;
    const views = it.files.filter((r) => /elementor\.json::doc$/.test(r)).map((rel) => ({ rel, content: readView(rel) || "" }));
    const hit = match(it, views);
    if (!hit) return;
    const real = GJ.realPath(hit.rel);
    const words = hit.title.replace(/"/g, "").slice(0, 80);
    try {
      GJ.writeVirtual(root, `${real}${GJ.SEP}layout`, `REMOVE ${hit.id} ITEM ${hit.n} CONTAINING "${words}"`);
    } catch (e) {
      return;                                              // refused: left for the editor
    }
    handled.add(i + 1);
    it.result = { status: "done", how: "layout", note: `removed the whole "${hit.title}" item (its title and its text)` };
    swaps.push({ n: i + 1, what: it.title, replaces: hit.title, literal: "", files: [{ rel: hit.rel, count: 1 }] });
  });
  return { swaps, handled };
}

module.exports = { match, applyTedItems, isRemoval };
