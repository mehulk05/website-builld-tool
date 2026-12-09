// Service pages: every service the client listed gets a page, from the list as it is now
// (2026-10-21: builds on the older page step stopped at 11 pages — White Orchid 19 services,
// Skinsculpt 16, Contour 15, Elevate 12). The functions are taken from server.js itself; the
// fixture is real data read on 2026-10-21 (build history + product DB onboarding answers).
"use strict";
const assert = require("assert");
const fs = require("fs");
const src = fs.readFileSync(__dirname + "/server.js", "utf8");
const F = require("./test-service-list.fixture.json");
const grab = (re) => { const m = src.match(re); if (!m) throw new Error("not found: " + re); return m[0]; };
const fn = (name) => {
  const i = src.indexOf(`function ${name}(`);
  let depth = 0; const j = src.indexOf(") {", i) + 2;   // the body, not a default like `opts = {}`
  for (let k = j; k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(i, k + 1);
  }
  throw new Error("unclosed " + name);
};
const { selectServices, withServiceList, cleanServiceAnswers } = new Function("require", [grab(/const MAX_SERVICE_PAGES = \d+;/),
  grab(/const BASE_SLUGS = new Set\(\[[^\]]*\]\);/), fn("slugify"), fn("cleanServiceList"), fn("plausibleServiceName"),
  fn("selectServices"), fn("withServiceList"), fn("cleanServiceAnswers"),
  "return { selectServices, withServiceList, cleanServiceAnswers };"].join("\n"))(require);

let n = 0;
const t = (name, f) => { f(); n++; console.log("  ok  " + name); };

t("Elevate: every service on its current list is selectable — nothing is cut at 10", () => {
  const A = withServiceList(F.elevateSaved, F.elevateNow);
  assert.strictEqual(selectServices(A, Infinity).all.length, F.elevateNow.length);
});

t("Elevate: the services its first build made are skipped; the rest are missing", () => {
  const built = new Set(F.elevateBuilt);
  const sel = selectServices(withServiceList(F.elevateSaved, F.elevateNow), Infinity, { has: (s) => built.has(s) });
  const names = sel.services.map((x) => x.name);
  assert.ok(names.includes("Peptide Therapy") && names.includes("EMFACE"), names.join(", "));
  assert.ok(!names.includes("Hormone Replacement Therapy") && !names.includes("Medical Weight Loss"), "built ones are not rebuilt");
});

t("the current list wins: a removed service is gone everywhere, revenue order kept for the rest", () => {
  const now = F.elevateNow.filter((x) => x !== "Injectables");
  const A = withServiceList(F.elevateSaved, now);
  assert.ok(!selectServices(A, Infinity).all.some((x) => x.name === "Injectables"));
  assert.deepStrictEqual(A.revenue_services, ["Hormone Replacement Therapy", "Medical Weight Loss"]);
  assert.deepStrictEqual(selectServices(A, 2).services.map((x) => x.name), ["Hormone Replacement Therapy", "Medical Weight Loss"]);
});

t("White Orchid: the pasted brochure entry is reported, never built; its real services are", () => {
  const sel = selectServices({ services_offered: F.whiteOrchidNow }, Infinity);
  assert.strictEqual(sel.rejected.length, 1, "one implausible entry");
  assert.ok(sel.rejected[0].length > 500 && sel.rejected[0].includes("•"));
  assert.ok(sel.all.every((x) => x.name.length <= 80));
  assert.strictEqual(sel.all.length, F.whiteOrchidNow.length - 1);
});

t("AIVI: marketing goals from the HubSpot notes are reported, never built as service pages", () => {
  // The first build's answers (TED 2365, 2026-11-20) put two Business Goals among the services.
  const sel = selectServices({ growth_services: ["New-patient leads", "Online visibility"],
    services_offered: ["Botox & Dysport", "Dermal Fillers", "SEO", "Google rankings", "Website traffic", "Brand awareness"] }, Infinity);
  assert.deepStrictEqual(sel.rejected, ["New-patient leads", "Online visibility", "SEO", "Google rankings", "Website traffic", "Brand awareness"]);
  assert.deepStrictEqual(sel.all.map((x) => x.slug), ["botox-dysport", "dermal-fillers"]);
});

t("real treatments are never taken for marketing goals", () => {
  const real = ["Botox & Dysport", "Lip Filler", "CoolPeel CO2 Laser", "Vivace RF Microneedling", "HydraFacial", "PRP/PRF Hair Restoration",
    "Hormone Replacement Therapy", "Medical Weight Loss", "PDO Thread Lift", "IV Vitamin Hydration", "Acne Scar Subcision", "Leg Vein Treatment",
    "Laser Hair Removal", "Morpheus8", "Sculptra & Radiesse", "Medical Grade Skincare", "Daxxify", "Xeomin", "Kybella", "EMSCULPT NEO",
    ...F.whiteOrchidNow.filter((n) => n.length <= 80), ...F.elevateNow];
  const sel = selectServices({ services_offered: real }, Infinity);
  assert.deepStrictEqual(sel.rejected, [], sel.rejected.join(", "));
});

t("a chosen list built in batches never rebuilds a page that exists (onlyNew)", () => {
  const A = { services_offered: ["Botox", "Dermal Fillers", "Kybella", "PRP"] };
  const all = selectServices(A, Infinity).all.map((x) => x.slug);
  const built = new Set([all[0]]);
  const sel = selectServices(A, 6, { only: all, onlyNew: true, has: (s) => built.has(s) });
  assert.deepStrictEqual(sel.services.map((x) => x.slug), all.slice(1));
  // without onlyNew an explicit list is rebuilt as asked (the older "rebuild these" behaviour)
  assert.strictEqual(selectServices(A, 6, { only: all, has: (s) => built.has(s) }).services.length, 4);
});

t("slugs do not move when the list is refreshed (a built page keeps its address)", () => {
  const before = Object.fromEntries(selectServices(F.elevateSaved, Infinity).all.map((x) => [x.name, x.slug]));
  const after = selectServices(withServiceList(F.elevateSaved, F.elevateNow.concat(["Semaglutide"])), Infinity).all;
  for (const x of after) if (before[x.name]) assert.strictEqual(x.slug, before[x.name], x.name);
});

t("a build of the older page step queues every remaining service, not one run of 6", () => {
  assert.ok(/\/\/ White Orchid[^\n]*\r?\n\s*allRemaining: true,/.test(src));
  assert.ok(!/\.\.\.\(job\.oneshotPushPages \? \{ allRemaining: true \} : \{\}\)/.test(src), "the one-shot-only condition is gone");
});
// Revenue and grow answers keep only services from the client's own list (PLAN-service-answers.md, step 1).
// Real answers from the TED onboarding forms, read 2026-12-09.
const TWIN_CITIES = ["Gum Tissue Augmentation", "Bone Grafting", "Pocket Reduction Surgery", "Ridge Augmentation", "Sinus Augmentation",
  "All-on-X", "Conscious Sedation", "Soft Tissue Grafting", "Periodontal Maintenance", "Wilckodontics", "Cosmetic Periodontics", "Dental Implants"];

t("Twin Cities: a marketing goal in 'services to grow' is flagged, not kept", () => {
  const A = cleanServiceAnswers({ services_offered: TWIN_CITIES,
    revenue_services: ["Dental Implants", "All-on-X", "Gum Tissue Augmentation"], growth_services: ["Dental Implants", "AI Search Optimization"] });
  assert.deepStrictEqual(A.revenue_services, ["Dental Implants", "All-on-X", "Gum Tissue Augmentation"]);
  assert.deepStrictEqual(A.growth_services, ["Dental Implants"]);
  assert.deepStrictEqual(A.service_flags, [{ question: "grow", answer: "AI Search Optimization", reason: "not in the service list" }]);
  assert.ok(!selectServices(A, Infinity).all.some((x) => /optimization/i.test(x.name)));
});

t("Skyn Elegant (new form): 'known for' is the revenue answer, 'Not sure' is dropped", () => {
  const A = cleanServiceAnswers({ services_offered: ["Botox & Neurotoxins", "Dermal Fillers", "CO2 Laser Resurfacing", "Microneedling", "Morpheus8"],
    known_for: ["Botox & Neurotoxins", "Microneedling", "CO2 Laser Resurfacing"], growth_services: ["Not sure"] });
  assert.deepStrictEqual(A.revenue_services, ["Botox & Neurotoxins", "Microneedling", "CO2 Laser Resurfacing"]);
  assert.deepStrictEqual(A.growth_services, []);
  assert.deepStrictEqual(A.service_flags, [{ question: "grow", answer: "Not sure", reason: "not sure" }]);
  assert.ok(!selectServices(A, Infinity).all.some((x) => /not sure/i.test(x.name)));
});

t("Contour: a match keeps the list's spelling; other names for a service are flagged", () => {
  const A = cleanServiceAnswers({ services_offered: ["Neurotoxins", "Dermal Fillers", "Broadband light (BBL) Laser", "Botox & Dysport"],
    revenue_services: ["Botox / neuromodulators", "Dermal fillers", "Sciton BBL"] });
  assert.deepStrictEqual(A.revenue_services, ["Dermal Fillers"]);
  assert.deepStrictEqual(A.service_flags.map((f) => f.answer), ["Botox / neuromodulators", "Sciton BBL"]);
});

t("a new-form client never inherits the last client's revenue answer", () => {
  const lastClient = { revenue_services: ["Dental Implants"], growth_services: ["AI Search Optimization"], service_flags: [{ question: "grow", answer: "x", reason: "y" }] };
  const merged = { ...lastClient, ...cleanServiceAnswers({ services_offered: ["Aligners", "General Dentistry"], known_for: ["Aligners"] }) };
  assert.deepStrictEqual(merged.revenue_services, ["Aligners"]);
  assert.deepStrictEqual(merged.growth_services, []);
  assert.deepStrictEqual(merged.service_flags, []);
});

t("no service list (older saved answers): the answers stay, minus 'Not sure', and that is flagged", () => {
  const A = cleanServiceAnswers({ revenue_services: ["Botox", "Not sure"], growth_services: ["Fillers"] });
  assert.deepStrictEqual(A.revenue_services, ["Botox"]);
  assert.deepStrictEqual(A.growth_services, ["Fillers"]);
  assert.deepStrictEqual(A.service_flags.map((f) => f.reason), ["not sure", "no service list: pages come from the revenue and grow answers"]);
});

t("running the clean-up twice changes nothing more", () => {
  const once = cleanServiceAnswers({ services_offered: TWIN_CITIES, known_for: ["Bone Grafting", "Injectables"], growth_services: ["Not sure"] });
  assert.deepStrictEqual(cleanServiceAnswers(once), once);
});

// Step 2: pages come from the service list only; revenue and grow answers only set the order.
t("Twin Cities: one page per listed service, revenue services first, no goal page", () => {
  const sel = selectServices({ services_offered: TWIN_CITIES,
    revenue_services: ["Dental Implants", "All-on-X", "Gum Tissue Augmentation"], growth_services: ["Dental Implants", "AI Search Optimization"] }, Infinity);
  assert.strictEqual(sel.all.length, TWIN_CITIES.length);
  assert.deepStrictEqual(sel.all.slice(0, 3).map((x) => x.name), ["Dental Implants", "All-on-X", "Gum Tissue Augmentation"]);
  assert.ok(sel.rejected.includes("AI Search Optimization"));
  assert.strictEqual(sel.total, TWIN_CITIES.length);
});

t("Studio 17: a group name in the revenue answer never becomes its own page", () => {
  const sel = selectServices({ services_offered: ["Botox", "Dermal Fillers", "Facials & rejuvenation", "Microneedling/Microinfusions"],
    revenue_services: ["Injectables", "Facials & rejuvenation", "Microneedling/Microinfusions"] }, Infinity);
  assert.ok(!sel.all.some((x) => x.name === "Injectables"));
  assert.deepStrictEqual(sel.all.map((x) => x.name), ["Facials & rejuvenation", "Microneedling/Microinfusions", "Botox", "Dermal Fillers"]);
  assert.deepStrictEqual(sel.rejected, ["Injectables"]);
});

t("no service list: the revenue and grow answers are still built, minus 'Not sure'", () => {
  const sel = selectServices({ revenue_services: ["Botox"], growth_services: ["Fillers", "Not sure"] }, Infinity);
  assert.deepStrictEqual(sel.all.map((x) => x.name), ["Botox", "Fillers"]);
});

t("'Not sure' is never a service name, even on the list itself", () => {
  const sel = selectServices({ services_offered: ["Botox", "Not sure"] }, Infinity);
  assert.deepStrictEqual(sel.all.map((x) => x.name), ["Botox"]);
  assert.deepStrictEqual(sel.rejected, ["Not sure"]);
});

// Step 3: the rest of the real clients from the review.
t("Erase Haus (new form): 'known for', then grow, then the rest of the 18 services", () => {
  const sel = selectServices({ services_offered: ["Botox and Fillers", "Weight Loss Management and GLP-1", "Matrix Pro RF Microneedling", "PRP",
    "Sublative RF Resurfacing", "Sublime Skin Tightening", "ND YAG Glow Facia", "Sun Spot and Pigment Correction", "Vascular and Redness Correction",
    "Laser Hair Removal", "Laser Wart Treatment", "Laser Nail Clearing", "Scar Revision", "Melasma Treatment", "Resolve TM Rejuvenation",
    "Pigment Correction", "Cosmetic and Specialty Tattoo Removal", "Laser Tattoo Removal"],
    known_for: ["Melasma Treatment", "Resolve TM Rejuvenation", "Laser Tattoo Removal"],
    growth_services: ["Matrix Pro RF Microneedling", "Laser Hair Removal", "Laser Tattoo Removal"] }, Infinity);
  assert.deepStrictEqual(sel.all.slice(0, 5).map((x) => x.name),
    ["Melasma Treatment", "Resolve TM Rejuvenation", "Laser Tattoo Removal", "Matrix Pro RF Microneedling", "Laser Hair Removal"]);
  assert.strictEqual(sel.all.length, 18);
  assert.deepStrictEqual(sel.rejected, []);
});

t("an older build's page named from the revenue answer is still recognised as built", () => {
  // Built as /xerf/ from the revenue answer "Xerf"; the list's name wins now. "Build missing services"
  // flags it as probablyBuiltAs instead of building a second page (server.js, the services endpoint).
  const SP = require("./lib/site-plan");
  assert.ok(SP.sameThing("Xerf-Structural Skin Tightening", "xerf"));
  assert.ok(/probablyBuiltAs: like/.test(src));
});

// Step 4: the same service written another way still counts.
t("Skin Splendid: the ® sign and '&' vs 'and' do not stop a match; the list's spelling is kept", () => {
  const A = cleanServiceAnswers({ services_offered: ["Botox and Neurotoxins", "Sculptra®", "Facial Balancing and Fillers"],
    revenue_services: ["Sculptra", "Botox & Neurotoxins", "Facial balancing and fillers"] });
  assert.deepStrictEqual(A.revenue_services, ["Sculptra®", "Botox and Neurotoxins", "Facial Balancing and Fillers"]);
  assert.deepStrictEqual(A.service_flags, []);
});

t("Aesthetics Montecito: a short name for one listed service matches it", () => {
  const A = cleanServiceAnswers({ services_offered: ["Botox & Neurotoxins", "Xerf-Structural Skin Tightening", "MOXI Laser"],
    revenue_services: ["Xerf", "MOXI"] });
  assert.deepStrictEqual(A.revenue_services, ["Xerf-Structural Skin Tightening", "MOXI Laser"]);
});

t("Aesthetics Montecito: a combined answer is each of its listed services", () => {
  const A = cleanServiceAnswers({ services_offered: ["Botox & Neurotoxins", "BBL HEROic", "MOXI Laser", "Dermal Fillers"],
    revenue_services: ["BBL HEROic & MOXI", "Dermal Fillers"] });
  assert.deepStrictEqual(A.revenue_services, ["BBL HEROic", "MOXI Laser", "Dermal Fillers"]);
  assert.deepStrictEqual(A.service_flags, []);
});

t("a name that fits several listed services is a group name: flagged, not guessed", () => {
  const A = cleanServiceAnswers({ services_offered: ["Botox & Dysport", "Botox Lip Flip", "Dermal Fillers"], revenue_services: ["Botox"] });
  assert.deepStrictEqual(A.revenue_services, []);
  assert.deepStrictEqual(A.service_flags, [{ question: "revenue", answer: "Botox", reason: "matches several services" }]);
});

// Step 5: a group name that is one of the new form's categories is the listed services in it.
const A_YOUNGER_YOU = [["Pixel8", ""], ["Facials", ""], ["Vitamin Injections", ""], ["Botox", "Injectables"], ["Dermal Fillers", "Injectables"],
  ["Laser Hair Removal", "Laser & energy devices"], ["Medical Weight Loss", "Body & wellness"], ["Body Contouring", "Body & wellness"],
  ["Microneedling", "Skin & facials"], ["Chemical Peels", "Skin & facials"]];
t("A Younger You: 'Injectable Treatments' is the services in their Injectables category", () => {
  const A = cleanServiceAnswers({ services_offered: A_YOUNGER_YOU.map((x) => x[0]),
    services_detail: A_YOUNGER_YOU.map(([name, category]) => ({ name, category, brand: "", offered: "yes" })),
    known_for: ["Injectable Treatments", "Laser & Light Treatments", "Medical Weight Loss"], growth_services: ["Not sure"] });
  assert.deepStrictEqual(A.revenue_services, ["Botox", "Dermal Fillers", "Medical Weight Loss"]);
  assert.deepStrictEqual(A.service_flags.map((f) => f.answer), ["Laser & Light Treatments", "Not sure"]);
});

t("a category only brings in services that are on the list (offered: no stays out)", () => {
  const A = cleanServiceAnswers({ services_offered: ["Botox & Neurotoxins", "Microneedling"],
    services_detail: JSON.stringify([{ name: "Botox & Neurotoxins", category: "Injectables", offered: "yes" },
      { name: "Fillers", category: "Injectables", offered: "no" }]), known_for: ["Injectables"] });
  assert.deepStrictEqual(A.revenue_services, ["Botox & Neurotoxins"]);
});

// Step 7: "A newer service you're launching" gets its own page when it is a real service not on the list yet.
t("Skyn Elegant: 'Peptides' gets a page; 'Possibly HRT' and 'Possibly PRP' are notes", () => {
  const A = cleanServiceAnswers({ services_offered: ["Botox & Neurotoxins", "Microneedling"], new_service_launch: ["Peptides", "Possibly HRT", "Possibly PRP"] });
  assert.deepStrictEqual(A.new_services, ["Peptides"]);
  assert.deepStrictEqual(A.service_flags, [{ question: "newer", answer: "Possibly HRT", reason: "not certain yet" },
    { question: "newer", answer: "Possibly PRP", reason: "not certain yet" }]);
});

t("Nuvo and Frisco: real newer services get a page, placed after the revenue and grow services", () => {
  const sel = selectServices({ services_offered: ["Botox & Neurotoxins", "Dermal Fillers", "Ketamine Therapy"], revenue_services: ["Ketamine Therapy"],
    new_service_launch: ["Concussion treatment for athletes", "Stem Cell joint injections"] }, Infinity);
  assert.deepStrictEqual(sel.all.map((x) => x.name),
    ["Ketamine Therapy", "Concussion treatment for athletes", "Stem Cell joint injections", "Botox & Neurotoxins", "Dermal Fillers"]);
  assert.deepStrictEqual(cleanServiceAnswers({ services_offered: ["General Dentistry", "Aligners"], new_service_launch: "teeth whitening" }).new_services,
    ["teeth whitening"]);
});

t("NuGenesis: a newer service already on the list gets no second page", () => {
  const A = cleanServiceAnswers({ services_offered: ["GLP-1 Weightloss", "Weight loss", "BBL", "Sculptra", "Injectables"],
    new_service_launch: ["BBL", "sculptra", "Weight Loss"] });
  assert.deepStrictEqual(A.new_services, []);
  assert.deepStrictEqual(A.service_flags, []);
});

t("a vague or non-service 'newer service' answer is a note, never a page", () => {
  const A = cleanServiceAnswers({ services_offered: ["Botox"], new_service_launch: ["a new laser arriving this year", "Not sure", "More Google reviews", "Coming soon: RF microneedling"] });
  assert.deepStrictEqual(A.new_services, []);
  assert.deepStrictEqual(A.service_flags.map((f) => f.reason), ["not a service name", "not sure", "not a service name", "not certain yet"]);
});

// Step 6: the answers that made no page are shown on the job page and sent to TED.
t("the job page shows the service answers that were not used", () => {
  const page = fs.readFileSync(__dirname + "/public/job.js", "utf8");
  assert.ok(/function serviceAnswersCard\(j\)/.test(page) && /\$\{serviceAnswersCard\(j\)\}/.test(page));
});
t("'build missing services' tells TED why an answer made no page", () => {
  assert.ok(/return \{ flags: C\.service_flags, newServices: C\.new_services \};/.test(src));
});

t("a build cleans the answers when it starts", () => {
  assert.ok(/onb\.answers = \{ \.\.\.onb\.answers, \.\.\.cleanServiceAnswers\(P\.answers \|\| \{\}\) \};/.test(src));
});
console.log(`ok test-service-list (${n} checks)`);
