// An exact copy whose native document lost words: keep the page native and put back only the source
// section(s) that hold the lost words, as html widgets. Before this, a few lost words sent the WHOLE page
// to html widgets — Embodied (restyle-ship-1792419666223, 2026-10-19): home, about and sex-therapy were
// converted 97–98% native and all three shipped as html over 5–7 menu words ("Approach Team Therapists
// FAQ 720-443-1491") that sit in the mockup's menu twice (desktop + mobile) and were converted once.

const { topLevelChunks } = require("../compile");

const counts = (words) => { const m = new Map(); for (const w of words) m.set(w, (m.get(w) || 0) + 1); return m; };
const docStrings = (node) => { const out = []; (function walk(o) { if (typeof o === "string") out.push(o); else if (o && typeof o === "object") Object.values(o).forEach(walk); })(node); return out; };

/**
 * A word whose loss matters. One or two digits on their own are a slider's counter or a step number ("01 / 03"), which
 * a native slider draws itself: Twin Cities Periodontics, Dec 2026, lost "01" and "03" from its reviews slider and
 * the whole native "What Our Patients Say" section was swapped for the design's code, then flattened to plain text.
 */
const counts_ = (w) => !/^\d{1,2}$/.test(String(w));

/** The words of `source` (multiset) not found in `have`, leaving out bare counters (counts_). */
function missingWords(sourceWords, haveWords) {
  const have = counts(haveWords);
  const missing = [];
  for (const w of sourceWords) { if (!counts_(w)) continue; if (have.get(w)) have.set(w, have.get(w) - 1); else missing.push(w); }
  return missing;
}

const openTag = (c) => (c.match(/^<[^>]*>/) || [""])[0];
const tagName = (c) => ((c.match(/^<([a-zA-Z0-9-]+)/) || [])[1] || "").toLowerCase();
const innerOf = (c) => c.slice(openTag(c).length).replace(/<\/[a-zA-Z0-9-]+>\s*$/, "");
const labelled = (c) => /\bdata-screen-label=/i.test(openTag(c));

/**
 * The page's sections, as the agent maps them (one container per section): <main> is opened, and so is a
 * lone wrapper <div> around the whole page. A Claude Design export puts every section three wrappers down
 * (div#dc-root > div.sc-host > div > the sections, each with its data-screen-label); read as one block,
 * a few lost words pasted the WHOLE page back as html over one native section (Twin Cities Periodontics,
 * Dec 2026: Home and About showed twice). Each block keeps the opening tags of the wrappers it sat in
 * (`open`/`close`), so its markup kept as html still gets the wrappers' fonts and colours. The newer export
 * (Aesthetics Montecito) wraps them in <x-dc> beside a <template> thumbnail and a <helmet> of styles: those
 * hold no words and do not count against "lone".
 * @returns {{chunk:string, open:string, close:string}[]}
 */
const NO_CONTENT = /^(template|style|script|noscript|helmet|link|meta)$/;
const WRAPPER = (tag) => /^(div|main|article)$/.test(tag) || tag.includes("-");
function pageBlocks(html) {
  const body = (String(html).match(/<body\b[^>]*>([\s\S]*)<\/body>/i) || [, String(html)])[1]
    .replace(/<script\b[\s\S]*?<\/script>/gi, "");
  const out = [];
  const visit = (all, open, close) => {
    const chunks = all.filter((c) => !NO_CONTENT.test(tagName(c)));
    if (chunks.length === 1 && WRAPPER(tagName(chunks[0])) && !labelled(chunks[0])) {
      const kids = topLevelChunks(innerOf(chunks[0]));
      if (kids.some((c) => !NO_CONTENT.test(tagName(c)))) return visit(kids, open + openTag(chunks[0]), `</${tagName(chunks[0])}>` + close);
    }
    for (const c of chunks) {
      if (tagName(c) === "main") visit(topLevelChunks(innerOf(c)), open, close);
      else out.push({ chunk: c, open, close });
    }
  };
  visit(topLevelChunks(body), "", "");
  return out;
}

/** The page's sections as markup (see pageBlocks). */
function sourceBlocks(html) { return pageBlocks(html).map((b) => b.chunk); }

/** How many of the design's sections a block holds: each labelled element, else each <section> under a non-section. */
function sectionsIn(chunk) {
  const labels = (chunk.match(/\bdata-screen-label=/gi) || []).length;
  if (labels) return labels;
  return tagName(chunk) === "section" ? 1 : (chunk.match(/<section\b/gi) || []).length;
}

/** A block's name for the report: its design label ("2a Reviews"), else tag#id or tag#class. */
function nameOf(chunk) {
  const label = (openTag(chunk).match(/\bdata-screen-label=["']([^"']+)/i) || [])[1];
  if (label) return label;
  return (chunk.match(/^<([a-z0-9-]+)[^>]*?(?:\bid=["']([^"']+)|\bclass=["']([^"' ]+))?/i) || []).slice(1).filter(Boolean).join("#");
}

// A block with no section in it that holds most of the page's words is the page's wrapper, not a section:
// never kept as html. One section is always a section, however long (Contour's Botox page: 72% in one).
const MOST_OF_PAGE = 0.7;

const sourceCss = (html) => [...String(html).matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");

/**
 * @param {object} o
 * @param {object} o.doc          the agent's native document (not changed; a copy is returned)
 * @param {string} o.html         the source page as shipped
 * @param {Function} o.wordsOf    lib/design-agent wordsOf
 * @param {Function} o.bodyOf     lib/design-agent bodyOf (what the word check compares)
 * @returns {{doc:object|null, replaced:string[], missing:string[], stillMissing:string[], refused:string[]}}
 *          doc null = nothing was kept (keep the original native document as it is). Only single sections
 *          are ever kept: a block that holds two or more sections, or most of the page, is refused (named in
 *          `refused`) and its words stay in `stillMissing` for the report. The page always stays native.
 */
function keepLostSections({ doc, html, wordsOf, bodyOf }) {
  const missing = missingWords(wordsOf(bodyOf(html)), wordsOf(docStrings(doc).join(" ")));
  if (!missing.length) return { doc: null, replaced: [], missing, stillMissing: [], refused: [] };

  const all = pageBlocks(html).map((b) => ({ ...b, words: counts(wordsOf(b.chunk)), size: wordsOf(b.chunk).length }));
  const pageWords = all.reduce((a, b) => a + b.size, 0) || 1;
  const tooBig = (b) => sectionsIn(b.chunk) >= 2 || (sectionsIn(b.chunk) === 0 && b.size >= MOST_OF_PAGE * pageWords);
  const refused = all.filter(tooBig).map((b) => `${nameOf(b.chunk) || "a block"} (${sectionsIn(b.chunk) >= 2 ? sectionsIn(b.chunk) + " sections" : "most of the page"})`);
  const blocks = all.filter((b) => !tooBig(b));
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
  if (!picked.length) return { doc: null, replaced: [], missing, stillMissing: missing, refused };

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
      elements: [{ id: "g99h" + Math.random().toString(16).slice(2, 8), elType: "widget", widgetType: "html", settings: { html: blocks[i].open + blocks[i].chunk + blocks[i].close }, elements: [] }],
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
    replaced.push(nameOf(blocks[i].chunk) || `block ${i + 1}`);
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
  return { doc: out, replaced, missing, stillMissing, refused };
}

/**
 * The design's sections a converted page shows twice: two or more of its top-level containers each carry most
 * of the section's words. The word check passes a page shown twice (every word is there), so this is its own
 * check (Twin Cities Periodontics, Dec 2026: Home and About shipped native AND as one whole-page html widget,
 * and the report said nothing). A section is judged by the words only it has: words several sections share
 * (a repeated "Contact Us", the mockup's lorem ipsum) made sections look held twice. Sections with fewer than
 * `minWords` such words, and the header/footer, are skipped: a menu twice is normal.
 * @returns {string[]} the sections' names, in page order
 */
function sectionsShownTwice({ doc, html, wordsOf, minWords = 8, cover = 0.8 }) {
  const els = ((doc && doc.elements) || []).map((el) => new Set(wordsOf(docStrings(el).join(" ")).map((w) => w.toLowerCase())));
  const blocks = pageBlocks(html).map((b) => ({ b, words: new Set(wordsOf(b.chunk).map((w) => w.toLowerCase())) }));
  const inBlocks = new Map();
  for (const { words } of blocks) for (const w of words) inBlocks.set(w, (inBlocks.get(w) || 0) + 1);
  const out = [];
  for (const { b, words } of blocks) {
    const head = openTag(b.chunk);
    if (/^<(header|footer|nav)\b/i.test(head) || /\bdata-screen-label=["'][^"']*\b(nav|navigation|header|footer)\b/i.test(head)) continue;
    const own = [...words].filter((w) => inBlocks.get(w) === 1);
    if (own.length < minWords) continue;
    const holders = els.filter((ew) => own.filter((w) => ew.has(w)).length >= cover * own.length).length;
    if (holders >= 2) out.push(nameOf(b.chunk) || "a section");
  }
  return out;
}

module.exports = { keepLostSections, sectionsShownTwice, sourceBlocks, pageBlocks, sectionsIn, nameOf, missingWords, wordMatters: counts_ };
