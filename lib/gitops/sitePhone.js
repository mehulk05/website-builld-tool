// The site's phone number, never the mockup's. A mockup is a design: its phone is the designer's placeholder or
// another business's (Drip Docx, 2026-11-03: the mockup said 703-677-1103, the business is 571-539-7006, and the
// restyled header and every page's "Visit" section shipped the mockup's).
"use strict";

// Not inside a longer run of digits or letters: Squarespace block ids ("yui_3_17_2_1_1789593006037") read as
// 789-593-0060, and a hex section id ("6967f33c14e0767866022b9d", contour-med-aesthetics.com) as 076-786-6022.
const PHONE_RE = /(?<![\dA-Za-z_])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\dA-Za-z_])/g;
/** Ten digits, a leading US country code dropped. */
const digitsOf = (s) => String(s).replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
/** Every 10-digit phone number in `text`. */
const phonesIn = (text) => [...String(text).matchAll(PHONE_RE)].map((m) => digitsOf(m[0])).filter((d) => d.length === 10);

/** The one number a set of tel: links / texts shows most, or null when there is none or a tie. */
function mainPhone(texts) {
  const seen = new Map();
  for (const t of texts) for (const d of phonesIn(t)) seen.set(d, (seen.get(d) || 0) + 1);
  const ranked = [...seen].sort((a, b) => b[1] - a[1]);
  if (!ranked.length || (ranked[1] && ranked[1][1] === ranked[0][1])) return null;
  return ranked[0][0];
}

/**
 * Every number in `text` that is not one of the site's (`keep`) becomes `phone`, digit for digit, so
 * "(703) 677-1103" and "tel:7036771103" keep their shape. With `only`, just those numbers change.
 * Returns {text, swapped: [digits]}.
 */
function usePhone(text, phone, keep = [], only = null) {
  const ok = new Set([phone, ...keep]);
  const swapped = new Set();
  const out = String(text).replace(PHONE_RE, (m) => {
    const d = digitsOf(m);
    if (d.length !== 10 || ok.has(d) || (only && !only.includes(d))) return m;
    swapped.add(d);
    const lead = m.replace(/\D/g, "").length - 10;   // a leading country code stays
    let k = -1;
    return m.replace(/\d/g, (x) => { k++; return k < lead ? x : phone[k - lead]; });
  });
  return { text: out, swapped: [...swapped] };
}

/**
 * usePhone on what a visitor sees only: text nodes and tel: links. Never inside <script>, <style>, <svg> or any
 * other attribute — Contour, 13 Nov 2026: the raw-HTML swap matched "1100 120 1240" in the hero curve's path data
 * (d="…S1100 120 1240 260") and distorted the curve for three days.
 * @returns {{html:string, swapped:string[]}}
 */
function usePhoneInPage(html, phone, keep = [], only = null) {
  // Works on the page's own text, piece by piece, so nothing else in it changes by a byte (a parser re-writing
  // the page re-formatted its SVGs). Pieces: whole <script>/<style>/<svg>/<noscript>/<textarea> blocks and
  // comments (left alone), tags (only a tel: href changes), and the text between them (swapped).
  const swapped = new Set();
  const swap = (t) => { const r = usePhone(t, phone, keep, only); r.swapped.forEach((d) => swapped.add(d)); return r.text; };
  const PIECE = /<(script|style|svg|noscript|textarea)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->|<[^>]*>|[^<]+|</gi;
  const out = String(html).replace(PIECE, (m, block) => {
    if (block || m.startsWith("<!--")) return m;
    if (m.startsWith("<")) return m.replace(/(\bhref\s*=\s*["']\s*tel:)([^"']*)/i, (x, pre, num) => pre + swap(num));
    return swap(m);
  });
  return { html: out, swapped: [...swapped] };
}

/** Every phone a visitor sees on the page (text and tel: links; not scripts, styles or SVG data). */
function visiblePhones(html) {
  const s = String(html).replace(/<(script|style|svg|noscript)\b[\s\S]*?<\/\1>/gi, " ");
  const tel = [...s.matchAll(/href\s*=\s*["']tel:([^"']+)/gi)].map((m) => m[1]);
  const text = s.replace(/<[^>]+>/g, " ");
  return [...new Set([...phonesIn(text), ...tel.flatMap((t) => phonesIn(t))])];
}

module.exports = { PHONE_RE, digitsOf, phonesIn, mainPhone, usePhone, usePhoneInPage, visiblePhones };
