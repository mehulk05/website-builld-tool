"use strict";
// node --test lib/gitops/ship-result.test.js
const test = require("node:test");
const assert = require("node:assert");
const { shipResult, line, warningsFor } = require("./ship-result");

const pages = ["about", "botox-neuromodulators", "contact", "home", "brand-guide"].map((slug) => ({ slug }));

test("Contour ship #11: every page kept is 'nothing shipped', and says which and why", () => {
  const r = shipResult({ pages, skippedRevised: pages.map((p) => ({ slug: p.slug, lastCommit: "G99 one-time import of existing site content" })) });
  assert.strictEqual(r.outcome, "nothing");
  assert.deepStrictEqual(r.replaced, []);
  assert.strictEqual(r.kept.length, 5);
  assert.match(line(r), /^Nothing was shipped: none of the 5 page\(s\) was replaced — about \(changed on the site since the last build/);
});

test("Contour ships #8-#10: contact kept is 'partly shipped'", () => {
  const r = shipResult({ pages, skippedRevised: [{ slug: "contact", lastCommit: 'Revert "Pre-release"' }] });
  assert.strictEqual(r.outcome, "partly");
  assert.deepStrictEqual(r.replaced, ["about", "botox-neuromodulators", "home", "brand-guide"]);
  assert.match(line(r), /^Partly shipped: 4 of 5 page\(s\) replaced .* Not replaced: contact \(changed on the site/);
});

test("all replaced is 'shipped' with no line; approved pages and renamed slugs are matched", () => {
  assert.strictEqual(line(shipResult({ pages })), "");
  const r = shipResult({ pages: [{ slug: "services", wpSlug: "our-services" }, { slug: "home" }], skippedRevised: [{ slug: "our-services" }], skippedApproved: [{ slug: "home" }] });
  assert.strictEqual(r.outcome, "nothing");
  assert.deepStrictEqual(r.kept.map((k) => k.why), ["changed on the site since the last build", "approved in TED"]);
});

test("warnings for TED: what needs a person comes first, duplicates dropped", () => {
  const w = warningsFor({ agentWarnings: ["Links to pages the site does not have yet: fillers", "CSS colours linked to the kit in 3 place(s)", "Links to pages the site does not have yet: fillers", 'contact: "have any questions?" not on the live page (0 of 63 words)'] });
  assert.strictEqual(w.total, 3);
  assert.strictEqual(w.action.length, 2);
  assert.deepStrictEqual(w.info, ["CSS colours linked to the kit in 3 place(s)"]);
});
