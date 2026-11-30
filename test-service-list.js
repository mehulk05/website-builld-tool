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
const { selectServices, withServiceList } = new Function([grab(/const MAX_SERVICE_PAGES = \d+;/),
  grab(/const BASE_SLUGS = new Set\(\[[^\]]*\]\);/), fn("slugify"), fn("cleanServiceList"), fn("plausibleServiceName"),
  fn("selectServices"), fn("withServiceList"), "return { selectServices, withServiceList };"].join("\n"))();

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
console.log(`ok test-service-list (${n} checks)`);
