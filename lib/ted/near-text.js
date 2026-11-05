"use strict";
// The sender's quote with a typo. 'replace "Become a Beauty Collective member for a
// $200 intial fee" with …' was reported "not on the page" because the page says
// "initial" (test bank, 4 Nov). People retype what they read; a slip of a letter or
// two should still find the one sentence they meant.
//
// find(needle, contents) -> the page's own words that differ from the quote by a
// few letters, exactly as they stand in the content (so an exact swap can use them),
// or null when there is no such match or more than one different one. Only phrases
// of four or more words; the allowance is ~6% of the letters, at least 2.

const norm = (s) => String(s || "").toLowerCase().replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

function lev(a, b, cap) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length];
}

function find(needle, contents) {
  const want = norm(needle);
  const words = want.split(" ");
  if (words.length < 4) return null;
  const cap = Math.max(2, Math.ceil(want.length * 0.06));
  const wantSet = new Set(words);
  const hits = new Map();                                  // matched text -> distance
  for (const content of contents || []) {
    // Text between tags and markers: a match never runs across markup.
    for (const seg of String(content || "").split(/<[^>]*>|\n/)) {
      const toks = [...seg.matchAll(/\S+/g)];
      if (toks.length < words.length - 1) continue;
      for (let n = Math.max(1, words.length - 1); n <= words.length + 1; n++) {
        for (let i = 0; i + n <= toks.length; i++) {
          const win = toks.slice(i, i + n);
          if (win.filter((t) => wantSet.has(norm(t[0]))).length * 2 < words.length) continue;
          let raw = seg.slice(win[0].index, win[n - 1].index + win[n - 1][0].length);
          // "fee," for a quote ending "fee": the comma is the page's, not the quote's.
          if (!/[,.;:!?)]$/.test(want)) raw = raw.replace(/[,.;:!?)]+$/, "");
          const d = lev(norm(raw), want, cap);
          if (d <= cap && d > 0 && (!hits.has(raw) || hits.get(raw) > d)) hits.set(raw, d);
        }
      }
    }
  }
  if (!hits.size) return null;
  // Two different sentences that close ("$200" and "$300") is a guess between
  // them, so none. The same sentence in a desktop and a phone copy is one match.
  const all = [...hits.keys()];
  return new Set(all.map(norm)).size === 1 ? all.sort((a, b) => hits.get(a) - hits.get(b))[0] : null;
}

module.exports = { find, lev };
