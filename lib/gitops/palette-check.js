// Colours on new pages that the site's existing pages never use.
//
// Service pages are meant to take the core build's palette, but the agent also copies colours from the live
// site's markup: Aesthetics Montecito's service pages (12 Oct 2026) carried #0274be nine times — the Astra
// theme's default link blue from the old site — while every core page used the brand's browns and pinks.
// This only measures and reports (in the PR and the job), it changes nothing.
"use strict";

const HEX = /#([0-9a-f]{6}|[0-9a-f]{3})\b/gi;

function norm(h) {
  h = h.toLowerCase().replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return "#" + h;
}

function rgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Greys (including black and white) never count: every palette has them. */
function isGrey(h) {
  const [r, g, b] = rgb(h);
  return Math.max(r, g, b) - Math.min(r, g, b) < 16;
}

function dist(a, b) {
  const [r1, g1, b1] = rgb(a), [r2, g2, b2] = rgb(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
}

/** Every non-grey colour in a text, with how often it appears. */
function colours(text) {
  const out = new Map();
  for (const m of String(text).matchAll(HEX)) {
    const h = norm(m[0]);
    if (!isGrey(h)) out.set(h, (out.get(h) || 0) + 1);
  }
  return out;
}

/**
 * Colours the new pages use that are not close (within `near`, RGB distance) to any colour of the existing pages.
 * @param {Record<string,string>} newPages  slug → page source (compiled JSON or HTML)
 * @param {string[]} existing               sources of the pages already on the site
 * @returns {{ slug: string, colour: string, count: number }[]}  empty when there is nothing to compare with
 */
function offPalette(newPages, existing, near = 24) {
  const palette = new Set();
  for (const src of existing) for (const h of colours(src).keys()) palette.add(h);
  if (!palette.size) return [];
  const pal = [...palette];
  const out = [];
  for (const [slug, src] of Object.entries(newPages)) {
    for (const [h, count] of colours(src)) {
      if (!pal.some((p) => dist(p, h) <= near)) out.push({ slug, colour: h, count });
    }
  }
  return out.sort((a, b) => b.count - a.count);
}

module.exports = { offPalette, colours, isGrey };
