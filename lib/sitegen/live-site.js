// Whether the client's own site (the HubSpot / onboarding "existing website") can be built from.
//
// A build used to stop when that site was missing ("an existingWebsite … is required"), could not be
// read (Sweetgrass, 2026-10-01: "reference site could not be read"), or was a placeholder that
// read fine but had nothing of the client's on it (White Orchid gave comingsoon.com). None of those
// is a reason to have no beta site: the copy comes from the onboarding answers anyway. Now the build
// goes on with a layout reference instead: the one the client named on the form, else ruma.com.
// From that site only the layout screenshots and the palette/fonts are used, never its text,
// photos, logo or menu, which belong to another business.
//
// Whether a page that DID read is really this business's site is Claude's call, not a list of
// phrases: a placeholder, a parked domain, a bot check and another company's site all look different.

const DEFAULT_LAYOUT_REFERENCE = "https://ruma.com";

function defaultLayoutReference() {
  return String(process.env.DEFAULT_LAYOUT_REFERENCE || "").trim() || DEFAULT_LAYOUT_REFERENCE;
}

const ASK = "Answer on one line: USE, or SKIP: <short reason>.";

/** The question put to Claude about one scraped page. */
function judgeBrief(scraped, businessName, url) {
  const s = scraped || {};
  const headings = (Array.isArray(s.headings) ? s.headings : []).slice(0, 8)
    .map((h) => (h && typeof h === "object" ? h.text : h)).filter(Boolean);
  const text = String(s.text || "");
  return [
    `We are about to build a website for "${businessName || "the client"}". They gave ${url} as their current website.`,
    "Below is what was read from it. Is this their real website, with their own text about their business,",
    "that we can take copy, photos and brand colours from? Or is it something else: a coming-soon or",
    "under-construction page, a parked or for-sale domain, a bot or security check, an error page, or",
    "the site of a different business?",
    "",
    `Title: ${s.title || "(none)"}`,
    `Description: ${s.metaDesc || "(none)"}`,
    `Headings: ${headings.join(" | ") || "(none)"}`,
    `Words of text: ${text.split(/\s+/).filter(Boolean).length}`,
    "Text (start):",
    text.slice(0, 2500) || "(none)",
    "",
    ASK,
  ].join("\n");
}

/**
 * Why this page cannot stand in for the client's site, or "" when it can. A page with no text at
 * all needs no question; a failed call keeps the site (what every build did before this check).
 */
async function judgeLiveSite(scraped, { call, businessName, url, log = () => {} } = {}) {
  if (!scraped || !String(scraped.text || "").trim()) return "it has no text at all";
  if (!call) return "";
  try {
    const reply = String(await call([{ text: judgeBrief(scraped, businessName, url) }], { claudeModel: process.env.LIVE_SITE_JUDGE_MODEL || "haiku", timeoutMs: 90000 }) || "").trim();
    const m = reply.match(/\bSKIP\b\s*:?\s*(.*)/i);
    if (m && !/^\s*USE\b/i.test(reply)) return `Claude judged it not to be the client's site: ${(m[1] || "no reason given").split("\n")[0].slice(0, 160)}`;
    return "";
  } catch (e) {
    log(`live site check skipped (${String(e.message || e).slice(0, 100)}) — using the site`);
    return "";
  }
}

module.exports = { DEFAULT_LAYOUT_REFERENCE, defaultLayoutReference, judgeBrief, judgeLiveSite };
