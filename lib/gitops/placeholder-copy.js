"use strict";
// Placeholder text in an approved design ("Lorem ipsum…", "Placeholder bio goes here"), replaced before a ship.
//
// Mehul, 17 Nov 2026: never ship lorem ipsum, and never just delete it — Claude on the server writes the copy.
// Before, auditFixes.noLorem deleted the widgets after conversion and left empty shells (White Orchid, 9 Nov:
// three team cards with an empty "Read Bio", three review slides with stars and no quote, hero halves empty).
//
// Two kinds are never written by Claude, because they would be made up:
//  - a review or testimonial: a review is a real person's words. The whole review card is removed and the ship
//    says a real review is needed.
//  - facts: Claude is told to write general copy with no names, credentials, years, numbers, prices, awards,
//    guarantees or medical claims that are not already on the page.
// Every written piece is listed in the ship's warnings so a person reviews it before go-live.

const cheerio = require("cheerio");

// Designers mark every unwritten piece: "Placeholder Eyebrow", "Placeholder Headline", "Guest Name", "Award Title"
// (White Orchid's home design has 65 such words, not only the lorem ipsum).
const LOREM = /\blorem ipsum\b|\bdolor sit amet\b|\bconsectetur adipiscing\b|\bplaceholder\b|\bfinal content to come\b|\bguest name\b|\baward title\b/i;
// A block that states facts nobody may make up: a review, an award, a rating.
const FACT = /review|testimonial|quote|award|rating|badge|\brv\b|\brv[_-]/i;
// A placeholder that stands for a fact — a person's title, a name, a membership benefit, a price, a date. Claude
// filled "Placeholder Title" with "Read Bio" and "Placeholder benefit" with treatments the spa may not offer
// (real run, White Orchid, 17 Nov 2026): these are removed and reported instead.
const FACT_TEXT = /\bplaceholder (?:title|name|detail|role|position|credentials?|benefits?|price|cost|tier|features?|award|rating|reviews?|date|years?|number|address|phone|email|hours)\b|\bguest name\b|\baward title\b/i;
const TEXT_TAGS = "p, li, blockquote, h1, h2, h3, h4, h5, h6, figcaption, span, small, em, strong, a, div, td, dd";

const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
const wordCount = (s) => norm(s).split(" ").filter(Boolean).length;

/** The innermost elements of the page body whose text is placeholder copy. */
function findPlaceholders($) {
  const out = [];
  $("body").find(TEXT_TAGS).each((i, el) => {
    const $el = $(el);
    if ($el.closest("script, style, svg, head").length) return;
    if (!LOREM.test(norm($el.text()))) return;
    // innermost: no child element that itself carries the placeholder
    if ($el.find(TEXT_TAGS).toArray().some((c) => LOREM.test(norm($(c).text())))) return;
    out.push(el);
  });
  return out;
}

/**
 * The card a review, award or rating sits in (its figure, slide, card or list item: the quote AND the reviewer
 * line), so the whole card goes; null for ordinary copy.
 */
function reviewCard($, el) {
  const $el = $(el);
  const card = $el.closest("figure, li, article, [class*=slide], [class*=card], [class*=item], [class*=tile]").first();
  const scope = card.length ? card : $el.closest("blockquote").length ? $el.closest("blockquote") : $el;
  const classes = [scope, ...scope.parents().toArray().slice(0, 3).map((x) => $(x))]
    .map((x) => `${x.attr("class") || ""} ${(x[0] || {}).tagName || ""}`).join(" ");
  const fact = FACT.test(classes) || /★|☆/.test(scope.text()) || $el.closest("blockquote").length > 0;
  return fact ? scope : null;
}

/** What Claude needs about one placeholder: the section heading above it and the real words around it. */
function contextOf($, el) {
  const $el = $(el);
  const section = $el.closest("section, [class*=section], article, li, [class*=card]").first();
  const heading = norm((section.length ? section : $el.parent()).find("h1, h2, h3, h4").first().text())
    || norm($el.prevAll("h1, h2, h3, h4").first().text());
  const around = norm((section.length ? section : $el.parent()).text()).replace(norm($el.text()), " [THIS] ");
  return { heading: heading.slice(0, 120), around: around.slice(0, 600), tag: el.tagName, words: wordCount($el.text()) };
}

/** The prompt: one line per placeholder, answered one line per id. */
function brief({ businessName, pageTitle, items }) {
  return [
    `You are writing website copy for ${businessName || "a medical aesthetics / wellness practice"}, page "${pageTitle}".`,
    "The approved design has placeholder text in the places listed below. Write the real copy for each one.",
    "",
    "Rules:",
    "- Write about this business in general terms, in the tone of the words around it.",
    "- Invent nothing that a reader could take as a fact: no names of people, credentials, qualifications, years,",
    "  numbers, prices, awards, guarantees, statistics or medical claims unless they already appear in the words",
    "  around it. When the place is a person's bio, describe their role and care in general terms only.",
    "- About the same length as the placeholder (its word count is given). Plain text, no markdown, no quotes.",
    "",
    "Answer with one line per place and nothing else, in this exact form:",
    "P1: the copy for place P1",
    "",
    ...items.map((x) => `P${x.n} (${x.tag}, ${x.words} words) — section "${x.heading || "?"}" — around it: ${x.around}`),
  ].join("\n");
}

/** "P1: text" lines → {1: "text"}. */
function parseAnswer(text) {
  const out = {};
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.match(/^\s*\**P(\d+)\**\s*[:\-–]\s*(.+?)\s*$/);
    if (m && !LOREM.test(m[2])) out[Number(m[1])] = m[2].replace(/^["“]|["”]$/g, "");
  }
  return out;
}

/**
 * Replace a page's placeholder text. `call(prompt) -> Promise<string>` is the Claude call; when it fails or skips a
 * place, that element is removed (never shipped as lorem) and reported.
 * @returns {Promise<{html:string, written:{heading:string,text:string}[], reviewsRemoved:number, removed:{heading:string}[], error?:string}>}
 */
async function replacePlaceholders(html, { businessName = "", pageTitle = "", call }) {
  const $ = cheerio.load(String(html), { decodeEntities: false });
  const found = findPlaceholders($);
  const res = { html: String(html), written: [], reviewsRemoved: 0, removed: [], facts: [] };
  if (!found.length) return res;
  // First everything that is never written goes (review cards, facts), so Claude's context does not show them.
  const keep = [];
  for (const el of found) {
    if (!$(el).closest("html").length) continue;            // inside a card already removed
    const card = reviewCard($, el);
    if (card) { card.remove(); res.reviewsRemoved++; continue; }
    if (FACT_TEXT.test(norm($(el).text()))) {
      res.facts.push({ heading: contextOf($, el).heading, text: norm($(el).text()).slice(0, 60) });
      $(el).remove();
      continue;
    }
    keep.push(el);
  }
  // Other placeholders in the context read as "[to be written]", never as words to copy.
  const mask = (s) => s.replace(/[^.!?·]*(?:lorem ipsum|placeholder|guest name|award title|final content to come)[^.!?·]*[.!?·]?/gi, " [to be written] ")
    .replace(/(?:\s*\[to be written\]\s*)+/g, " [to be written] ").trim();
  const write = keep.map((el, i) => { const c = contextOf($, el); return { el, n: i + 1, ...c, heading: LOREM.test(c.heading) ? "" : c.heading, around: mask(c.around) }; });
  let answer = {};
  if (write.length) {
    try { answer = parseAnswer(await call(brief({ businessName, pageTitle, items: write }))); }
    catch (e) { res.error = String(e.message || e).slice(0, 160); }
  }
  for (const x of write) {
    const text = answer[x.n];
    if (text) { $(x.el).text(text); res.written.push({ heading: x.heading, text }); }
    else { res.removed.push({ heading: x.heading }); $(x.el).remove(); }
  }
  res.html = $.html();
  return res;
}

/** The ship's warning lines for one page. */
function describe(slug, r) {
  const lines = [];
  if (r.written.length) lines.push(`${slug}: placeholder text replaced by copy Claude wrote (${r.written.length}) — review it before go-live: ${r.written.map((w) => `"${w.text.slice(0, 80)}"`).join("; ")}`);
  if (r.reviewsRemoved) lines.push(`${slug}: ${r.reviewsRemoved} review(s) in the design were placeholders and were removed — add real reviews`);
  if (r.facts.length) lines.push(`${slug}: ${r.facts.length} placeholder fact(s) removed — need the client's real ones: ${r.facts.map((f) => `"${f.text}"${f.heading ? ` (${f.heading.slice(0, 40)})` : ""}`).join("; ")}`);
  if (r.removed.length) lines.push(`${slug}: ${r.removed.length} placeholder text(s) removed (no copy written${r.error ? `: ${r.error}` : ""}) — add the client's words`);
  return lines;
}

module.exports = { LOREM, findPlaceholders, replacePlaceholders, parseAnswer, brief, describe };
