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
t("the repo says Elementor Pro is active, the site has none: reinstalled, stop (Contour 12 Nov)", () => {
  const { siteReinstalled } = require("./lib/gitops/site-guard");
  const ext = { plugins: [{ slug: "elementor", status: "active" }, { file: "elementor-pro/elementor-pro.php", slug: "elementor-pro", status: "active" }] };
  assert.ok(/looks reinstalled/.test(siteReinstalled(ext, false)));
  assert.strictEqual(siteReinstalled(ext, true), null, "site has Pro");
  assert.strictEqual(siteReinstalled(ext, null), null, "site did not answer: no guess");
  assert.strictEqual(siteReinstalled({ plugins: [{ slug: "elementor-pro", status: "inactive" }] }, false), null);
  assert.strictEqual(siteReinstalled(null, false), null);
});
t("a design menu that is a plain list in the header (no <nav>) is read (Contour)", () => {
  const RP = require("./lib/gitops/restylePrep");
  const html = '<header class="hd"><div class="hd-in"><a class="logo" href="index.html">C</a><ul class="nv"><li><a href="index.html">Home</a></li><li><a href="about.html">About</a></li><li><a href="services.html">Services</a><ul><li><a href="botox.html">Botox</a></li></ul></li></ul><a class="btn" href="#">Book An Appointment</a></div></header>';
  const m = RP.menuFromHeader(html);
  assert.deepStrictEqual(m.map((x) => x.label), ["Home", "About", "Services"]);
  assert.strictEqual(m[2].children[0].label, "Botox");
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
