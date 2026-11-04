// The site's phone number, never the mockup's. A mockup is a design: its phone is the designer's placeholder or
// another business's (Drip Docx, 2026-11-03: the mockup said 703-677-1103, the business is 571-539-7006, and the
// restyled header and every page's "Visit" section shipped the mockup's).
"use strict";

// Not inside a longer digit run: Squarespace block ids ("yui_3_17_2_1_1789593006037") read as 789-593-0060.
const PHONE_RE = /(?<![\d_])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\d_])/g;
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

module.exports = { PHONE_RE, digitsOf, phonesIn, mainPhone, usePhone };
