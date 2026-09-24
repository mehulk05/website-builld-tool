"use strict";
/**
 * The header and footer, built once for the whole site.
 *
 * "Header footer should be same on all pages" is a hard requirement, and the way
 * to satisfy it is to only ever build one of each. designgen generated chrome
 * separately on four pages and then ran unifyChrome() afterwards to beat them
 * into agreement — which is how a page could end up with a 1,226px Instagram
 * icon and an oversized wordmark in the footer, because the unifier only
 * compared markup, never looked at the result.
 *
 * Here the chrome goes through exactly the same generate → render → review →
 * repair loop a body section does, so it is judged on its appearance; and then
 * the one string that passed is injected into every page verbatim. Identical by
 * construction, not by reconciliation.
 */

const { buildSection } = require("./section.js");
const { PAGE_TITLES } = require("./blueprint.js");

/** The four pages, in nav order. Single source for the nav and the footer links. */
function navItems() {
  return [
    { href: "index.html", label: PAGE_TITLES.index },
    { href: "services.html", label: PAGE_TITLES.services },
    { href: "about.html", label: PAGE_TITLES.about },
    { href: "contact.html", label: PAGE_TITLES.contact },
  ];
}

function navBlock() {
  return navItems().map((n) => `  ${n.label} -> ${n.href}`).join("\n");
}

/**
 * The reference's logo file is the reference's trademark. designgen harvested it
 * and it is in the scrape; nothing here may use it. The client's mark is their
 * name set in the display face.
 */
const NO_REFERENCE_LOGO =
  "Do NOT use any logo image file. The reference site's logo belongs to the reference "
  + "site and must never appear. Set the practice name as text in the display typeface.";

function headerSpec() {
  return {
    id: "chrome-header",
    page: "chrome",
    index: 0,
    type: "header",
    tag: "header",
    intent: "The site header: the practice's name, the four page links, and one booking action.",
    shape: "a single horizontal bar — wordmark on the left, links in the middle or right, the action at the far right",
    images: 0,
    maxVh: 13,
    must: [
      "the practice name as text",
      "a link to each of the four pages, using exactly these hrefs:\n" + navBlock(),
      "one call-to-action button at the right",
      "everything on one row, vertically centred",
    ],
    never: [
      "a logo image file",
      "a search box",
      "a second row of links",
      "social icons",
      "a wordmark taller than the links beside it",
    ],
    extra: NO_REFERENCE_LOGO
      + " The header must be a single bar no taller than about 100px at 1440px wide."
      + " It is not sticky and needs no JavaScript.",
  };
}

function footerSpec() {
  return {
    id: "chrome-footer",
    page: "chrome",
    index: 0,
    type: "footer",
    tag: "footer",
    intent: "The site footer: how to reach the practice, the same four links, and a copyright line.",
    shape: "a dark band in two or three even columns, with a thin copyright line beneath",
    images: 0,
    maxVh: 55,
    must: [
      "the practice name as text",
      "the phone number",
      "the city",
      "a link to each of the four pages, using exactly these hrefs:\n" + navBlock(),
      "a copyright line with the practice name",
      "every piece of text at a contrast ratio of at least 4.5:1 against the footer's own background",
    ],
    never: [
      "a logo image file",
      "an oversized wordmark — it must not be larger than the column headings",
      "an enquiry form",
      "a newsletter signup",
      "social icons unless the client supplied the accounts",
      "columns of wildly unequal width",
    ],
    extra: NO_REFERENCE_LOGO
      + " Use the .on-ink ground. Contrast is checked: pale grey text on a dark band is the"
      + " single most common failure here and it will be sent back.",
  };
}

/**
 * Build both, once.
 * @param {object} ctx  { tokens, client, call, log, shotDir, rounds }
 * @returns {{header: string, footer: string, results: object[]}}
 */
async function buildChrome(ctx) {
  const results = [];
  for (const spec of [headerSpec(), footerSpec()]) {
    results.push(await buildSection(spec, { ...ctx, images: [] }));
  }
  const [header, footer] = results;
  return {
    header: header.html,
    footer: footer.html,
    clean: results.every((r) => r.clean),
    results,
  };
}

module.exports = { buildChrome, headerSpec, footerSpec, navItems };
