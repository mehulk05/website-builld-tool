// An exact copy whose native document lost words: keep the page native and put back only the source
// section(s) that hold the lost words, as html widgets. Before this, a few lost words sent the WHOLE page
// to html widgets — Embodied (restyle-ship-1792419666223, 2026-10-19): home, about and sex-therapy were
// converted 97–98% native and all three shipped as html over 5–7 menu words ("Approach Team Therapists
// FAQ 720-443-1491") that sit in the mockup's menu twice (desktop + mobile) and were converted once.

const { topLevelChunks } = require("../compile");

const counts = (words) => { const m = new Map(); for (const w of words) m.set(w, (m.get(w) || 0) + 1); return m; };
const docStrings = (node) => { const out = []; (function walk(o) { if (typeof o === "string") out.push(o); else if (o && typeof o === "object") Object.values(o).forEach(walk); })(node); return out; };

/** The words of `source` (multiset) not found in `have`. */
function missingWords(sourceWords, haveWords) {
  const have = counts(haveWords);
  const missing = [];
  for (const w of sourceWords) { if (have.get(w)) have.set(w, have.get(w) - 1); else missing.push(w); }
  return missing;
}

/** The page's top-level blocks, as the agent maps them (one container per block); <main> is opened. */
function sourceBlocks(html) {
  const body = (String(html).match(/<body\b[^>]*>([\s\S]*)<\/body>/i) || [, String(html)])[1]
    .replace(/<script\b[\s\S]*?<\/script>/gi, "");
  const out = [];
  for (const c of topLevelChunks(body)) {
    if (/^<main\b/i.test(c)) out.push(...topLevelChunks(c.replace(/^<main\b[^>]*>/i, "").replace(/<\/main>\s*$/i, "")));
    else out.push(c);
  }
  return out;
}

const sourceCss = (html) => [...String(html).matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");

/**
 * @param {object} o
 * @param {object} o.doc          the agent's native document (not changed; a copy is returned)
 * @param {string} o.html         the source page as shipped
 * @param {Function} o.wordsOf    lib/design-agent wordsOf
 * @param {Function} o.bodyOf     lib/design-agent bodyOf (what the word check compares)
 * @returns {{doc:object|null, replaced:string[], missing:string[], stillMissing:string[]}}
 *          doc null = nothing was lost (keep the original) or the lost words could not be placed
 */
function keepLostSections({ doc, html, wordsOf, bodyOf }) {
  const missing = missingWords(wordsOf(bodyOf(html)), wordsOf(docStrings(doc).join(" ")));
  if (!missing.length) return { doc: null, replaced: [], missing, stillMissing: [] };
  const blocks = sourceBlocks(html).map((chunk) => ({ chunk, words: counts(wordsOf(chunk)) }));
  const need = counts(missing);
  // Greedy: the block that accounts for the most still-missing words, until none is left or none helps.
  const picked = [];
  for (;;) {
    let best = -1, bestScore = 0;
    blocks.forEach((b, i) => {
      if (picked.includes(i)) return;
      let s = 0; for (const [w, n] of need) s += Math.min(n, b.words.get(w) || 0);
      if (s > bestScore) { best = i; bestScore = s; }
    });
    if (best < 0) break;
    picked.push(best);
    for (const [w, n] of blocks[best].words) if (need.has(w)) { const left = need.get(w) - n; if (left > 0) need.set(w, left); else need.delete(w); }
    if (!need.size) break;
  }
  if (!picked.length) return { doc: null, replaced: [], missing, stillMissing: missing };

  const out = JSON.parse(JSON.stringify(doc));
  const els = out.elements || [];
  const sameShape = els.length === blocks.length;
  const overlap = (el, b) => { const ew = counts(wordsOf(docStrings(el).join(" "))); let s = 0; for (const [w, n] of b.words) s += Math.min(n, ew.get(w) || 0); return s; };
  const taken = new Set();
  const replaced = [];
  for (const i of picked.sort((a, b) => a - b)) {
    let at = sameShape ? i : -1;
    if (!sameShape) {
      // The native container that holds most of this block's words is its conversion.
      let bestScore = 0;
      els.forEach((el, j) => { if (taken.has(j)) return; const s = overlap(el, blocks[i]); if (s > bestScore) { bestScore = s; at = j; } });
    }
    const holder = {
      id: "g99k" + Math.random().toString(16).slice(2, 8), elType: "container", isInner: false,
      settings: { _title: "Kept as html (exact copy)", flex_direction: "column", content_width: "full",
        padding: { unit: "px", top: "0", right: "0", bottom: "0", left: "0", isLinked: false } },
      elements: [{ id: "g99h" + Math.random().toString(16).slice(2, 8), elType: "widget", widgetType: "html", settings: { html: blocks[i].chunk }, elements: [] }],
    };
    // Replace the native section this block became — unless that section is really another block's (the
    // desktop menu for the mobile one: same words), which replacing would lose. Whichever leaves fewer
    // words missing wins; a tie replaces, so the page does not say the same thing twice.
    const lostWith = (arr) => missingWords(wordsOf(bodyOf(html)), wordsOf(docStrings({ elements: arr }).join(" "))).length;
    const insertAt = Math.min(at >= 0 ? at + 1 : i, els.length);
    const asInsert = [...els.slice(0, insertAt), holder, ...els.slice(insertAt)];
    const asReplace = at >= 0 && !taken.has(at) ? els.map((el, j) => (j === at ? holder : el)) : null;
    if (asReplace && lostWith(asReplace) <= lostWith(asInsert)) { taken.add(at); els[at] = holder; }
    else els.splice(insertAt, 0, holder);
    replaced.push((blocks[i].chunk.match(/^<([a-z0-9-]+)[^>]*?(?:\bid=["']([^"']+)|\bclass=["']([^"' ]+))?/i) || []).slice(1).filter(Boolean).join("#") || `block ${i + 1}`);
  }
  // The kept sections are the mockup's own markup: they need its stylesheet. A different marker from the
  // whole-page data-g99-css, which withInlineCss reads as "the document already carries its CSS".
  const css = sourceCss(html);
  if (css.trim()) {
    els.unshift({ id: "g99c" + Math.random().toString(16).slice(2, 8), elType: "container", isInner: false,
      settings: { _title: "Kept sections' CSS", flex_direction: "column", content_width: "full" },
      elements: [{ id: "g99s" + Math.random().toString(16).slice(2, 8), elType: "widget", widgetType: "html",
        settings: { html: `<div hidden data-g99-section-css><style>\n${css}\n</style></div>` }, elements: [] }] });
  }
  out.elements = els;
  const stillMissing = missingWords(wordsOf(bodyOf(html)), wordsOf(docStrings(out).join(" ")));
  return { doc: stillMissing.length ? null : out, replaced, missing, stillMissing };
}

module.exports = { keepLostSections, sourceBlocks, missingWords };
