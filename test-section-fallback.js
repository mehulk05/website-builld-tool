// Exact copies (lib/gitops/elementor-agent/sectionFallback.js): a native document that lost words keeps
// the page native and puts back only the source section(s) holding them — never the whole page over a
// few menu words (Embodied, restyle-ship-1792419666223, 2026-10-19).
const assert = require("assert");
const DA = require("./lib/design-agent");
const { keepLostSections, sectionsShownTwice, sourceBlocks, pageBlocks, nameOf } = require("./lib/gitops/elementor-agent/sectionFallback");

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

t("a block that is the whole page is never kept: the page stays native and the words are reported", () => {
  const r = keepLostSections({ doc: { elements: [box("c1", heading("unrelated"))] }, html: "<body><p>alpha beta</p></body>", ...W });
  assert.deepStrictEqual(r.missing.sort(), ["alpha", "beta"]);
  assert.strictEqual(r.doc, null, "nothing kept: the native document ships as it is");
  assert.deepStrictEqual(r.stillMissing.sort(), ["alpha", "beta"]);
  assert.strictEqual(r.refused.length, 1);
});

// A Claude Design export (Twin Cities Periodontics, Dec 2026): every section three wrappers down, each with
// its data-screen-label. Read as one block, a few lost words pasted the whole page back over one section.
const section = (label, words) => `<div data-screen-label="${label}" style="padding: 40px"><h2>${label} heading</h2><p>${words}</p></div>`;
const designPage = `<!doctype html><html><head><style>.sc-x{color:red}</style></head><body><div id="dc-root"><div class="sc-host"><div style="font-family: Mulish">
${section("2a Hero", "Expert periodontal care in Minneapolis for healthy smiles")}
${section("2a Welcome", "Welcome to our practice where gentle care meets modern technology")}
${section("2a Reviews", "Patients say the team was kind and the implant feels natural")}
${section("2a Schedule", "Book your consultation today and meet our periodontists")}
</div></div></div></body></html>`;
const sectionBox = (id, label, words) => box(id, heading(`${label} heading`), heading(words));
const designDoc = (skipReviewWords) => ({ elements: [
  sectionBox("h", "2a Hero", "Expert periodontal care in Minneapolis for healthy smiles"),
  sectionBox("w", "2a Welcome", "Welcome to our practice where gentle care meets modern technology"),
  sectionBox("r", "2a Reviews", skipReviewWords ? "Patients say the team was kind" : "Patients say the team was kind and the implant feels natural"),
  sectionBox("s", "2a Schedule", "Book your consultation today and meet our periodontists"),
] });

t("Claude Design export: the wrappers are opened, one block per labelled section", () => {
  const blocks = pageBlocks(designPage);
  assert.deepStrictEqual(blocks.map((b) => nameOf(b.chunk)), ["2a Hero", "2a Welcome", "2a Reviews", "2a Schedule"]);
  assert.ok(blocks[0].open.includes('id="dc-root"') && blocks[0].open.includes("font-family: Mulish"), "each block keeps its wrappers' opening tags");
  assert.strictEqual(blocks[0].close, "</div></div></div>");
});

t("Claude Design export, words lost in one section: only that section is kept as html, in its place — no page twice", () => {
  const r = keepLostSections({ doc: designDoc(true), html: designPage, ...W });
  assert.ok(r.doc);
  assert.deepStrictEqual(r.replaced, ["2a Reviews"]);
  assert.deepStrictEqual(r.stillMissing, []);
  const els = r.doc.elements.filter((e) => e.settings._title !== "Kept sections' CSS");
  assert.strictEqual(els.length, 4, "four sections, none added");
  assert.strictEqual(els[2].settings._title, "Kept as html (exact copy)");
  const kept = els[2].elements[0].settings.html;
  assert.ok(kept.includes("implant feels natural") && !kept.includes("Expert periodontal"), "the Reviews section only");
  assert.ok(kept.startsWith('<div id="dc-root">') && kept.endsWith("</div></div></div>"), "inside its wrappers");
  assert.strictEqual(els[0].id, "h", "the other sections stay native");
});

t("a block holding two or more sections is refused, even when it holds the lost words", () => {
  const two = `<body><div class="wrap">${section("A", "alpha words here")}${section("B", "beta words here")}</div><p>closing words for the page that are long enough to keep the wrap below most of the page words in count here</p></body>`;
  const r = keepLostSections({ doc: { elements: [box("c1", heading("closing words for the page that are long enough to keep the wrap below most of the page words in count here"))] }, html: two, ...W });
  assert.ok(!JSON.stringify(r.doc || {}).includes("alpha words"), "the two-section block is not on the page");
  assert.ok(r.refused.some((x) => /2 sections/.test(x)), r.refused.join());
  assert.ok(r.stillMissing.includes("alpha"));
});

t("a page shown twice (native + the whole page as one html widget) is caught; a normal page is not", () => {
  const long = (label) => `${label} ` + "gentle periodontal care with modern technology for every patient who visits our calm office and leaves with a healthy smile".split(" ").map((w) => w + label.length).join(" ");
  const sec = (label) => `<div data-screen-label="${label}"><p>${long(label)}</p></div>`;
  const html = `<body><div id="dc-root"><div class="sc-host"><div>${sec("2a Nav")}${sec("2a Hero")}${sec("2a Welcomes")}</div></div></div></body>`;
  const native = { elements: ["2a Nav", "2a Hero", "2a Welcomes"].map((l, i) => box("n" + i, heading(long(l)))) };
  assert.deepStrictEqual(sectionsShownTwice({ doc: native, html, wordsOf: DA.wordsOf }), []);
  const twice = { elements: [...native.elements, { id: "k", elType: "container", settings: {}, elements: [{ id: "kh", elType: "widget", widgetType: "html", settings: { html }, elements: [] }] }] };
  assert.deepStrictEqual(sectionsShownTwice({ doc: twice, html, wordsOf: DA.wordsOf }), ["2a Hero", "2a Welcomes"], "the nav is skipped: a menu twice is normal");
});

// Twin Cities Periodontics, restyle-ship-1796791943172: the reviews slider's "01 / 03" counter was not in the native
// section, so "What Our Patients Say" was swapped for the design's code and then flattened to text and images.
t("a slider's counter (01 / 03) is not a lost word: the native section stays", () => {
  const html = `<body><main><section data-screen-label="2a Reviews"><h2>What Our Patients Say</h2>
    <p>I recently had a dental implant at Twin Cities Periodontics.</p><div class="count"><span>01</span> / <span>03</span></div></section></main></body>`;
  const doc = { elements: [box("c1", heading("What Our Patients Say"), heading("I recently had a dental implant at Twin Cities Periodontics."))] };
  const r = keepLostSections({ doc, html, ...W });
  assert.strictEqual(r.doc, null, `kept: ${r.replaced.join(", ")}`);
  assert.deepStrictEqual(r.missing, []);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
