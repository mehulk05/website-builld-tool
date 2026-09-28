"use strict";
/**
 * Growth99 content guidelines, as prompt blocks for the page writer.
 *
 * The source documents live in /content-guidelines (converted to Markdown from
 * the originals). They are far too long to paste into every build — about 90 KB
 * together — and a model handed that much follows the rules that matter less
 * reliably, not more. So each one contributes what the WRITER can act on while
 * it writes a page:
 *
 *   seo-content-writing-guidelines.md  -> WRITER_RULES (AP style, on-page SEO,
 *                                         answer-first / AEO, schema, E-E-A-T)
 *   content-compliance-standards.md    -> COMPLIANCE (hard blocks, safe swaps,
 *                                         required disclosures)
 *   client-brand-guidelines-template.md -> brandProfileBlock(), filled per client
 *                                         from the onboarding answers we have
 *   content-brief-builder.md           -> pageBriefBlock(), the per-page target
 *                                         (keyword, geo, page type, meta, schema).
 *                                         Its SERanking/competitor research and
 *                                         human approval are not automated here.
 *   content-qa-rubric.md               -> not used at write time; it is the
 *                                         scoring gate for a later QA pass.
 *
 * Edit the rules HERE when a source document changes, and keep them in step:
 * these blocks are the only part of those documents the writer ever sees.
 */

const WRITER_RULES = [
  "=== G99 WRITING RULES (SEO Content Writing Guidelines — follow on every page) ===",
  "Style: strict AP style, American spelling.",
  "- NO em dashes anywhere in the copy. Restructure with commas, periods or parentheses.",
  "- Serial comma in a simple series (Botox, fillers, and microneedling).",
  "- Spell out one through nine, numerals for 10 and up; numerals always for ages, %, money, times.",
  "- Times as 9 a.m., 4:30 p.m.; 'noon', not 12 p.m. Phone numbers with hyphens, identical to the NAP.",
  "- Spell out state names in body copy (Zionsville, Indiana); postal abbreviations only in the title tag or address block.",
  "- 'and' in body copy, never '&' (except inside an official business name).",
  "- Sentence case for headings (first word and proper nouns only). No all caps for emphasis in body copy.",
  "- Numeric ranges with an en dash and no spaces (3–6 months) or the word 'to'.",
  "- Spell out an acronym on first use: platelet-rich plasma (PRP).",
  "Voice: active voice, present tense, speak to the reader as 'you', plain language (plain term first,",
  "clinical name in parentheses). No filler openers ('In today's world', 'When it comes to').",
  "Use 'can', 'may', 'often' for outcomes. Never guarantee results or imply a cure.",
  "Readability: most sentences under 20 words, paragraphs of two to four sentences, 7th to 9th grade reading",
  "level, the most important information first. A descriptive subhead roughly every 200 to 300 words.",
  "",
  "On-page SEO (every page gets its own target — see the page brief below):",
  "- Exactly ONE <h1>, containing the page's primary keyword and its geomodifier (the city).",
  "- At least one <h2> also contains the primary keyword and the geomodifier (they need not be adjacent).",
  "- The primary keyword appears in the first 100 words of body copy, naturally (about 1 to 2%, never stuffed).",
  "- H1, then H2, then H3 in order. Never skip a level; never use a heading for styling.",
  "- <title> near 50 to 60 characters: the exact geo-modified keyword first, the business name last.",
  "- <meta name=\"description\"> near 150 to 160 characters: keyword, geomodifier and a reason to click. Unique per page.",
  "- Internal links go ACROSS to related service pages. Anchor text is descriptive and keyword-rich and names the",
  "  destination ('hormone replacement therapy in Zionsville'). NEVER 'learn more', 'read more', 'click here' or 'explore',",
  "  not on links and not on buttons either — a button says what it does ('Book a hormone therapy consultation').",
  "- Every <img> gets descriptive alt text that actually describes the image, with the keyword and city where natural.",
  "- One clear, descriptive call to action toward booking or a consultation.",
  "",
  "AI search (answer-first, built to be quoted by AI Overviews and answer engines):",
  "- Near the top, a short at-a-glance summary of the page's key answer.",
  "- Open every section with a short, self-contained answer (roughly 40 to 60 words) that fully answers the",
  "  section's heading on its own, then expand below it.",
  "- In those answers name the subject (the treatment, the practice, the provider) instead of 'it', 'they', 'this'.",
  "- Phrase subheads the way people ask ('How long does hormone therapy take to work?') where it reads naturally.",
  "- Define the treatment or service plainly early on ('X is a ...').",
  "- Where the topic invites comparison, one comparison table or structured list.",
  "- Answer the real questions: who it is for, what to expect, how long it takes, downtime, cost (only if supplied).",
  "- Close service pages with an FAQ of three to seven real patient questions (never more than seven), each answer self-contained.",
  "",
  "E-E-A-T: name the practice's real provider(s) with their real role and credentials, ONLY from the team and",
  "facts supplied above. If none were supplied, write no provider bio rather than inventing one.",
  "",
  "Schema: add JSON-LD in a <script type=\"application/ld+json\"> that matches the visible page exactly —",
  "the types listed in the page brief. FAQPage questions mirror the on-page FAQ word for word. areaServed is a Place (or AdministrativeArea) naming the city and state. Never mark up",
  "content that is not on the page, and never add a rating or review that was not supplied.",
].join("\n");

const COMPLIANCE = [
  "=== G99 COMPLIANCE RULES (FDA, FTC, LegitScript — a hard gate, not a style note) ===",
  "Every claim must be truthful, substantiated and not misleading, including the impression it leaves.",
  "Never write (these do not ship):",
  "- 'FDA-approved' unless it is literally true for that exact product and use. Devices are usually 'FDA-cleared'.",
  "  A compounded product is never FDA-approved.",
  "- Any cure claim, or a result beyond a treatment's labeled use. No off-label promotion.",
  "- Absolutes or superlatives: guaranteed, safest, 100% effective, painless, no downtime, instant, miracle, melt fat.",
  "- Numeric or guaranteed weight-loss outcomes ('lose 20 lbs in a month').",
  "- Any hint that a prescription treatment is available without a provider evaluation ('no prescription needed',",
  "  'get your GLP-1 today'). Prescription drugs are not consumer or lifestyle purchases.",
  "- Compounded GLP-1 (semaglutide, tirzepatide) framed as a cheaper or easier substitute for a brand-name drug.",
  "- Invented, edited or undisclosed reviews and testimonials. Use only a testimonial supplied above, as written.",
  "- 'Available nationwide' or any implied reach beyond the supplied location.",
  "- A price, 'free' or 'up to X%' offer that was not supplied, or a price without its terms.",
  "Write instead:",
  "- 'Results vary from person to person' / 'many patients experience' / 'may help improve the appearance of ...'",
  "- 'Generally well tolerated' instead of 'safe' or 'painless'; 'results typically develop over [time]' instead of 'instant'.",
  "- CTAs such as 'Start your consultation' or 'See if you qualify' for prescription or medical treatments.",
  "Required on the page when it applies:",
  "- A 'results vary and are not guaranteed' line: once near the main outcomes section, and at most once more in the FAQ. Do not repeat it in every section.",
  "- For prescription treatments (hormones, GLP-1, peptides, injectables): a line that a provider evaluation is",
  "  required and treatment is prescribed only when clinically appropriate.",
].join("\n");

const PAGE_TYPE = {
  index: { type: "Homepage", schema: "MedicalBusiness (or MedicalClinic) with full NAP, WebSite" },
  services: { type: "Hub / category page", schema: "MedicalBusiness, BreadcrumbList, ItemList of the services" },
  about: { type: "About / provider page", schema: "MedicalBusiness, BreadcrumbList, Person or Physician for each supplied provider" },
  contact: { type: "Contact page", schema: "MedicalBusiness with full NAP and opening hours (only if supplied), BreadcrumbList" },
};

// AP allows the postal abbreviation in a title tag, where space is short.
const STATE_ABBR = { alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY" };
const stateAbbr = (s) => { const t = String(s || "").trim(); return /^[A-Z]{2}$/.test(t) ? t : STATE_ABBR[t.toLowerCase()] || t; };
// "<keyword> <City> <ST> | <Brand>", dropping the brand when that runs past 60.
const metaTitle = (subject, city, st, brand) => {
  const head = [subject, city, stateAbbr(st)].filter(Boolean).join(" ");
  const full = `${head} | ${brand}`;
  return full.length <= 60 ? full : head;
};
/**
 * What kind of practice this is, for the home page's keyword: the broad term a
 * patient searches before they know the treatment. Read from the services and
 * the business description; "" when nothing clear shows, so the brand is used.
 */
function practiceCategory(client) {
  const text = [client.name, client.about, ...(client.services || [])].join(" ").toLowerCase();
  const has = (re) => re.test(text);
  const functional = has(/functional medicine/);
  const wellness = has(/hormone|weight loss|semaglutide|glp-1|peptide|iv (therapy|hydration)|testosterone|wellness/);
  const aesthetic = has(/aesthetic|injectable|botox|filler|laser|hydrafacial|microneedling|facial|med ?spa|body (contouring|sculpting)|emsculpt|coolsculpt/);
  const plastic = has(/plastic surg|cosmetic surg|breast augment|rhinoplasty|liposuction/);
  const dental = has(/dentist|dental|orthodont|invisalign|implants?/);
  if (plastic) return "plastic surgery";
  if (dental) return "cosmetic dentistry";
  if (functional && aesthetic) return "functional medicine and aesthetics";
  if (functional) return "functional medicine";
  if (wellness && aesthetic) return "med spa and wellness";
  if (aesthetic) return "med spa";
  if (wellness) return "wellness clinic";
  return "";
}
// Headline case for a title tag: small words stay lower case unless they lead.
const SMALL = new Set(["a", "an", "and", "as", "at", "for", "in", "of", "on", "or", "the", "to", "with"]);
const titleCase = (s) => String(s || "").replace(/[-_]+/g, " ").trim().split(/\s+/)
  .map((w, i) => (i && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");

/**
 * The per-page target, from the Content Brief Builder's template: one primary
 * keyword per page, its geomodifier, page type, meta and schema. The keyword is
 * the page's own subject plus the city — never researched here, so it is stated
 * as the target rather than presented as volume-backed data.
 */
function pageBriefBlock(client, pages, services) {
  const city = client.city || "";
  const st = client.state || "";
  const geo = [city, st].filter(Boolean).join(", ");
  const brand = client.name || "the practice";
  // The core build passes {name, slug} pairs; the services job passes only the
  // slugs as pages with the names on client.services. Accept both.
  const slugOf = (s) => String(s).toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const svcBySlug = new Map([
    ...(client.services || []).map((n) => [slugOf(n), n]),
    ...(services || []).map((s) => [s.slug, s.name]),
  ]);
  const cat = practiceCategory(client);
  // Every service that has (or will get) its own page. Its keyword belongs to
  // that page alone, so the home page and the hub never target it.
  const owned = [...new Set([...(services || []).map((x) => x.name), ...pages.map((k) => svcBySlug.get(k)).filter(Boolean)])];
  const lines = [
    "=== PAGE BRIEFS (one primary keyword per page — do not target another page's keyword) ===",
    `Primary geomodifier for every page: ${geo || "(not supplied — omit the geo rather than invent one)"}`,
  ];
  for (const key of pages) {
    const known = PAGE_TYPE[key];
    const subject = svcBySlug.get(key) || (known ? null : titleCase(key));
    let keyword, type, schema;
    const inCity = city ? ` in ${city}` : "";
    if (key === "index") { keyword = cat ? `${cat}${inCity}` : `${brand}${inCity}`; type = known.type; schema = known.schema; }
    else if (key === "services") { keyword = `${cat ? cat + " treatments" : "treatments"}${inCity}`; type = known.type; schema = known.schema; }
    else if (known) { keyword = `${key} ${brand}`.trim(); type = known.type; schema = known.schema; }
    else {
      keyword = `${subject}${city ? " in " + city : ""}`;
      type = "Service / treatment page (a money page: hold it to the top of every rule)";
      schema = "MedicalBusiness plus MedicalProcedure (or Service), BreadcrumbList, FAQPage for the on-page FAQ, Physician only for a supplied provider";
    }
    lines.push("",
      `${key}.html`,
      `  page type:       ${type}`,
      `  primary keyword: ${keyword}`,
      `  meta title:      about 50 to 60 chars, e.g. "${metaTitle(subject || (key === "index" ? titleCase(cat || brand) : key === "services" ? titleCase(keyword.replace(/ in .*$/, "")) : titleCase(key)), city, st, brand)}"`,
      `  schema:          ${schema}`);
    if (key === "services" && (services || []).length) lines.push(`  links to:        every service page below, each with a descriptive keyword anchor`);
    if ((key === "index" || key === "services") && owned.length)
      lines.push(`  do not target:   ${owned.join(", ")}. Each has its own page; name them here only as links to it, never in the H1 or <title>`);
  }
  return lines.join("\n");
}

/**
 * The Client Brand Guidelines template, filled from what onboarding actually
 * collected. Blank sections stay blank ("no preference"), exactly as the template
 * says a blank field is read — never guessed.
 */
function brandProfileBlock(A = {}) {
  // Onboarding stores list answers as JSON text ('["A","B"]'); read them as lists.
  const v = (x) => {
    if (typeof x === "string" && /^\s*\[/.test(x)) { try { x = JSON.parse(x); } catch (e) { /* keep as text */ } }
    // A mapped answer can be a structure (ideal_patient becomes patient-value
    // numbers); that is not wording for the writer, so leave it out.
    if (x && typeof x === "object" && !Array.isArray(x)) return "";
    return (Array.isArray(x) ? x.join(", ") : (x == null ? "" : String(x))).trim();
  };
  // The form's tone sliders run 0 to 100 (older forms 1 to 5); read either.
  const tone = (key, left, right) => {
    const n = Number(A[key]);
    if (!Number.isFinite(n)) return null;
    const max = n > 5 ? 100 : 5;
    const t = n / max;
    const side = t <= 0.4 ? left : t >= 0.6 ? right : `balanced between ${left} and ${right}`;
    return `${side} (${n}/${max} toward ${right})`;
  };
  const rows = [
    ["Positioning (why patients choose them)", v(A.why_patients_choose)],
    ["What they want to be known for", v(A.revenue_services)],
    ["Growth priorities", v(A.growth_services)],
    ["Ideal patient", v(A.ideal_patient)],
    ["What brings a patient in", v(A.patient_trigger)],
    ["What the patient wants", v(A.patient_desire)],
    ["Primary call to action", v(A.primary_cta)],
    ["Voice: clinical ↔ warm", tone("tone_clinical_warm", "clinical", "warm")],
    ["Voice: luxurious ↔ approachable", tone("tone_lux_approachable", "luxurious", "approachable")],
    ["Voice: bold ↔ understated", tone("tone_bold_understated", "bold", "understated")],
    ["Voice: playful ↔ serious", tone("tone_playful_serious", "playful", "serious")],
    ["Competitors (never name them on the site)", v(A.competitors)],
    ["Current-site feedback", v(A.current_site_feedback)],
  ].filter(([, val]) => val);
  if (!rows.length) return "";
  return [
    "=== CLIENT BRAND PROFILE (from their onboarding answers — the client's words win over the default rules) ===",
    ...rows.map(([k, val]) => `${k}: ${val}`),
    "Terminology, banned words and provider-naming rules: none supplied — use the treatment and provider names",
    "exactly as they appear in the facts above.",
  ].join("\n");
}

/**
 * The docs these rules were condensed from, in /content-guidelines. The
 * /guidelines page lists them, and each section below names the one it came
 * from, so a job page can show where every part of the writer's brief started.
 */
const DOCS = [
  { file: "seo-content-writing-guidelines.md", title: "SEO Content Writing Guidelines", usedFor: "Writing and SEO rules" },
  { file: "content-compliance-standards.md", title: "Content Compliance Standards", usedFor: "Compliance rules" },
  { file: "client-brand-guidelines-template.md", title: "Client Brand Guidelines Template", usedFor: "Client brand profile (filled from onboarding)" },
  { file: "content-brief-builder.md", title: "Content Brief Builder", usedFor: "Per-page brief (keyword, meta, schema)" },
  { file: "content-qa-rubric.md", title: "Content QA Rubric", usedFor: "Not sent to the writer yet (scoring only)" },
];

/** The writer's brief as labelled parts: [{ id, title, source, from, text }]. [] when off. */
function guidelinesSections(opts) {
  if (!opts || !opts.enabled) return [];
  return [
    { id: "brand", title: "Client brand profile", source: "client-brand-guidelines-template.md", from: "This client's onboarding answers",
      text: brandProfileBlock(opts.answers || {}) },
    { id: "writing", title: "Writing and SEO rules", source: "seo-content-writing-guidelines.md", from: "Same for every client",
      text: WRITER_RULES },
    { id: "compliance", title: "Compliance rules", source: "content-compliance-standards.md", from: "Same for every client",
      text: COMPLIANCE },
    { id: "brief", title: "Page brief", source: "content-brief-builder.md", from: "This client's services, city and state",
      text: pageBriefBlock(opts.client || {}, opts.pages || [], opts.services || []) },
  ].filter((x) => x.text);
}

/** Everything the writer needs, or "" when guidelines are off for this build. */
function guidelinesBlock(opts) {
  return guidelinesSections(opts).map((x) => x.text).join("\n\n");
}

/** CONTENT_GUIDELINES=off in the environment, or contentGuidelines:false on a job payload, turns it off. */
function guidelinesEnabled(payload) {
  if (payload && payload.contentGuidelines === false) return false;
  if (payload && payload.contentGuidelines === true) return true;
  return !/^(0|off|false|no)$/i.test(process.env.CONTENT_GUIDELINES || "on");
}

module.exports = { DOCS, WRITER_RULES, COMPLIANCE, pageBriefBlock, brandProfileBlock, guidelinesSections, guidelinesBlock, guidelinesEnabled };
