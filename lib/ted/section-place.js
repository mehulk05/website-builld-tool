"use strict";
// "Under OUR APPROACH, update to: …" names the section. The page editor changed a
// paragraph under another heading that happened to say "our approach to aesthetic
// care", and the run said done (test bank, Beauty Co home, 4 Nov). The text it
// changed must sit under the heading the sender named.
//
// named(quote) -> the section name the sender gave ("OUR APPROACH"), or "".
// misplaced(before, after, name) -> null when every changed text block of a ::doc
// view sits under that heading (or the heading is not on the page, so nothing can
// be said), else { heading } — the heading the change actually sits under.

const COPIES = require("./copies");
const norm = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/[^A-Za-z0-9&' ]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const HEAD = /^(?:title|title_text|heading|header)$/;

function named(quote) {
  const q = String(quote || "");
  for (const m of q.matchAll(/\b(?:under|in|on|below)\s+(?:the\s+)?["“']?([A-Za-z0-9][A-Za-z0-9&' ]{2,60}?)["”']?\s*(?:section\b|,|:|\.|\n|$|\s+(?:please|update|change|replace|section|use))/gi)) {
    const name = m[1].trim();
    // A page, not a section: "on the homepage", "on the Contact Us page".
    if (/^(?:the\s+)?(?:home\s*page|homepage|this page|page|website|site|footer|header|menu|dropdown|mobile|desktop|tablet)$|\bpage$/i.test(name)) continue;
    return name;
  }
  return "";
}

function misplaced(before, after, name) {
  const want = norm(name);
  if (!want) return null;
  const now = COPIES.blocks(after);
  const was = new Map(COPIES.blocks(before).map((b) => [`${b.id} ${b.key}`, b.text]));
  const heads = now.map((b, i) => ({ b, i })).filter(({ b }) => HEAD.test(b.key));
  const named = heads.filter(({ b }) => norm(b.text) === want);
  if (!named.length) return null;                                // not a heading here: no claim either way
  for (const [i, b] of now.entries()) {
    // A rewrite that only turned a non-breaking space into a space changed nothing a visitor reads.
    if (HEAD.test(b.key) || !was.has(`${b.id} ${b.key}`) || norm(was.get(`${b.id} ${b.key}`)) === norm(b.text)) continue;
    // Its section: the nearest named heading above it, with at most two other
    // headings (a subtitle, a tagline) between them.
    const ok = named.some(({ i: h }) => h < i && heads.filter(({ i: k }) => k > h && k < i).length <= 2);
    if (!ok) {
      const above = heads.filter(({ i: k }) => k < i).pop();
      return { heading: above ? String(above.b.text).replace(/<[^>]+>/g, "").trim().slice(0, 80) : "(top of the page)" };
    }
  }
  return null;
}

module.exports = { named, misplaced };
