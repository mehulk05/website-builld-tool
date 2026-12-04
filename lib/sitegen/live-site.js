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

// House layouts: for a client with no website and no reference site (TED "Build without a reference
// site", 2026-12-04). Picked from 20 sites Growth99 built and likes. Only their layout (screenshots) is
// used — never their text, photos, colours or fonts, which come from the onboarding form.
const HOUSE_LAYOUTS = {
  medspa: ["https://refinekcaesthetics.com", "https://elleskinandbeautyco.com", "https://mybellepiel.com",
    "https://thedermspa.co", "https://justglamaesthetics.com", "https://vitalitymedspamd.com",
    "https://memorialmedspa.com", "https://miramaestudio.com"],
  dental: ["https://smilesofchandler.com", "https://solomonkids.com"],
  wellness: ["https://warriorwellnessmd.com", "https://deeplyvitalmedical.com"],
  salon: ["https://morasalon.com"],
};

/** Which house list fits this business, from its name, services and description. */
function houseKind(client) {
  const c = client || {};
  const text = [c.name, c.about, ...(Array.isArray(c.services) ? c.services : [])].join(" ").toLowerCase();
  const aesthetic = /\b(botox|filler|injectable|laser|hydrafacial|microneedling)/.test(text);
  if (/\b(dental|dentist|dentistry|orthodont|teeth)/.test(text)) return "dental";
  if (!aesthetic && /\b(salon|haircut|blowout|hair color|stylist)/.test(text)) return "salon";
  if (!aesthetic && /\b(chiropract|physical therapy|regenerative|pain|functional medicine|ketamine)/.test(text)) return "wellness";
  return "medspa";
}

/**
 * House layout sites to try, in order: this kind's list turned by the client's name (two clients
 * built the same day don't get the same layout), then the med spa list as the fallback.
 */
function houseLayoutReferences(client) {
  const list = HOUSE_LAYOUTS[houseKind(client)];
  let h = 0;
  for (const ch of String((client && client.name) || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return [...new Set([...list.map((_, i) => list[(i + h) % list.length]), ...HOUSE_LAYOUTS.medspa])];
}

function isHouseLayout(url) {
  const host = String(url || "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "").toLowerCase();
  return !!host && Object.values(HOUSE_LAYOUTS).some((l) => l.some((u) => u === "https://" + host));
}

/** What the house sites share: the pattern a site with nothing of its own to copy should follow. */
const HOUSE_BRIEF = [
  "=== HOUSE PATTERN (the client has no website and no reference site) ===",
  "Follow the pattern Growth99's best client sites share. Clean and elegant, not busy:",
  "- Header: logo left, menu centred, one filled button right with the client's main call to action",
  "  (e.g. Book Now), phone as a click-to-call link. A thin top bar with phone and address is fine.",
  "- Menu: 5-7 top items, at most 3 levels: Home, About, Services (grouped by category such as",
  "  Injectables, Skin, Laser, Wellness — only the client's own services), Contact. Never invent pages.",
  "- Home, in this order: hero with an SEO headline (what they are + city) and Book and Call buttons;",
  "  a short welcome; up to 6 signature service cards with 'View all services'; why choose us; the",
  "  provider or team (text only unless a real photo is listed); a call-to-action band with the phone;",
  "  reviews only if real ones are supplied; FAQ; location with address and hours.",
  "- Footer: a booking call-to-action band, then 3-4 columns (logo + one line + socials, quick links,",
  "  services, address/phone/email/hours), then a thin bar with the year.",
  "- Type: a serif or display face for headings, a light clean sans for body. Generous white space;",
  "  alternate white and a warm off-white section band.",
  "- Colour: dark ink for text, white and off-white backgrounds, ONE accent (the client's brand colour)",
  "  only on buttons, small labels, icons and dividers — never a large background block.",
  "- Repeat the booking call to action every two or three sections. Short copy per card.",
].join("\n");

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

module.exports = { DEFAULT_LAYOUT_REFERENCE, defaultLayoutReference, HOUSE_LAYOUTS, HOUSE_BRIEF, houseKind,
  houseLayoutReferences, isHouseLayout, judgeBrief, judgeLiveSite };
