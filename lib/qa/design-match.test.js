"use strict";
// node --test lib/qa/design-match.test.js
const test = require("node:test");
const assert = require("node:assert");
const { compare, describe } = require("./design-match");
const { phonesIn } = require("../gitops/sitePhone");

const base = { headerLinks: ["Home", "About", "Services", "Contact"], headings: ["let's connect", "have any questions?"], brokenImages: [], zeroBoxes: [],
  undefinedClasses: [], relativeAssets: [], tel: ["7577968600"], text: "Let's connect Have any questions? 757-796-8600", overflow: 0, height: 3000 };

test("a live page like its design passes", () => {
  assert.deepStrictEqual(compare(base, { ...base }, { phonesIn }), { ok: true, action: [], info: [] });
});

test("Contour 16 Nov: header with no links, the design's section missing", () => {
  const r = compare(base, { ...base, headerLinks: [], headings: ["get in touch"], text: "Get in touch At a glance 757-796-8600" }, { phonesIn });
  assert.strictEqual(r.ok, false);
  assert.ok(r.action.some((a) => /header shows no menu links \(the design has 4\)/.test(a)));
  assert.ok(r.action.some((a) => /2 of the design's 2 section heading/.test(a)));
});

test("Magnolia 9 Nov: lost styling, pictures never uploaded, empty form box, sideways scroll", () => {
  const r = compare(base, { ...base, undefinedClasses: ["g99-button-2"], relativeAssets: ["assets/img/ivory-silk.webp"], zeroBoxes: ["iframe"], overflow: 40 }, { phonesIn });
  assert.strictEqual(r.action.length, 4);
});

test("the site's phone over the design's is a note, not an action; so is a much shorter page", () => {
  const r = compare(base, { ...base, tel: ["3045526757"], text: base.text.replace("757-796-8600", "304-552-6757"), height: 1200 }, { phonesIn });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.info.map((i) => i.split(":")[0]), ["phone differs from the design", "the page is 40% of the design's height (1200px vs 3000px)"]);
});

test("a heading present as text (not as a heading) still counts as there", () => {
  assert.strictEqual(compare(base, { ...base, headings: [] }).ok, true);
});

test("describe: action lines and notes, each with its page", () => {
  const d = describe([{ slug: "home", action: ["styling lost: x"], info: ["phone differs from the design: a"] }, { slug: "about", unchecked: true, error: "timeout", action: [], info: [] }]);
  assert.deepStrictEqual(d.action, ["Design check — home: styling lost: x"]);
  assert.deepStrictEqual(d.info, ["Design note — home: phone differs from the design: a", "Design check — about: not checked (timeout)"]);
});
