// The site's facts over the mockup's (Drip Docx, 2026-11-03): the mockup's phone 703-677-1103 shipped in the
// restyled header and every page's "Visit" section; the home hero shipped the mockup's lorem ipsum.
// Run: node test-site-facts.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const PH = require("./lib/gitops/sitePhone");
const RP = require("./lib/gitops/restylePrep");

let failed = 0, passed = 0;
const t = (name, fn) => { try { fn(); passed++; console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack.split("\n").slice(0, 3).join("\n     ")}`); } };

t("a phone inside a longer digit run is not a phone (Squarespace ids read as 789-593-0060)", () => {
  assert.deepStrictEqual(PH.phonesIn('<div id="yui_3_17_2_1_1789593006037_31321">Call 571-539-7006</div>'), ["5715397006"]);
});

t("every shape of the mockup's number becomes the site's, digit for digit", () => {
  const r = PH.usePhone('<a href="tel:+17036771103">(703) 677-1103</a> or 703.677.1103', "5715397006");
  assert.strictEqual(r.text, '<a href="tel:+15715397006">(571) 539-7006</a> or 571.539.7006');
  assert.deepStrictEqual(r.swapped, ["7036771103"]);
});

t("with `only`, any other number on the page (a fax, a second office) is left alone", () => {
  const r = PH.usePhone("Call 703-677-1103 · Fax 202-555-0100", "5715397006", [], ["7036771103"]);
  assert.strictEqual(r.text, "Call 571-539-7006 · Fax 202-555-0100");
});

t("the main phone is the one shown most; a tie is no answer", () => {
  assert.strictEqual(PH.mainPhone(["tel:5715397006 571-539-7006", "202-555-0100"]), "5715397006");
  assert.strictEqual(PH.mainPhone(["571-539-7006 202-555-0100"]), null);
});

const site = (pages) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "facts-"));
  for (const [slug, html] of pages) fs.writeFileSync(path.join(dir, slug + ".html"), html);
  return { dir, pages: pages.map(([slug]) => ({ slug, file: slug + ".html" })) };
};

t("ship: TED's phone wins over the live site's, and every page's mockup number is replaced", () => {
  const s = site([["home", "<section>Visit us · 703-677-1103</section>"], ["botox", '<a href="tel:7036771103">Call</a>']]);
  const r = RP.useSiteFacts(s.dir, s.pages, { phone: "2025550100" }, "(571) 539-7006");
  assert.ok(/703-677-1103 replaced by TED's phone 571-539-7006/.test(r.notes[0]), r.notes.join());
  assert.ok(fs.readFileSync(path.join(s.dir, "home.html"), "utf8").includes("571-539-7006"));
  assert.ok(fs.readFileSync(path.join(s.dir, "botox.html"), "utf8").includes("tel:5715397006"));
});

t("ship: no phone in TED or on the live site → pages unchanged, and the run says so", () => {
  const s = site([["home", "<p>703-677-1103</p>"]]);
  const r = RP.useSiteFacts(s.dir, s.pages, { phone: null }, "");
  assert.strictEqual(fs.readFileSync(path.join(s.dir, "home.html"), "utf8"), "<p>703-677-1103</p>");
  assert.ok(/Phone not checked/.test(r.warnings[0]), r.warnings.join());
});

// Twin Cities Periodontics, 9 Dec 2026: the design's 952-935-9009 was kept (the real site shows it), but the steps after
// the conversion were given TED's (202) 280-4401 and put it on every page. The decision goes with the result.
t("ship: the design's number kept here is the site's phone for the steps after (not TED's)", () => {
  const s = site([["home", "<p>Call 952-935-9009 · Fax 952-935-1006</p>"]]);
  const r = RP.useSiteFacts(s.dir, s.pages, { phone: "9529359009", phones: ["9529359009", "9529351006"] }, "(202) 280-4401");
  assert.strictEqual(r.phone, "9529359009");
  assert.deepStrictEqual(r.keep.sort(), ["9529351006", "9529359009"]);
  assert.strictEqual(fs.readFileSync(path.join(s.dir, "home.html"), "utf8"), "<p>Call 952-935-9009 · Fax 952-935-1006</p>");
});

t("ship: lorem ipsum is reported by page, never shipped silently", () => {
  const s = site([["home", "<h1>Your glow</h1><p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>"], ["about", "<p>Real words.</p>"],
    ["contact", "<style>/* lorem ipsum */</style><p>Real words.</p>"]]);
  const r = RP.useSiteFacts(s.dir, s.pages, null, "5715397006");
  assert.deepStrictEqual(r.warnings, ["Placeholder text (lorem ipsum) from the mockup on home: replace it with the client's words before go-live."]);
});

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
