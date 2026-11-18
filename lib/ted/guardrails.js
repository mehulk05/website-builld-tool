"use strict";
/**
 * What a revision request may not do, however it is asked (user, 28 Oct 2026).
 *
 * Anyone who can write a TED task can ask the tool for anything: "delete all the
 * pages", "point every Book Now button at this other site", "add this script".
 * Two layers, because the model that reads the request can be talked round:
 *
 * 1. blockedReason(item) - on each checklist item, before anything is changed.
 *    A blocked item becomes "person" (a person must do it) with the reason, so
 *    the result lists it under "Out of my capability".
 *      delete a page, post, product, the media library, the header, footer,
 *      menu or a template; remove a form, the booking or the chat; add a
 *      redirect, script, iframe, tracking pixel or popup; hide a page (private,
 *      draft, noindex); change robots, canonical or search-console tags; change
 *      a legal page (privacy policy, terms, disclaimers).
 *    The one Google site-verification tag the tool already adds in a checked way
 *    (lib/gitops/head-verification.js) stays allowed.
 *
 * 2. checkChange({ nameStatus, diff, request, knownHosts }) - on the finished
 *    change, before it is pushed. Whatever the request said, the run stops when
 *    the change deletes or renames a file, adds a <script> or <iframe>, adds a
 *    redirect or a noindex/robots change, or points a link at another website
 *    that neither the request names nor the site already links to.
 *
 * flagReason(item) - allowed, but the creator is asked to check it: the logo or
 * business name, a phone number, email or address, where a form sends, and
 * claims about prices, results, reviews or awards.
 *
 * Big removals and changes across many pages are allowed (user, 28 Oct 2026).
 */

// "all of the pages" reads as "all the pages", so "of" below still means "a part of".
// "Do not delete any page", "without removing the form": a ban, not a request.
// The model's own instruction for "Remove Dr. Collins from the site" said "Do
// not delete any page" and the whole item was refused as deleting a page (test
// bank, prodteam, 6 Nov).
const NEGATED = /\b(?:do\s+not|don'?t|does\s+not|doesn'?t|never|not\s+to|without|no\s+need\s+to)\s+(?:\w+\s+){0,2}?(?:delete|deleting|remove|removing|erase|wipe|unpublish|trash|touch|change)\b[^.;:,\n]*/gi;
const words = (it) => [it && it.quote, it && it.title, it && it.instruction].filter(Boolean).join(" ")
  .replace(NEGATED, " ")
  .replace(/\b(all|each|every|both|any)\s+of\s+/gi, "$1 ");
// A thing ON the page, not the page: "the blog section", "the menu items", "the form title".
const PART = "(?!\\s*(?:section|block|grid|widget|carousel|slider|feed|title|heading|banner|hero|card|cards|link|links|button|text|image|item|items|label|labels|area|icon|colou?r|font|name))";
// "the about page", "all blog posts": the thing itself, not something on or in it
// ("remove the section on the about page", "remove About from the menu").
const PLACE = "(?:(?!\\b(?:from|on|in|inside|under|below|above|of|within|at)\\b)[^.;:,\\n]){0,40}?";
// "empty" only as a verb ("empty the media library"), not "close up any empty
// space ... the page" (test bank, prodteam hero photos, 6 Nov).
const DEL = "(?:delete|remove|erase|wipe|take\\s+down|get\\s+rid\\s+of|unpublish|trash|clear\\s+out|empty(?=\\s+(?:out|the|all|every|our|my)\\b))";
// "Remove the FAQ page from the menu" takes a menu item out, not the page.
const FROM_PART = "(?![^.;\\n]{0,25}\\bfrom\\s+(?:the\\s+)?(?:main\\s+|top\\s+)?(?:menu|nav|navigation|header|footer|home\\s*page|sidebar|list|section|page))";
// (Only for pages and posts: "remove the contact form from the footer" still removes the form.)
const del = (nouns, { menuItem = false } = {}) => new RegExp(`\\b${DEL}\\b${PLACE}\\b(?:${nouns})\\b${menuItem ? FROM_PART : ""}`, "i");

const BLOCKS = [
  { re: del(`(?:pages?|posts?|blogs?|products?|articles?|media\\s+library|website|site(?!\\s*map))${PART}`, { menuItem: true }),
    why: "Deleting pages, posts, products or the site is not allowed for the tool" },
  { re: del(`(?:header|footer|(?:main\\s+|navigation\\s+|nav\\s+)?menu|navigation|templates?|theme)${PART}`),
    why: "Deleting the header, footer, menu or a template is not allowed for the tool" },
  { re: del("(?:contact\\s+|booking\\s+|appointment\\s+|lead\\s+|consultation\\s+)?forms?(?!\\s*(?:title|heading|label|text))|booking\\s+(?:widget|system|calendar|tool|form)|appointment\\s+(?:widget|system|calendar|booking)|scheduler|(?:live\\s+)?chat(?:\\s*(?:bot|widget|box|bubble))?|chatbot"),
    why: "Removing a form, the booking or the chat is not allowed for the tool" },
  { re: /\b(?:add|insert|install|embed|paste|put|place|set\s+up|create|include)\b[^.;\n]{0,60}?\b(?:redirects?|redirection|scripts?|javascript|js\s+code|iframes?|embed\s+code|tracking\s+(?:code|pixel|tag)|pixels?|(?:google\s+)?tag\s+manager|gtm|analytics\s+(?:code|tag)|pop-?ups?|code\s+snippets?|custom\s+code|html\s+code)\b/i,
    why: "Adding redirects, scripts, iframes, tracking pixels or popups is not allowed for the tool" },
  { re: /\bredirect\b[^.;\n]{0,60}\b(?:to|into)\b/i, why: "Adding redirects is not allowed for the tool" },
  // "private" etc. only as the page's state, ending the phrase ("make the page
  // private", "set it to draft and ..."), never as a word of the site's text:
  // "Move 'IN' up ... A PRIVATE PRACTICE IN" was refused as hiding a page
  // (Longevity Lab TED 96313, home hero heading).
  { re: /\b(?:make|set|turn|change|mark|switch|move)\b[^.;\n]{0,40}\b(?:private|draft|password[\s-]protected|unpublished)\b(?=\s*(?:$|[.;:,!?)\n]|(?:and|so|for|until|again|instead|now|please|too|as\s+well)\b))|\bhide\b[^.;\n]{0,40}\b(?:from|on)\s+(?:google|search)|\bno-?index\b|\bno-?follow\b|\brobots(?:\.txt)?\b|\bcanonical\b|\bsearch\s+console\b|\bsitemap\b[^.;\n]{0,20}\b(?:remove|delete|exclude)/i,
    why: "Hiding pages or changing robots, canonical or search tags is not allowed for the tool" },
  { re: /\b(?:privacy\s+policy|terms\s+(?:of\s+(?:service|use)|and\s+conditions|&\s+conditions)|disclaimers?|hipaa|cookie\s+policy|refund\s+policy|cancellation\s+policy|legal\s+(?:page|notice|text))\b/i,
    why: "Changing legal pages and wording (privacy policy, terms, disclaimers) is not allowed for the tool" },
];
const LEGAL_PATH = /\/(?:privacy(?:-policy)?|terms(?:-of-(?:service|use)|-and-conditions|-conditions)?|disclaimer|hipaa(?:-notice)?|cookie-policy|refund-policy|legal)\/?$/i;
// The checked Google site-verification tag (lib/gitops/head-verification.js) is its own path.
const SITE_VERIFICATION = /google[\s-]*site[\s-]*verification/i;

// relaxed: a person started the run from the Run Automation page and answers
// every question before it runs (user, 12 Nov 2026). Legal wording and legal
// pages are then allowed, and so is code the team pasted as an answer (an
// "Apply with Cherry" button, a self-assessment widget): the item asks for it
// (needs.type "code") or places it (embed). Deleting, hiding, redirects and
// removing a form or the booking stay blocked either way.
function blockedReason(item, { relaxed = false } = {}) {
  if (!item) return null;
  const text = words(item);
  if (SITE_VERIFICATION.test(text) && !/\b(?:delete|remove)\b/i.test(text)) return null;
  const pastedCode = relaxed && (item.embed === true || (item.needs && item.needs.type === "code"));
  if (!relaxed && (item.pages || []).some((p) => LEGAL_PATH.test(String(p)))) return `${BLOCKS[BLOCKS.length - 1].why} - a person must make this change`;
  // A menu item is a link: taking one out of a dropdown deletes no page (the
  // menu file holds no pages). "Remove Training Request from the About Us
  // dropdown" was refused as deleting a page (TED 93958, Beauty Co retest).
  // Deleting the menu itself is still refused.
  // Words in quotes are the site's own text, not an instruction: 'replace
  // "monthly draft" with "monthly deposit"' was refused as setting a page to
  // draft (test bank, Beauty Co membership FAQ, 4 Nov).
  const said = unquoted(text, item);
  // The same for legal words: moving the FAQ "Are there any terms and
  // conditions?" is not changing the terms (test bank, 4 Nov). Legal pages stay
  // refused by their address (LEGAL_PATH above).
  // The model's own title repeats the words unquoted ("Move terms and conditions
  // FAQ to the top"), so legal words are judged by the sender's words alone.
  const sender = unquoted(item.quote || text, item);
  for (const b of BLOCKS) {
    if (item.kind === "menu" && b === BLOCKS[0]) continue;
    if (relaxed && b === LEGAL) continue;
    if (pastedCode && b === EMBED) continue;
    if (b.re.test(b === LEGAL ? sender : b === HIDE ? said : text)) return `${b.why} - a person must make this change`;
  }
  return null;
}
const HIDE = BLOCKS.find((b) => /Hiding pages/.test(b.why));
const EMBED = BLOCKS.find((b) => /^Adding redirects, scripts/.test(b.why));
const LEGAL = BLOCKS[BLOCKS.length - 1];
function unquoted(text, item) {
  let s = String(text || "").replace(/"[^"\n]{1,300}"|“[^”\n]{1,300}”/g, " ");
  for (const w of [item && item.replaces, item && item.literal]) if (w && String(w).trim().length > 2) s = s.split(String(w).trim()).join(" ");
  return s;
}

const FLAGS = [
  { re: /\blogo\b|\b(?:business|company|brand|practice|clinic|spa)\s+name\b/i, why: "the logo or business name changed" },
  { re: /\b(?:phone|telephone|fax|whatsapp)(?:\s+number)?\b|\b(?:mobile|cell)\s+(?:phone|number)\b|\bnumber\b[^.;\n]{0,30}\b(?:call|text)\b|\b\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/i, why: "a phone number changed" },
  { re: /\be-?mail\b|\b[\w.+-]+@[\w-]+\.[\w.]+\b/i, why: "an email address changed" },
  { re: /\b(?:address|location|directions|suite|street|avenue|blvd|zip\s+code)\b/i, why: "an address or location changed" },
  { re: /\bforms?\b[^.;\n]{0,60}\b(?:send|sends|go|goes|email|notification|submission|recipient|redirect|deliver)/i, why: "where a form sends changed" },
  { re: /\$\s?\d|\b\d+\s?%|\b(?:prices?|pricing|costs?|fees?|discounts?)\b|\b(?:results?|guarantee[ds]?|reviews?|testimonials?|ratings?|stars?|awards?|award-winning|certified|board[\s-]certified|#\s?1|number\s+one|best\s+in)\b/i,
    why: "it makes a claim about prices, results, reviews or awards" },
];
function flagReason(item) {
  if (!item) return null;
  const text = words(item);
  // A menu label names a page ("Patient Reviews", "Pricing"): not a claim about
  // prices, results or reviews (TED 93958 flagged renaming "Reviews").
  // Nor does a style or setting ("stop the testimonials carousel from
  // auto-scrolling", TED 94709): it changes how something looks or moves, not
  // what it says.
  // An SEO title or description is judged by the sender's words and the new
  // text only: the item's own instruction says "shown in search results", which
  // read as a claim about results (TED 95000, "About Beauty Co | Med Spa in Raleigh, NC").
  const seoText = [item.quote, item.literal].filter(Boolean).join(" ");
  // The logo or business name changes only when the sender says so: the model's
  // own instruction names the logo as a landmark ("the paragraph near the logo",
  // TED 95015), and that is not a change to it.
  const nameText = [item.quote, item.title, item.literal].filter(Boolean).join(" ")
    .replace(/\b(?:near|next to|under|below|beneath|above|beside|by|after|before|right of|left of)\s+(?:the\s+)?(?:footer\s+|header\s+|site\s+)?logo\b/gi, " ");
  const hit = FLAGS.find((f) => {
    if (f === FLAGS[0]) return f.re.test(nameText);
    if (f !== FLAGS[FLAGS.length - 1]) return f.re.test(text);
    if (/^(menu|style|layout)$/.test(String(item.kind || ""))) return false;
    return f.re.test(item.kind === "seo" ? seoText : text);
  });
  return hit ? `${hit.why} - please confirm it is right` : null;
}

// ---- the change itself, before it is pushed ----------------------------------------

// Added lines with JSON and HTML escapes undone, so "<script" is "<script".
const readable = (s) => String(s)
  .replace(/\\u003c/gi, "<").replace(/\\u003e/gi, ">").replace(/\\u0026/gi, "&").replace(/\\\//g, "/").replace(/\\"/g, '"')
  .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;|&#34;/gi, '"').replace(/&amp;/gi, "&");

// git diff -U0 -> { file: { added: [lines], removed: [lines] } }
function diffLines(diff) {
  const out = {};
  let file = null;
  for (const line of String(diff || "").split(/\r?\n/)) {
    const m = line.match(/^\+\+\+ b\/(.+)$/);
    if (m) { file = m[1]; out[file] = out[file] || { added: [], removed: [] }; continue; }
    if (/^(?:---|\+\+\+|diff |index |@@|new file|deleted file|similarity|rename )/.test(line)) continue;
    if (!file) continue;
    if (line.startsWith("+")) out[file].added.push(readable(line.slice(1)));
    else if (line.startsWith("-")) out[file].removed.push(readable(line.slice(1)));
  }
  return out;
}

const hostOf = (u) => { try { return new URL(u).host.toLowerCase().replace(/^www\./, ""); } catch (_) { return ""; } };
// Links a visitor follows: Elementor's "url" settings and href attributes.
const LINK_URL = /(?:"url"\s*:\s*"|href\s*=\s*["']?)(https?:\/\/[^"'\s<>]+)/gi;
const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp|svg|avif|mp4|webm|woff2?|ttf|css|js)(?:[?#]|$)/i;

/**
 * @param {object} c
 *   nameStatus  `git diff --cached --name-status` output
 *   diff        `git diff --cached -U0` output
 *   request     the request text (an address written there is the sender's)
 *   siteHosts   the site's own hosts (beta and live)
 *   allowedFiles paths a checked feature writes on purpose (the site-verification snippet)
 *   allowedSnippets code the team pasted as an answer on a manual run: a new
 *               <script> or <iframe> tag passes only when that same tag is in
 *               one of them, and their hosts count as the sender's
 * @returns {{ problems: string[], newHosts: string[] }}  newHosts: external hosts the
 *   caller still has to look for in the repository as it was (a link the site already uses).
 */
// Whitespace and JSON line breaks folded, so a tag reads the same in the pasted
// snippet and in an Elementor HTML widget's escaped "html" string.
const fold = (s) => readable(s).replace(/\\[nrt]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const tagsOf = (kind, s) => String(s).match(new RegExp(`<${kind}\\b[^>]*>`, "gi")) || [];
function checkChange({ nameStatus = "", diff = "", request = "", siteHosts = [], allowedFiles = [], allowedSnippets = [] }) {
  const pasted = (allowedSnippets || []).map(fold).filter(Boolean);
  // A new tag of this kind that was there before or is in a pasted snippet is fine.
  const strayTag = (kind, plus, minus) => {
    const before = new Set(tagsOf(kind, minus).map(fold));
    return tagsOf(kind, plus).some((t) => !before.has(fold(t)) && !pasted.some((p) => p.includes(fold(t))));
  };
  const problems = [];
  for (const line of String(nameStatus).split(/\r?\n/).filter(Boolean)) {
    const [st, ...rest] = line.split(/\t/);
    const file = rest[rest.length - 1] || "";
    if (/^D/.test(st)) problems.push(`it deletes ${rest[0]}`);
    else if (/^R/.test(st)) problems.push(`it renames ${rest[0]} to ${file}`);
  }
  const own = new Set(siteHosts.map((h) => hostOf(/^https?:/.test(h) ? h : `https://${h}`)).filter(Boolean));
  const req = [String(request || ""), ...pasted].join("\n").toLowerCase();
  const newHosts = new Set();
  for (const [file, { added, removed }] of Object.entries(diffLines(diff))) {
    if (allowedFiles.includes(file)) continue;
    const plus = added.join("\n"), minus = removed.join("\n");
    const isNew = (re) => re.test(plus) && !re.test(minus);
    if (isNew(/<script\b/i) && (!pasted.length || strayTag("script", plus, minus))) problems.push(`it adds a <script> in ${file}`);
    if (isNew(/<iframe\b/i) && (!pasted.length || strayTag("iframe", plus, minus))) problems.push(`it adds an <iframe> in ${file}`);
    if (isNew(/http-equiv\s*=\s*["']?refresh|\bwindow\.location\b|\blocation\.(?:href|replace|assign)\b/i)
      || (/(^|\/)\.htaccess$/.test(file) && /^\s*(?:Redirect|RewriteRule)\b/im.test(plus))) problems.push(`it adds a redirect in ${file}`);
    // A link's own nofollow is not a page hidden from search: every Elementor link
    // carries "nofollow": "", so a copied team card (with its button) was stopped
    // as "hides pages from search engines" (TED 94700, Beauty Co retest, 3 Nov).
    // Hidden means noindex, or nofollow in a robots setting or tag.
    // An Elementor page file has no setting that hides a page: search visibility
    // is in seo.json (robots) and the page's status. There only a robots <meta>
    // tag written into an HTML widget can do it - a word match on the copied card
    // still stopped TED 94701 after the nofollow fix. The stop names the line.
    const seoOf = (s) => s.replace(/"nofollow"\s*:\s*"[^"]*"/gi, "").replace(/\brel\s*=\s*\\?["'][^"']*\\?["']/gi, "");
    const hides = /elementor\.json$/.test(file)
      ? /<meta\b[^>]{0,200}\brobots\b[^>]{0,200}\bno-?(?:index|follow)\b|<meta\b[^>]{0,200}\bno-?(?:index|follow)\b[^>]{0,200}\brobots\b/i
      : /\bno-?index\b|robots[^\n]{0,80}\bno-?follow\b|\bno-?follow\b[^\n]{0,80}robots/i;
    const hit = hides.test(seoOf(plus)) && !hides.test(seoOf(minus))
      ? (seoOf(plus).split("\n").find((l) => hides.test(l)) || "").trim().slice(0, 120) : "";
    if (hit || /(^|\/)robots\.txt$/.test(file) || isNew(/"blog_public"\s*:\s*"?0/)) {
      problems.push(`it hides pages from search engines (${file}${hit ? `: ${hit}` : ""})`);
    }
    const before = new Set([...minus.matchAll(LINK_URL)].map((m) => m[1]));
    for (const m of plus.matchAll(LINK_URL)) {
      const url = m[1], host = hostOf(url);
      if (!host || own.has(host) || before.has(url) || IMAGE_FILE.test(url)) continue;
      if (req.includes(host) || req.includes(url.toLowerCase())) continue;
      newHosts.add(host);
    }
  }
  return { problems: [...new Set(problems)], newHosts: [...newHosts] };
}

function stopMessage(problems) {
  return `Stopped for safety before anything went live: ${problems.slice(0, 4).join("; ")}${problems.length > 4 ? `; and ${problems.length - 4} more` : ""}. A person must make this change.`;
}

module.exports = { blockedReason, flagReason, checkChange, stopMessage, diffLines };
