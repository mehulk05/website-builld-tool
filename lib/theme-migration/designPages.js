// What a theme migration copies from, and what it may ship (Magnolia, migration 5, 9 Nov 2026).
//
//  - The anchor and the examples are the pages AS THE DESIGN SHIPPED THEM: the design's own restyle version
//    (generations.job_draft_id = the design job), not the newest stored copy. The newest copy can be a later
//    edit or a migration wave's own version. No stored version holds the post-standard HTML (the ship's
//    standard step edits its export folder only), so the design's restyle output is the closest faithful
//    copy: the standard step that the design ship ran is run again by the wave ship (server.js runRestyleShip).
//  - Service-type pages follow the approved services page when the design shipped one.
//  - A wave page that would still carry its own header, or land on another page template than the design's
//    pages, keeps its old design instead of shipping (waveGuard).
"use strict";

const SERVICE_TYPE = /service|treatment|condition|therap|procedure/i;
const isServiceType = (pageType) => SERVICE_TYPE.test(String(pageType || ""));

/** The design's anchor: home when it shipped, else the first design page that is stored. */
function anchorOf(designSlugs, stored) {
  const have = designSlugs.filter((s) => stored[s]);
  return have.includes("home") ? "home" : have[0] || null;
}

/**
 * One example per page type. A page of that type already built in this migration wins (it is the closest
 * match); otherwise service-type pages get the design's services page.
 * @param {string[]} types page types in the batch
 * @param {string[]} designSlugs slugs the design shipped (page_designs) that are stored
 * @param {Array<{page_type:string, slug:string}>} built examples already built in this migration
 * @returns {Array<{page_type:string, slug:string, from:"migration"|"design"}>}
 */
function examplesFor(types, designSlugs, built = []) {
  const out = [];
  for (const t of types) {
    const b = built.find((e) => e.page_type === t);
    if (b) out.push({ page_type: t, slug: b.slug, from: "migration" });
    else if (isServiceType(t) && designSlugs.includes("services")) out.push({ page_type: t, slug: "services", from: "design" });
  }
  return out;
}

// A page-level header: the restyled design's own (<header class="g99-site-header">) or any <header> left in
// an html widget. In a converted document the "Site header" element is stripped by the push, so it is not one.
// Quotes may be JSON-escaped when matched inside a serialised Elementor document.
const OWN_HEADER = /<header\b[^>]*class=\\?"[^"\\]*\b(?:g99-site-header|site-header)\b|class=\\?"[^"\\]*\bbrand-mark\b/i;

/** Does a converted Elementor document still hold a header of its own, outside its "Site header" element? */
function docHasOwnHeader(doc, stripChrome) {
  if (!doc) return true;
  const rest = stripChrome ? stripChrome(doc) : doc;
  return OWN_HEADER.test(JSON.stringify(rest.elements || []));
}

/** The WordPress page template a rendered page uses, from its <body> classes ("default" when none says). */
function templateOfRendered(html) {
  const body = String(html || "").match(/<body\b[^>]*class="([^"]*)"/i);
  if (!body) return null;
  const m = body[1].match(/\bpage-template-([a-z0-9_-]+)/i);
  if (!m) return /\bpage-template-default\b/.test(body[1]) ? "default" : null;
  return m[1] === "default" ? "default" : m[1].replace(/-php$/, "").replace(/-/g, "_");
}

/**
 * Which wave pages may ship. A page ships when its converted document has a "Site header" to strip and no
 * header left after that, and when the template it will land on is the design's.
 * @param {object} o
 * @param {string[]} o.slugs wave pages
 * @param {Object<string,{doc:object}>} o.docs converted documents by slug (agent docs)
 * @param {boolean} o.standard the site standard runs for this ship (pages go on Default)
 * @param {string} o.expected the template the design's shipped pages use ("default")
 * @param {Function} o.chromeEls lib/oneshot/chrome chromeEls
 * @param {Function} o.stripChrome lib/oneshot/chrome stripChrome
 * @returns {{ship:string[], kept:Array<{slug:string, reason:string}>, template:string}}
 */
function waveGuard({ slugs, docs = {}, standard, expected = "default", chromeEls, stripChrome }) {
  const ship = [], kept = [];
  for (const slug of slugs) {
    const doc = docs[slug] && docs[slug].doc;
    const first = doc && chromeEls ? (chromeEls(doc) || {}).header : null;
    const marked = !!first && String((first.settings || {})._title || "").trim().toLowerCase() === "site header";
    // Default only when the standard runs and the page's own header is marked to be stripped; otherwise
    // the compile puts the page on elementor_canvas with its own header.
    const template = standard && marked ? "default" : "elementor_canvas";
    let reason = null;
    if (!doc) reason = "not converted to Elementor widgets: it would ship as html with its own header";
    else if (!marked) reason = "its header is not marked as the site header, so it would ship with its own header";
    else if (docHasOwnHeader(doc, stripChrome)) reason = "still carries its own header after the site header is removed";
    else if (expected && template !== expected) reason = `would use the ${template} template, the design's pages use ${expected}`;
    if (reason) kept.push({ slug, reason: `kept the old design: ${reason}` });
    else ship.push(slug);
  }
  return { ship, kept, template: standard ? "default" : "elementor_canvas" };
}

module.exports = { isServiceType, anchorOf, examplesFor, docHasOwnHeader, templateOfRendered, waveGuard, OWN_HEADER };
