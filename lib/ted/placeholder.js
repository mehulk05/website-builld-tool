"use strict";
// Template filler text ("Lorem ipsum dolor sit amet, consectetur…") left next to
// new words. TED 95015 (Beauty Co, 3 Nov): two runs replaced part of the footer's
// Lorem paragraph, kept the rest ("…your individual goals.bore et dolore magna
// aliqua…") and both were reported "Completed", because the checks only asked
// whether the old words were gone and the new ones there.
//
// leftover(text, literal) -> the filler words still in `text` once the new words
// are taken out, or "" when there are none. Filler the new words themselves
// contain is not a leftover.

const FILLER = /\b(?:lorem ipsum|ipsum dolor|dolor sit amet|consectetur adipiscing|adipiscing elit|sed do eiusmod|eiusmod tempor|tempor incididunt|incididunt ut|labore et dolore|dolore magna|magna aliqua|ut enim ad|minim veniam|quis nostrud|nostrud exercitation|ullamco laboris|nisi ut aliquip|ex ea commodo|commodo consequat|duis aute irure|cillum dolore|fugiat nulla pariatur|excepteur sint occaecat)\b/i;

const flat = (s) => String(s == null ? "" : s).replace(/<[^>]+>/g, " ").replace(/&nbsp;| /g, " ").replace(/\s+/g, " ").trim();

function leftover(text, literal) {
  const lit = flat(literal);
  if (FILLER.test(lit)) return "";
  let rest = flat(text);
  if (lit) rest = rest.split(lit).join(" ");
  const m = rest.match(FILLER);
  if (!m) return "";
  // The words around the hit, from the start of its sentence where it is near.
  const from = Math.max(0, m.index - 20);
  return rest.slice(from, m.index + 80).replace(/\s+/g, " ").trim();
}

module.exports = { leftover, FILLER };
