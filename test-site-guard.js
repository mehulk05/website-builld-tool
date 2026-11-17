// A different business's site in TED stops a ship (lib/gitops/site-guard.js). Real values, 17 Nov 2026:
// TED client.Client_Website vs the build tool's clients.existing_site.
"use strict";
const assert = require("assert");
const { wrongSite, hostOf } = require("./lib/gitops/site-guard");
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack); } }

t("Contour: TED has a New York med spa, the build tool the Virginia Beach practice -> stop", () => {
  const why = wrongSite("https://www.contour-med-aesthetics.com/", "https://www.contourmedicalaesthetics.com/");
  assert.ok(why && /contour-med-aesthetics\.com.*contourmedicalaesthetics\.com.*nothing was pushed/.test(why), why);
});
t("Magnolia: the same site -> ship", () => {
  assert.strictEqual(wrongSite("https://www.magnoliafammed.com/", "https://www.magnoliafammed.com/"), null);
});
t("White Orchid: the build tool has no site recorded -> ship (nothing to compare)", () => {
  assert.strictEqual(wrongSite("https://whiteorchidspa.info", ""), null);
});
t("www, case, path and a missing scheme do not make a difference", () => {
  assert.strictEqual(wrongSite("contourmedicalaesthetics.com", "https://WWW.ContourMedicalAesthetics.com/about/"), null);
  assert.strictEqual(hostOf(""), "");
  assert.strictEqual(wrongSite("", "https://a.com"), null);
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
