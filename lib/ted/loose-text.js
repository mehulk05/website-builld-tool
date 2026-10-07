"use strict";
/**
 * Words as a visitor reads them, found in text as Elementor stores it.
 *
 * A request quotes the page as it looks on screen. The ::doc view holds the same
 * words with markup in between, and the exact search missed every one of these
 * (TED 86140, Mercer Family Dentistry, 4 of 5 items reported "not on the page"):
 *   - inline tags:   "Certified and</span> <span style=…>Award winning</span><br>Dental Care"
 *   - entities:      "Terms &amp; Condition"
 *   - a link + nbsp: "to&nbsp;<a href=…>Tri-Cities Family Dentist</a>&nbsp;as stress free"
 *   - CSS case:      the screenshot shows "Certified And Award Winning", the file has "and"
 *
 * find(content, phrase)            -> [{ start, end, toks: [{ s, e }], gaps: [{ s, e }] }]
 * rewrite(content, m, from, to)    -> content with that one match changed word by word, or null
 *
 * The rewrite changes only the words that differ and keeps every tag and entity
 * it does not have to touch, so the blue "Certified and" span and the link around
 * "Tri-Cities Family Dentist" survive the edit.
 */

// A token is a word (letters/digits, with an inner apostrophe) or one punctuation
// mark. Hyphens and spaces are what separates tokens: "stress free" and
// "stress-free" are the same two words, and which one is wanted is the gap.
const TOKEN_RE = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|[^\s\p{L}\p{N} \-‐‑–]/gu;

const esc = (ch) => ch.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const CHAR = {
  "&": "(?:&amp;|&#0?38;|&)",
  "'": "(?:'|’|‘|&#0?39;|&apos;|&rsquo;|&lsquo;|&#821[67];)",
  "’": "(?:'|’|‘|&#0?39;|&apos;|&rsquo;|&lsquo;|&#821[67];)",
  '"': '(?:"|“|”|&quot;|&ldquo;|&rdquo;|&#822[01];)',
  "“": '(?:"|“|”|&quot;|&ldquo;|&rdquo;|&#822[01];)',
  "”": '(?:"|“|”|&quot;|&ldquo;|&rdquo;|&#822[01];)',
  "—": "(?:—|&mdash;|&#8212;)",
  "<": "(?:<|&lt;)", ">": "(?:>|&gt;)",
};
const tokPattern = (t) => [...t].map((ch) => CHAR[ch] || esc(ch)).join("");
// Inline markup between words. Never an HTML comment: the ::doc view's own
// <!--G99 …--> markers are comments, and a match must not run from one field
// into the next.
const TAG = "<(?!!--)[^<>]*>";
const SPACE = "[\\s\\u00a0\\-‐‑–]|&nbsp;|&#160;|&ndash;|&#8211;";
const GAP = `(?:${SPACE}|${TAG})+`;        // the phrase had a space or hyphen here
const TIGHT = `(?:${TAG})*`;                // the phrase had nothing here ("hand.")
const WORDCH = /[\p{L}\p{N}]/u;

function tokenize(s) {
  const toks = [], gaps = [];
  const str = String(s || "");
  let last = 0, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(str))) {
    if (toks.length) gaps.push(str.slice(last, m.index));
    toks.push(m[0]);
    last = m.index + m[0].length;
  }
  return { toks, gaps };
}
const gapKind = (g) => (/[-‐‑–]|&ndash;|&#8211;/.test(g) ? "-" : /[\s ]|&nbsp;|&#160;/.test(g) ? " " : "");

function compile(phrase) {
  const { toks, gaps } = tokenize(phrase);
  if (!toks.length) return null;
  let src = WORDCH.test(toks[0][0]) ? "(?<![\\p{L}\\p{N}])" : "";
  toks.forEach((t, i) => {
    if (i) src += `(${gapKind(gaps[i - 1]) ? GAP : TIGHT})`;
    src += `(${tokPattern(t)})`;
  });
  if (WORDCH.test(toks[toks.length - 1].slice(-1))) src += "(?![\\p{L}\\p{N}])";
  return { re: new RegExp(src, "giud"), toks, gaps };
}

function find(content, phrase) {
  const c = compile(phrase);
  if (!c) return [];
  const out = [];
  const text = String(content || "");
  c.re.lastIndex = 0;
  for (let m; (m = c.re.exec(text));) {
    // Inside a tag is an attribute ("/faq/" in an href), not words on the page.
    if (text.lastIndexOf("<", m.index) > text.lastIndexOf(">", m.index)) { if (!m[0].length) c.re.lastIndex++; continue; }
    const toks = [], gaps = [];
    // Groups alternate token, gap, token, … starting with the first token.
    for (let g = 1; g < m.indices.length; g++) {
      const [s, e] = m.indices[g];
      (g % 2 ? toks : gaps).push({ s, e });
    }
    out.push({ start: m.index, end: m.index + m[0].length, toks, gaps, text: m[0] });
    if (m[0].length === 0) c.re.lastIndex++;
  }
  return out;
}

// The words a visitor reads in a stretch of stored text.
function readable(s) {
  return String(s || "").replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;|&#0?38;/gi, "&").replace(/&#0?39;|&apos;|&rsquo;|&lsquo;|&#821[67];/gi, "'")
    .replace(/&quot;|&ldquo;|&rdquo;|&#822[01];/gi, '"').replace(/&mdash;|&#8212;/gi, "—").replace(/&ndash;|&#8211;/gi, "–")
    .replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/ /g, " ").replace(/\s+/g, " ").trim();
}

// Longest common subsequence of two token lists, compared without case: which
// old token each new token keeps. Returns pairs [oldIndex, newIndex].
function align(a, b) {
  const A = a.map((t) => t.toLowerCase()), B = b.map((t) => t.toLowerCase());
  const L = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) {
    L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const pairs = [];
  for (let i = 0, j = 0; i < A.length && j < B.length;) {
    if (A[i] === B[j]) { pairs.push([i, j]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}
const tagsIn = (s) => (String(s).match(new RegExp(TAG, "g")) || []).join("");
const encodeLike = (word, stored) => (/&amp;/.test(stored) ? word.replace(/&(?!amp;|#?\w+;)/g, "&amp;") : word);

/**
 * Change one match from `from` to `to`, word by word. Tags and entities around
 * unchanged words stay as they are; a replaced stretch keeps the tags it
 * contained, after the new words. Returns null when nothing lines up (the
 * planner is better placed than a guess).
 */
function rewrite(content, m, from, to) {
  const A = tokenize(from), B = tokenize(to);
  if (!B.toks.length || A.toks.length !== m.toks.length) return null;
  const pairs = align(A.toks, B.toks);
  if (!pairs.length && /<[^>]*>/.test(m.text)) return null;
  const text = String(content);
  const edits = [];                                  // { s, e, by } over `text`
  const stored = text.slice(m.start, m.end);
  // The whole new text in capitals while the stored text is not: that is CSS
  // uppercase copied off the screen, so new words take the stored words' style.
  const letters = (s) => /\p{L}/u.test(s);
  const shoutedAll = letters(to) && to === to.toUpperCase() && readable(stored) !== readable(stored).toUpperCase();
  const styleLike = (w, ref) => {
    if (!shoutedAll || !ref) return w;
    const lw = w.toLowerCase();
    return ref === ref.toLowerCase() ? lw : ref[0] === ref[0].toUpperCase() && ref.slice(1) === ref.slice(1).toLowerCase() ? lw[0].toUpperCase() + lw.slice(1) : lw;
  };
  const join = (j0, j1, ref) => {                    // new tokens j0..j1-1 with the new gaps
    let s = "";
    for (let j = j0; j < j1; j++) s += (j > j0 ? B.gaps[j - 1] : "") + encodeLike(styleLike(B.toks[j], ref), stored);
    return s;
  };
  // Anchors: the aligned tokens, plus virtual ones before the first and after the last.
  const anchors = [[-1, -1], ...pairs, [A.toks.length, B.toks.length]];
  for (let k = 0; k < anchors.length - 1; k++) {
    const [i0, j0] = anchors[k], [i1, j1] = anchors[k + 1];
    // The kept token itself takes the new text's capitals ("winning" ->
    // "Winning"), unless the new text is in capitals throughout: that is how
    // CSS uppercase looks on screen, not a change anyone asked for.
    if (i0 >= 0 && i0 < A.toks.length) {
      const t = m.toks[i0], now = text.slice(t.s, t.e), want = B.toks[j0];
      const shouted = want.length > 1 && want === want.toUpperCase() && want !== want.toLowerCase() && now !== now.toUpperCase();
      // Case only: "&amp;" for "&" or a curly quote for a straight one is the same word.
      if (now !== want && now.toLowerCase() === want.toLowerCase() && !shouted) edits.push({ s: t.s, e: t.e, by: want });
    }
    const innerOld = i1 - i0 - 1, innerNew = j1 - j0 - 1;
    if (!innerOld && !innerNew) {
      // Two kept neighbours: only the gap between them may change ("stress free" -> "stress-free").
      if (i0 >= 0 && i1 < A.toks.length) {
        const g = m.gaps[i0], had = gapKind(A.gaps[i0]), want = gapKind(B.gaps[j0]);
        const now = text.slice(g.s, g.e);
        if (had !== want && gapKind(now) !== want) edits.push({ s: g.s, e: g.e, by: (want === "-" ? "-" : want) + tagsIn(now) });
      }
      continue;
    }
    // A changed stretch: from the end of the left anchor to the start of the right one.
    const s = i0 >= 0 ? m.toks[i0].e : m.toks[0].s;
    const e = i1 < A.toks.length ? m.toks[i1].s : m.toks[A.toks.length - 1].e;
    const old = text.slice(s, e);
    let by = "";
    if (i0 >= 0 && innerNew) by += B.gaps[j0];
    // The style to copy: the first word being replaced, else the word before.
    const ref = innerOld ? text.slice(m.toks[i0 + 1].s, m.toks[i0 + 1].e) : i0 >= 0 ? text.slice(m.toks[i0].s, m.toks[i0].e) : "";
    by += join(j0 + 1, j1, ref);
    if (i1 < A.toks.length && innerNew) by += B.gaps[j1 - 1];
    else if (i1 < A.toks.length && i0 >= 0) by += " ";          // a deletion between two words keeps one space
    if (!innerNew && i0 < 0) by = "";                           // deleted from the front
    edits.push({ s, e, by: by + tagsIn(old) });
  }
  if (!edits.length) return text;
  edits.sort((x, y) => y.s - x.s);
  let out = text;
  for (const ed of edits) out = out.slice(0, ed.s) + ed.by + out.slice(ed.e);
  return out;
}

module.exports = { find, rewrite, readable, tokenize };
