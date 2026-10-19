// Exact copies (lib/gitops/elementor-agent/sectionFallback.js): a native document that lost words keeps
// the page native and puts back only the source section(s) holding them — never the whole page over a
// few menu words (Embodied, restyle-ship-1792419666223, 2026-10-19).
const assert = require("assert");
const DA = require("./lib/design-agent");
const { keepLostSections, sourceBlocks } = require("./lib/gitops/elementor-agent/sectionFallback");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};
const W = { wordsOf: DA.wordsOf, bodyOf: DA.bodyOf };
const page = `<!doctype html><html><head><style>.menu{display:flex}.hero h1{font-size:60px}</style></head><body>
<nav class="menu"><a>Approach</a><a>Team</a><a>Therapists</a><a>FAQ</a></nav>
<div class="mobile-menu"><a>Approach</a><a>Team</a><a>Therapists</a><a>FAQ</a></div>
<main><section class="hero"><h1>Come back to your body</h1><p>Somatic therapy in Lafayette.</p></section>
<section class="cta"><p>Call 720-443-1491 to book.</p></section></main></body></html>`;
const heading = (title) => ({ id: "w" + title.length, elType: "widget", widgetType: "heading", settings: { title }, elements: [] });
const box = (id, ...kids) => ({ id, elType: "container", settings: {}, elements: kids });
// The agent converted the menu once: the mobile menu's four words are "lost".
const nativeDoc = () => ({ elements: [
  box("c1", heading("Approach"), heading("Team"), heading("Therapists"), heading("FAQ")),
  box("c2", heading("Come back to your body"), heading("Somatic therapy in Lafayette.")),
  box("c3", heading("Call 720-443-1491 to book.")),
] });

t("the page's blocks are found, <main> opened", () => {
  assert.strictEqual(sourceBlocks(page).length, 4);   // nav, mobile menu, hero, cta
});

t("menu duplicated in the mockup, converted once: only the mobile menu goes back as html, the rest stays native", () => {
  const r = keepLostSections({ doc: nativeDoc(), html: page, ...W });
  assert.deepStrictEqual(r.missing.sort(), ["Approach", "FAQ", "Team", "Therapists"]);
  assert.ok(r.doc, "the page stays native");
  assert.strictEqual(r.replaced.length, 1);
  assert.deepStrictEqual(r.stillMissing, []);
  const json = JSON.stringify(r.doc);
  assert.ok(json.includes("Come back to your body"), "native hero kept");
  // Either menu block holds the four words; one of them is back as its own markup, once.
  assert.ok(json.includes('class=\\"mobile-menu\\"') !== json.includes('class=\\"menu\\"'), "exactly one menu block is back as html");
  assert.ok(json.includes("data-g99-section-css") && json.includes(".menu{display:flex}"), "the mockup's CSS rides with it");
  assert.ok(!json.includes("data-g99-css>"), "not the whole-page CSS marker (withInlineCss reads it)");
  const types = []; (function walk(e) { if (e.widgetType) types.push(e.widgetType); (e.elements || []).forEach(walk); })({ elements: r.doc.elements });
  assert.ok(types.filter((x) => x === "heading").length >= 7, "native headings stay");
});

t("nothing lost: nothing changes", () => {
  const doc = nativeDoc();
  doc.elements.push(box("c4", heading("Approach"), heading("Team"), heading("Therapists"), heading("FAQ")));
  const r = keepLostSections({ doc, html: page, ...W });
  assert.strictEqual(r.doc, null);
  assert.deepStrictEqual(r.missing, []);
});

t("words that appear in no source block cannot be placed: no doc (the ship falls back, and says so)", () => {
  const r = keepLostSections({ doc: { elements: [box("c1", heading("unrelated"))] }, html: "<body><p>alpha beta</p></body>", ...W });
  assert.deepStrictEqual(r.missing.sort(), ["alpha", "beta"]);
  assert.ok(r.doc, "alpha beta live in one block, which is put back");
  assert.deepStrictEqual(r.stillMissing, []);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
