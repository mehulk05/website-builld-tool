"use strict";
/**
 * "Migrate /wellness-center/peptide-therapy/bpc-157/ to the beta site"
 * (AgeRejuvenation, TED 75585, 27 pages): a page from the client's OWN live
 * site, rebuilt on the beta site. User decision, 3 Nov 2026: the tool copies the
 * WORDS; the page is built from the beta site's own sections like any new page
 * (lib/ted/new-page.js). Pictures and blog posts from the old site stay with a
 * person.
 *
 * Before the new-page step, each such item's live page is read: its name (the
 * page's H1), its words in order (headings marked "## "), and its main headings
 * as the terms the built page must show. Only the client's own live site, the
 * one TED names as Live Site - never another website.
 *
 * prepareItems(items, { liveSite, fetch }) -> number of pages read
 */

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: "-", mdash: "-", hellip: "..." };
const decode = (s) => String(s || "")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&([a-z#0-9]+);/gi, (m, k) => (k.toLowerCase() in ENT ? ENT[k.toLowerCase()] : m));
const clean = (s) => decode(String(s || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
// A Live Site saved as "btyco.com" (no scheme) is still that site.
const hostOf = (u) => { const s = String(u || "").trim(); try { return new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase().replace(/^www\./, ""); } catch (_) { return ""; } };

const MAX_CHARS = 8000;
const MAX_TERMS = 4;
// Section headings every page of a site repeats - not what makes this page.
const GENERIC = /^(faqs?|frequently asked questions|contact us|get in touch|book (?:now|an appointment|your)|related (?:services|posts)|share this|reviews?|testimonials?|our (?:location|team)|explore|menu)$/i;

/** The page's own content, its name and main headings, from its HTML. */
function extractPage(html) {
  let s = String(html || "");
  const title = clean((s.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]).replace(/\s+[|\-–]\s+[^|\-–]+$/, "");
  // The page's own document, not the header, footer or pop-ups around it.
  const own = s.search(/data-elementor-type="(?:wp-page|wp-post|single-page|single-post|single)"/i);
  const start = own > -1 ? own : Math.max(0, s.search(/<main\b|<article\b/i));
  let end = s.slice(start).search(/data-elementor-type="(?:footer|popup)"|<footer\b/i);
  s = s.slice(start, end > -1 ? start + end : undefined)
    .replace(/<(script|style|noscript|svg|form|nav|iframe|template)\b[\s\S]*?<\/\1>/gi, " ");
  const lines = [], headings = [], seen = new Set();
  let h1 = "";
  for (const m of s.matchAll(/<(h[1-4]|p|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tag = m[1].toLowerCase(), text = clean(m[2]);
    if (!text || text.length < 2) continue;
    // Elementor pages keep separate desktop and phone copies of a block: the
    // same heading or paragraph again is that copy, not new content.
    const line = /^h[2-4]$/.test(tag) ? `## ${text}` : tag === "li" ? `- ${text}` : text;
    if (seen.has(line) && line.length > 12) continue;
    seen.add(line);
    if (tag === "h1" && !h1) { h1 = text; continue; }
    lines.push(line);
    // A phone number or an address set as a heading is contact detail, not a section.
    const contact = /^\+?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}$|@|\b\d{5}\b/.test(text);
    if (/^h[23]$/.test(tag) && text.length <= 80 && !GENERIC.test(text) && !contact && !headings.includes(text)) headings.push(text);
  }
  let content = lines.join("\n");
  if (content.length > MAX_CHARS) content = content.slice(0, MAX_CHARS).replace(/\n[^\n]*$/, "");
  return { name: h1 || title, content, headings };
}

async function prepareItems(items, { liveSite, fetch: get } = {}) {
  const live = hostOf(liveSite);
  let read = 0;
  for (const item of items || []) {
    const np = item && item.kind === "new-page" && item.action === "do" && item.newPage;
    if (!np || !np.fromUrl) continue;
    const fail = (why) => { item.action = "person"; item.owner = "engineer"; item.reason = why; item.result = { status: "not_done", note: why }; };
    if (!live) { fail("The client's live website is not set in TED (Live Site), so the page to copy could not be checked - a person must copy it."); continue; }
    if (hostOf(np.fromUrl) !== live) { fail(`${np.fromUrl} is not on the client's live website (${live}) - only the client's own pages are copied.`); continue; }
    let page;
    try {
      const r = await get(np.fromUrl);
      if (!r.ok) throw new Error(`the page answered HTTP ${r.status}`);
      page = extractPage(r.text);
    } catch (e) { fail(`${np.fromUrl} could not be read (${String(e.message).slice(0, 80)}) - a person must copy it.`); continue; }
    if (page.content.length < 80) { fail(`${np.fromUrl} has almost no words to copy - a person must check it.`); continue; }
    np.title = np.title || page.name;
    np.content = page.content;
    np.keyTerms = [...new Set([...(np.keyTerms || []), ...page.headings.slice(0, MAX_TERMS)])].slice(0, 12);
    np.copiedFrom = np.fromUrl;
    read++;
  }
  return read;
}

module.exports = { extractPage, prepareItems, hostOf };
