// The phone rule (Mehul, 17 Nov 2026) and a swap that changes only what a visitor sees.
"use strict";
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const PH = require("./lib/gitops/sitePhone");
const RP = require("./lib/gitops/restylePrep");
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack); } }

const PAGE = `<html><head><style>.a{width:1100px}</style><script>var n="7577968600"</script></head><body>
<svg viewBox="0 0 1440 700"><path d="M0 640C300 700 520 690 760 520S1100 120 1240 260"/></svg>
<p>Call us: (757) 796-8600</p><a class="btn" href="tel:+17577968600">Call</a><div id="6967f33c14e0767866022b9d"></div></body></html>`;
const run = (live, ted) => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "g99-phone-"));
  fs.writeFileSync(path.join(site, "index.html"), PAGE);
  const r = RP.useSiteFacts(site, [{ file: "index.html", slug: "home" }], live, ted);
  const html = fs.readFileSync(path.join(site, "index.html"), "utf8");
  fs.rmSync(site, { recursive: true, force: true });
  return { ...r, html };
};

t("the real site shows the design's number: the design's number stays (Contour)", () => {
  const r = run({ phone: "7577968600", phones: ["7577968600"] }, "3045526757");
  assert.strictEqual(r.html, PAGE);
  assert.ok(r.notes.some((n) => /757-796-8600 kept: the real site shows the design's number/.test(n)), r.notes.join(" | "));
});
t("the real site does not show it: TED's number, in text and tel: links only (Drip Docx)", () => {
  const r = run({ phone: "5715397006", phones: ["5715397006"] }, "3045526757");
  assert.ok(r.html.includes("Call us: (304) 552-6757") && r.html.includes('href="tel:+13045526757"'));
  assert.ok(r.html.includes("S1100 120 1240 260"), "SVG path data untouched");
  assert.ok(r.html.includes('var n="7577968600"') && r.html.includes("width:1100px"), "scripts and styles untouched");
  assert.strictEqual(r.html.replace(/\d/g, "#"), PAGE.replace(/\d/g, "#"), "nothing but digits changed");
});
t("the real site cannot be read: TED's number, and a warning to confirm it", () => {
  const r = run(null, "7726962746");
  assert.ok(r.html.includes("(772) 696-2746"));
  assert.ok(r.warnings.some((w) => /real site could not be read/.test(w)));
});
t("a hex id is not a phone", () => {
  assert.deepStrictEqual(PH.phonesIn("6967f33c14e0767866022b9d"), []);
  assert.deepStrictEqual(PH.phonesIn("Call 757.796.8600 today"), ["7577968600"]);
});
t("visiblePhones reads text and tel: links, not scripts, styles or SVG", () => {
  assert.deepStrictEqual(PH.visiblePhones(PAGE), ["7577968600"]);
  assert.deepStrictEqual(PH.visiblePhones('<svg><path d="S1100 120 1240"/></svg><script>"3045526757"</script>'), []);
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
