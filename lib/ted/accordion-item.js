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
const path = require("path");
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
      if (said.includes(` ${words.join(" ")} `)) loose.push({ rel: v.rel, id: m[1], n: Number(m[3]), title: LOOSE.readable(m[4]), loose: true });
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
    const abs = path.join(root, real);
    const words = hit.title.replace(/"/g, "").slice(0, 80);
    let how;
    try {
      const doc = GJ.readJson(abs);
      const w = findEl(doc.elements, hit.id);
      if (!w) return;
      if ((w.el.elements || []).length <= 1) {
        // The accordion's only item: the layout command refuses to leave an empty
        // accordion, so the accordion itself goes (Gig Harbor rerun, 6 Nov: "Soles of
        // the Feet" on the underarm page stayed).
        w.list.splice(w.i, 1);
        GJ.writeJson(abs, doc);
        how = "the whole accordion (it was its only item)";
      } else {
        GJ.writeVirtual(root, `${real}${GJ.SEP}layout`, `REMOVE ${hit.id} ITEM ${hit.n} CONTAINING "${words}"`);
        how = "its title and its text";
      }
    } catch (e) {
      return;                                              // refused: left for the editor
    }
    swaps.push({ n: i + 1, what: it.title, replaces: hit.title, literal: "", files: [{ rel: hit.rel, count: 1 }] });
    // Found from the sender's sentence, the item may ask for more than this one
    // accordion item ("remove palms and soles of the feet": a Palms item and words in
    // a paragraph too). The editor still gets it; only an exact match is finished here.
    // "under eye filler" is the Under Eyes item and nothing else (one word over);
    // "palms and soles of the feet" also asks for Palms.
    if (hit.loose) {
      const left = stems(it.replaces).filter((w) => !stems(hit.title).includes(w));
      if (left.length > 1) return;
    }
    handled.add(i + 1);
    it.result = { status: "done", how: "layout", note: `removed the whole "${hit.title}" item (${how})` };
  });
  return { swaps, handled };
}

// ---- no blank accordion items -------------------------------------------------
// An edit that empties an accordion item's title or its text leaves a blank row on
// the page (Gig Harbor rerun, 6 Nov: the Sculptra FAQ about fillers - question and
// answer deleted, the row stayed). After the editor, an item that had words in the
// last commit and has none now is removed whole; the only item takes its accordion.
const PAIRED = { "nested-accordion": "items", "nested-tabs": "tabs" };
const TITLE_KEY = { "nested-accordion": "item_title", "nested-tabs": "tab_title" };
const TEXTY = ["editor", "title", "text", "html", "description_text", "title_text", "button_text", "caption"];
function findEl(list, id) {
  for (let i = 0; i < (list || []).length; i++) {
    const el = list[i];
    if (!el || typeof el !== "object") continue;
    if (String(el.id) === String(id)) return { list, i, el };
    const deeper = findEl(el.elements, id);
    if (deeper) return deeper;
  }
  return null;
}
// Anything a visitor would see in an item's content: words, or a widget that is not text.
function hasContent(el) {
  if (!el || typeof el !== "object") return false;
  const s = el.settings || {};
  if (el.elType === "widget" && !TEXTY.some((k) => k in s) && !["divider", "spacer"].includes(el.widgetType)) return true;
  for (const k of TEXTY) if (typeof s[k] === "string" && LOOSE.readable(s[k])) return true;
  for (const v of Object.values(s)) if (Array.isArray(v)) for (const row of v) if (row && typeof row === "object" && Object.values(row).some((x) => typeof x === "string" && /\p{L}/u.test(LOOSE.readable(x)) && !/^https?:/.test(x))) return true;
  return (el.elements || []).some(hasContent);
}
function itemsOf(doc) {
  const out = new Map();
  (function walk(list) {
    for (const el of list || []) {
      if (!el || typeof el !== "object") continue;
      const key = PAIRED[el.widgetType];
      if (key) {
        const rows = (el.settings && el.settings[key]) || [];
        (el.elements || []).forEach((kid, i) => out.set(String(kid.id), {
          acc: String(el.id), i,
          title: LOOSE.readable((rows[i] || {})[TITLE_KEY[el.widgetType]] || ""),
          filled: hasContent(kid),
        }));
      }
      walk(el.elements);
    }
  })(doc && doc.elements);
  return out;
}

/**
 * removeBlankItems(root, rel, headText) -> [{ rel, title, whole }]
 * rel: the real elementor.json path; headText: that file in the last commit.
 */
function removeBlankItems(root, rel, headText) {
  let head;
  try { head = JSON.parse(headText); } catch (_) { return []; }
  const abs = path.join(root, rel);
  let doc;
  try { doc = GJ.readJson(abs); } catch (_) { return []; }
  const was = itemsOf(head), now = itemsOf(doc);
  const blank = [];
  for (const [kid, it] of now) {
    const before = was.get(kid);
    if (!before || !before.title || !before.filled) continue;     // empty before: not this run's doing
    if (it.title && it.filled) continue;
    blank.push({ kid, acc: it.acc, title: before.title });
  }
  const out = [];
  for (const b of blank) {
    const w = findEl(doc.elements, b.acc);
    if (!w) continue;
    const idx = (w.el.elements || []).findIndex((k) => String(k.id) === b.kid);
    if (idx < 0) continue;
    if ((w.el.elements || []).length <= 1) { w.list.splice(w.i, 1); out.push({ rel, title: b.title, whole: true }); continue; }
    w.el.elements.splice(idx, 1);
    const key = PAIRED[w.el.widgetType];
    if (Array.isArray(w.el.settings && w.el.settings[key])) w.el.settings[key].splice(idx, 1);
    out.push({ rel, title: b.title, whole: false });
  }
  if (out.length) GJ.writeJson(abs, doc);
  return out;
}

module.exports = { match, applyTedItems, isRemoval, removeBlankItems };
