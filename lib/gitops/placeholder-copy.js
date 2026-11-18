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
// A stand-in for a picture: "Image placeholder" beside the brand mark (White Orchid's shop rows, 18 Nov 2026: the
// 88x60 mark shipped full width, about 1,400px, three times, and Claude wrote copy into the label).
const IMAGE_PH = /\b(?:image|photo|picture|logo|video|icon|graphic|illustration)\s+placeholder\b|\bplaceholder\s+(?:image|photo|picture|logo|video)\b/i;
// A price that is a placeholder: "$00", "$0.00", "$XX" (White Orchid's membership tiers: "$00 / month").
const PRICE_PH = /^\s*\$\s*(?:0+(?:[.,]0+)?|x{2,}(?:[.,]x+)?)\b/i;
// A card: the unit a list of offers, people or reviews is made of: <article>, <li>, <figure>, or an element with a
// class that IS a card ("tier", "team-card", "review-item"), not a part of one ("tier__price", "tier__n").
// Singular only: "tiers", "items", "cards" name the container the cards sit in (White Orchid's div.tiers counted as a
// card that was still standing once its three tiers had gone).
const CARD_WORD = /^(?:[\w-]*-)?(?:card|tier|item|slide|tile|member|plan)$/i;
const isCard = (el) => !!el && el.type === "tag" && (/^(?:article|li|figure)$/i.test(el.tagName)
  || String((el.attribs || {}).class || "").split(/\s+/).some((c) => c && !c.includes("__") && CARD_WORD.test(c)));
const closestCard = ($, el) => { let x = el; while (x && x.type === "tag") { if (isCard(x)) return x; x = x.parent; } return null; };
const cardsIn = ($, root) => $(root).find("*").toArray().filter(isCard);
// What does not make a card or section worth showing on its own: headings, eyebrows, numbering, buttons and arrows.
const CHROME_OF_BLOCK = "h1, h2, h3, h4, h5, h6, [class*=eyebrow], [class*=__n], [class*=-n], button, a[class*=btn], [class*=btn], a[class*=link], [class*=arrow], [class*=dots], [class*=nav]";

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

/** Words and pictures a block still shows once its headings, eyebrows, numbering and buttons are set aside. */
function substance($, el) {
  const c = $(el).clone();
  c.find(CHROME_OF_BLOCK).remove();
  const words = norm(c.text()).replace(/\b\d{1,2}\b/g, " ").split(" ").filter((w) => /[a-z]{2}/i.test(w)).length;
  const media = c.find("img, picture, video, iframe, form, canvas").length + c.find("svg").filter((i, x) => !$(x).closest("button, a").length && Number($(x).attr("width") || 0) > 40).length;
  return { words, media };
}

/**
 * After placeholders are taken out: lists left with no items go, then cards left with only a heading, a number or a
 * button, then a section whose cards all went or that shows nothing any more (White Orchid, 18 Nov 2026: three
 * membership tiers with "$00 / month" and empty benefit lists, and a reviews carousel with no slides, shipped as
 * empty dark and gold blocks). Returns the sections removed, by their eyebrow or heading.
 */
function pruneShells($, sections, cards = new Set()) {
  const gone = [];
  for (const sec of sections) {
    const $sec = $(sec);
    if (!$sec.closest("html").length) continue;
    $sec.find("ul, ol").each((i, l) => { if (!$(l).children("li").length) $(l).remove(); });
    let cardsBefore = 0, cardsLeft = 0;
    cardsIn($, sec).reverse().forEach((card) => {
      const $c = $(card);
      if (!$c.closest("html").length || cardsIn($, card).length) return;   // only the innermost cards still there
      cardsBefore++;
      // Only a card a placeholder was taken out of can be a shell: a short real item ("01 Injectable Artistry", a
      // link in a list) stays whatever its length.
      const sub = substance($, card);
      if (cards.has(card) && sub.words < 3 && !sub.media) $c.remove(); else cardsLeft++;
    });
    const sub = substance($, sec);
    const hadCards = $sec.attr("data-g99-cards") !== undefined;
    if ((sub.words < 3 && !sub.media) || (hadCards && cardsBefore > 0 && cardsLeft === 0)) {
      const name = $sec.attr("id") || norm($sec.find("[class*=eyebrow], h2, h1").first().text()) || "a section";
      gone.push(name.slice(0, 50));
      $sec.remove();
    }
  }
  return gone;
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
  const res = { html: String(html), written: [], reviewsRemoved: 0, removed: [], facts: [], images: [], sections: [] };
  if (!found.length) return res;
  // Sections that are made of cards (offers, tiers, people, reviews), marked before anything is taken out of them.
  $("section").each((i, sec) => { if (cardsIn($, sec).filter((c) => !cardsIn($, c).length).length >= 2) $(sec).attr("data-g99-cards", ""); });
  // The sections placeholders sit in, noted while they are still on the page (a removed element has no parent).
  const touched = new Set(), touchedCards = new Set();
  const note = (el) => {
    const sec = $(el).closest("section")[0]; if (sec) touched.add(sec);
    // The card it sits in, and the card around that (a placeholder benefit is itself an <li> inside a tier).
    for (const c of [closestCard($, el), closestCard($, el.parent)]) if (c) touchedCards.add(c);
  };
  for (const el of found) note(el);
  // First everything that is never written goes (review cards, facts), so Claude's context does not show them.
  const keep = [];
  for (const el of found) {
    if (!$(el).closest("html").length) continue;            // inside a card already removed
    // A picture's stand-in: the slot goes with its stand-in picture (the brand mark), and a real one is asked for.
    if (IMAGE_PH.test(norm($(el).text()))) {
      const slot = $(el).parent().find("img, svg, picture").length ? $(el).parent() : $(el);
      res.images.push({ heading: contextOf($, el).heading });
      slot.remove();
      continue;
    }
    const card = reviewCard($, el);
    if (card) { card.remove(); res.reviewsRemoved++; continue; }
    if (FACT_TEXT.test(norm($(el).text()))) {
      res.facts.push({ heading: contextOf($, el).heading, text: norm($(el).text()).slice(0, 60) });
      $(el).remove();
      continue;
    }
    keep.push(el);
  }
  // Placeholder prices ("$00 / month") are facts as well.
  $("body").find("p, span, div, strong, li").each((i, el) => {
    const $el = $(el);
    if ($el.children().not("small, sup, sub, span").length || !PRICE_PH.test(norm($el.text()))) return;
    res.facts.push({ heading: contextOf($, el).heading, text: norm($el.text()).slice(0, 40) });
    note(el);
    $el.remove();
  });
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
  res.sections = pruneShells($, [...touched], touchedCards);
  $("[data-g99-cards]").removeAttr("data-g99-cards");
  res.html = $.html();
  return res;
}

/** The ship's warning lines for one page. */
function describe(slug, r) {
  const lines = [];
  if (r.written.length) lines.push(`${slug}: placeholder text replaced by copy Claude wrote (${r.written.length}) — review it before go-live: ${r.written.map((w) => `"${w.text.slice(0, 80)}"`).join("; ")}`);
  if (r.reviewsRemoved) lines.push(`${slug}: ${r.reviewsRemoved} review(s) in the design were placeholders and were removed — add real reviews`);
  if (r.facts.length) lines.push(`${slug}: ${r.facts.length} placeholder fact(s) removed — need the client's real ones: ${r.facts.map((f) => `"${f.text}"${f.heading ? ` (${f.heading.slice(0, 40)})` : ""}`).join("; ")}`);
  if ((r.images || []).length) lines.push(`${slug}: ${r.images.length} image placeholder(s) removed — need the client's real pictures${r.images[0].heading ? ` (${[...new Set(r.images.map((x) => x.heading).filter(Boolean))].join(", ").slice(0, 80)})` : ""}`);
  if ((r.sections || []).length) lines.push(`${slug}: ${r.sections.length} section(s) removed because only placeholders were in them — add the client's content to bring them back: ${r.sections.join(", ")}`);
  if (r.removed.length) lines.push(`${slug}: ${r.removed.length} placeholder text(s) removed (no copy written${r.error ? `: ${r.error}` : ""}) — add the client's words`);
  return lines;
}

module.exports = { LOREM, IMAGE_PH, PRICE_PH, findPlaceholders, replacePlaceholders, parseAnswer, brief, describe, pruneShells, substance };
