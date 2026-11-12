"use strict";
// Empty pages, decided two ways (hybrid):
//  1. OUR placeholder stub is known for certain: siteStandard.placeholderPages() tags its section with the class
//     "g99-placeholder", and isPlaceholderHtml() looks for that tag (free, never wrong, survives a reworded line).
//  2. Any other empty or thin page (a "coming soon" line, a banner and a button, a left-over) is Claude's call,
//     made in the coverage scan from the page's own text (lib/coverage/scan.js: emptyBeta).
// Code here only knows the tag and MEASURES pages (body text, word count) for Claude's prompt and the build check.
//
// Magnolia Family Medicine, 12 Nov 2026: 8 beta pages were only a "We're preparing this page" stub. The scan sent
// Claude each page's title and headings, never its text; the stub's banner heading was the page title, so Claude
// said "built".

/** The class siteStandard.placeholderPages() puts on the stub's section. */
const PLACEHOLDER_CLASS = "g99-placeholder";
const TAG = /class="[^"]*\bg99-placeholder\b/i;
// Stubs made before the tag (Magnolia's 8, 9 Nov 2026) carry only their sentence. The next ship tags them too
// (placeholderPages); until then this line still recognises them.
const LEGACY_LINE = /We(?:'|&#8217;|&#039;|&#39;|&rsquo;|’)re preparing this page/i;

/** True when this HTML is our placeholder stub. */
function isPlaceholderHtml(html) {
  const s = String(html || "");
  return TAG.test(s) || LEGACY_LINE.test(s);
}

/** The page's own body text: everything but the site header, footer, navigation, scripts and styles. */
function bodyText(html) {
  return String(html || "")
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(header|footer|nav)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&#8217;|&rsquo;|&#039;|&#39;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Words in the page's own body (header, footer and menu left out). */
function bodyWords(html) {
  return bodyText(html).split(" ").filter((w) => /[a-z0-9]/i.test(w)).length;
}

/**
 * The build check, on what a build just wrote from the live page: never our stub, never a near-empty body.
 * A measurement on a freshly built page only — never used to call an existing page empty (a short contact page
 * is a real page; that is Claude's call in the scan). "" when it is fine.
 */
const MIN_BODY_WORDS = 60;
function emptyPageProblem(html) {
  if (isPlaceholderHtml(html)) return "still the empty placeholder page";
  const n = bodyWords(html);
  return n < MIN_BODY_WORDS ? `the page body is nearly empty (${n} words besides the header and footer)` : "";
}

module.exports = { isPlaceholderHtml, bodyText, bodyWords, emptyPageProblem, MIN_BODY_WORDS, PLACEHOLDER_CLASS };
