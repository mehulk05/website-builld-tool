"use strict";
// A placeholder page: the stub siteStandard.placeholderPages() makes for a link to a page the beta site does not
// have yet (title banner, "We're preparing this page…", consultation CTA). It exists so no menu link 404s, but it
// is NOT a built page: Magnolia Family Medicine (12 Nov 2026) had 8 such stubs counted as "Built", re-skinned by
// the theme migration, and never queued, while the live site had all 8 pages with real content.
//
// Read from the page itself (its HTML), not from git's g99_placeholder flag: the flag never reaches WordPress,
// and the scan, the theme migration and the page builder only see rendered or stored HTML.

// The stub's one line of body text. The apostrophe arrives straight, curly, or as an entity.
const MARKER = /We(?:'|&#8217;|&#039;|&#39;|&rsquo;|’)re preparing this page/i;

/** True when this HTML is our placeholder stub (and not a real page). */
function isPlaceholderHtml(html) {
  return MARKER.test(String(html || ""));
}

/**
 * Words of the page's own body: everything but the site header, footer, navigation, scripts and styles. A stub
 * and a real page share the same chrome (Magnolia's stubs had ~128 words on the page, nearly all of it menu and
 * footer), so only the body says whether the page has content.
 */
function bodyWords(html) {
  const t = String(html || "")
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(header|footer|nav)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
  return t.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length;
}

/** A built page must have real content: not the stub, and more than a line of body text. "" when it is fine. */
const MIN_BODY_WORDS = 60;
function emptyPageProblem(html) {
  if (isPlaceholderHtml(html)) return "still the empty placeholder (\"We're preparing this page\")";
  const n = bodyWords(html);
  return n < MIN_BODY_WORDS ? `the page body is nearly empty (${n} words besides the header and footer)` : "";
}

module.exports = { isPlaceholderHtml, bodyWords, emptyPageProblem, MIN_BODY_WORDS, MARKER };
