// node test-live-services.js — onboarding services are all built (cap 30); live-only treatments are reported, not built.
const assert = require("assert");
const { selectServices, liveOnlyServices, liveServiceName } = require("./server.js");

// dripdocx.com (TED client 2330): its real onboarding answers and live treatment pages.
const A = {
  revenue_services: ["IV Hydration Therapy", "Botox & Dysport", "Medical Weight Loss"],
  growth_services: ["IV Hydration Therapy", "Botox & Dysport"],
  services_offered: ["Botox", "Dermal Fillers", "IV Hydration Therapy", "Medical Weight Loss", "Microneedling", "Laser Hair Removal",
    "NAD+ Injections", "Wellness Shots", "Sculptra", "PRF EZ Gel", "The Perfect Derma Peel", "Lip Enhancement", "Chemical peels",
    "Botox & Dysport", "PRF Hair Restoration"],
};
const live = ["/iv-therapy-1", "/itreatment-1", "/nad-injections", "/glp-1-weight-loss", "/botox/dysport", "/laser-hair-removal",
  "/dermal-fillers", "/services-2", "/semaglutide", "/prf-ez-gel", "/prf-hair-restoration", "/chemical-peels", "/prf-ez-gel2",
  "/sculptra1", "/nad-treatments-2", "/the-perfect-derma-peel", "/microneedling", "/skin-services", "/laser-services"];

const r = selectServices(A);
console.log(r.services.length + " service pages built:", r.services.map((s) => s.name).join(" | "));
assert(r.services.some((s) => s.name === "The Perfect Derma Peel"), "Derma Peel built (was cut at 10)");
assert(!r.truncated, "nothing capped");
assert.strictEqual(r.services.length, 15);

const lo = liveOnlyServices(live, r.all.map((x) => x.name)).map((x) => x.name);
console.log("reported, not built:", lo.join(" | "));
assert.deepStrictEqual(lo, ["Itreatment", "GLP-1 Weight Loss", "Semaglutide"]);
assert(!r.services.some((s) => /glp/i.test(s.name)), "GLP-1 is not built automatically");
assert.strictEqual(liveServiceName("/the-perfect-derma-peel"), "The Perfect Derma Peel");
console.log("PASS");
process.exit(0);
