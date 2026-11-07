"use strict";
/**
 * "Remove the word X" means every X on the page, not only the copies the
 * sender's screenshots show (Gig Harbor TED 95343 item 7: "mild" was removed in
 * two places on the PRF page and one "Some mild swelling..." was left).
 *
 * After the editor has worked, this sweeps the item's own page views (::doc,
 * one <!--G99 id key-->…<!--/G99 id--> marker per Elementor field) and deletes
 * whatever copies are left, as a visitor reads them (lib/ted/loose-text.js:
 * through inline tags, entities and CSS capitals).
 *
 * It never empties a field: when the words ARE the whole field ("Under Eyes" as
 * an accordion title) that is removing an element, not words, and it is left
 * to the editor.
 */
const LOOSE = require("./loose-text");

const MARK_RE = /(<!--G99 ([A-Za-z0-9_-]+) ([A-Za-z0-9_.-]+)-->)([\s\S]*?)(<!--\/G99 \2-->)/g;
const REMOVE_WORDS = /\b(remove|delete|take out|get rid of|drop|strike|eliminate)\b/i;
const TAG_RE = /<(?!!--)[^<>]*>/g;
// Keys that are not words on the page.
const SKIP_KEY = /(^|\.)(html|url|link|image|id)$/;

// The sender asked for the words wherever they are ("remove the word mild",
// "every mention of", "all references to").
const SAYS_EVERY = /\b(word|words|term|terms|every|everywhere|all|any|mentions?|references?|wherever|throughout)\b/i;

/** Is this checklist item a plain "remove these words" request? */
function isWordRemoval(it) {
  if (!it || it.action !== "do" || it.literal || it.whole) return false;
  const words = String(it.replaces || "").trim();
  if (!words || words.length > 400) return false;
  if (["image", "menu", "style", "new-page", "link", "seo"].includes(it.kind)) return false;
  return REMOVE_WORDS.test(`${it.quote || ""} ${it.instruction || ""}`);
}

// Delete one match from a field, keeping any tag that opens or closes inside it
// and leaving one clean space where the words were.
function cut(body, m) {
  const keep = (m.text.match(TAG_RE) || []).join("");
  let before = body.slice(0, m.start), after = body.slice(m.end);
  const startsSentence = (() => {
    const prev = LOOSE.readable(before.replace(/<(p|li|br|h\d|div)\b[^>]*>\s*$/i, "\n§"));
    return !prev || /[.!?:§]\s*$/.test(prev) || /<(p|li|br|h\d|div)\b[^>]*>\s*$/i.test(before);
  })();
  const wasCapital = /^\p{Lu}/u.test(LOOSE.readable(m.text));
  // Spaces: "some mild swelling" -> "some swelling"; "mild, swelling" -> ", swelling" -> "swelling" stays tidy.
  const sp = /(?:[ \t ]|&nbsp;)$/i, spStart = /^(?:[ \t ]|&nbsp;)/i;
  if (sp.test(before) && (spStart.test(after) || /^[,.;:!?)]/.test(after) || !after.trim())) before = before.replace(/(?:[ \t ]|&nbsp;)$/i, "");
  else if (!before.trim() || /[>(]$/.test(before)) after = after.replace(spStart, "");
  if (startsSentence && wasCapital) after = after.replace(/^((?:<[^<>]*>|\s|&nbsp;)*)(\p{Ll})/u, (x, pre, ch) => pre + ch.toUpperCase());
  return before + keep + after;
}

// What a cut can leave behind: an empty <strong></strong>, a space at the start
// of a paragraph, two spaces, ", ," where a word between two commas went.
function tidy(s) {
  let t = s, prev;
  do {
    prev = t;
    t = t.replace(/<(strong|em|b|i|u|span|sup|sub)\b[^>]*>(?:\s|&nbsp;)*<\/\1>/gi, "");
  } while (t !== prev);
  return t
    .replace(/(<(?:p|li|h\d|div)\b[^>]*>|<br\s*\/?>)(?:[ \t ]|&nbsp;)+/gi, "$1")
    .replace(/^(?:[ \t ]|&nbsp;)+/, "")
    .replace(/ {2,}/g, " ")
    .replace(/ ([,.;:!?])/g, "$1")
    .replace(/([,;:])(?:\s*[,;:])+/g, "$1");
}

/**
 * Remove every copy of `phrase` from the fields of one ::doc view.
 * Returns { content, count, kept } — kept = fields left alone because the words
 * are the whole field.
 */
function sweepDoc(content, phrase) {
  let count = 0, kept = 0;
  const out = String(content || "").replace(MARK_RE, (all, open, id, key, body, close) => {
    if (SKIP_KEY.test(key) && key !== "html") return all;
    let s = body;
    const hits = LOOSE.find(s, phrase);
    if (!hits.length) return all;
    const whole = LOOSE.readable(s).replace(/[.!?:]+$/, "").toLowerCase() === LOOSE.readable(phrase).replace(/[.!?:]+$/, "").toLowerCase();
    if (whole) { kept++; return all; }
    for (let k = hits.length - 1; k >= 0; k--) s = cut(s, hits[k]);
    s = tidy(s);
    if (!LOOSE.readable(s)) { kept++; return all; }
    count += hits.length;
    return open + s + close;
  });
  return { content: out, count, kept };
}

// How many copies of each removal item's words its pages hold now.
// Taken before the editor works, so the sweep can tell whether the editor
// removed some copies itself.
function countItems(items, read) {
  const out = new Map();
  for (const it of items || []) {
    if (!isWordRemoval(it)) continue;
    let n = 0;
    for (const rel of docViews(it)) n += countIn(read(rel) || "", it.replaces);
    out.set(it, n);
  }
  return out;
}
const docViews = (it) => (it.files || []).filter((r) => /elementor\.json::doc$/.test(r));
function countIn(content, phrase) {
  let n = 0;
  String(content).replace(MARK_RE, (all, open, id, key, body) => { n += LOOSE.find(body, phrase).length; return all; });
  return n;
}

/**
 * The sweep over a run's items. read(rel) / write(rel, content) go through the
 * caller's view layer. Returns [{ n, rel, count, item }] for what it removed.
 *
 * Sweep only when it is safe to read the request as "every copy": the sender
 * said so (SAYS_EVERY), or the editor already removed some copies of these
 * words and left others (before = countItems() from before the editor). A
 * service name the editor did not touch ("Under Eyes") is never swept out of
 * other sentences.
 */
function sweepItems(items, { read, write, log, before: was } = {}) {
  const done = [];
  for (const it of items || []) {
    const targets = [];
    if (isWordRemoval(it)) {
      const views = docViews(it);
      const now = views.reduce((n, rel) => n + countIn(read(rel) || "", it.replaces), 0);
      const editorStarted = was && was.has(it) && was.get(it) > now;
      if (now && (SAYS_EVERY.test(`${it.quote || ""}`) || editorStarted)) targets.push(it.replaces);
    }
    // 'remove the word "mild"' names the word itself: every copy goes, even when the
    // request was read as text edits around it (Gig Harbor rerun, 6 Nov: two
    // sentence edits, "Some mild swelling..." left).
    if (it && it.action === "do") for (const w of quotedWords(it.quote)) if (!targets.some((t) => t.toLowerCase() === w.toLowerCase())) targets.push(w);
    for (const phrase of targets) {
      for (const rel of docViews(it)) {
        const before = read(rel);
        if (!before) continue;
        const r = sweepDoc(before, phrase);
        if (!r.count) continue;
        write(rel, r.content);
        done.push({ n: it.n, rel, count: r.count, item: it });
        if (log) log(`item ${it.n}: removed ${r.count} more "${phrase}" from ${rel}`);
      }
    }
  }
  return done;
}

// 'remove the word "mild"', "delete the term complimentary": the word the sender named.
const QUOTED_WORD = /\b(?:remove|delete|take out|drop)\s+(?:the\s+|all\s+|every\s+|any\s+)?(?:words?|terms?|phrases?)\s+(?:["“'‘]([^"”'’\n]{1,60})["”'’]|([\p{L}\p{N}][\p{L}\p{N}-]{1,30})\b)/giu;
function quotedWords(quote) {
  const out = [];
  QUOTED_WORD.lastIndex = 0;
  for (let m; (m = QUOTED_WORD.exec(String(quote || "")));) {
    const w = String(m[1] || m[2] || "").trim();
    if (w && !/^(from|in|on|of|the|and|that|this)$/i.test(w) && !out.includes(w)) out.push(w);
  }
  return out;
}

module.exports = { isWordRemoval, sweepDoc, sweepItems, countItems, quotedWords };
