// Automatic repairs before the Elementor gate (lib/gitops/elementor-agent/autofix.js): a formatting slip is
// fixed, never a reason to ship the whole page as html widgets.
const assert = require("assert");
const { autofixDoc } = require("./lib/gitops/elementor-agent/autofix");
const { lintDoc } = require("./lib/gitops/elementor-agent/lint");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};
const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });

// One of every repairable problem lint.js reports.
const broken = () => ({ schema_version: 1, elementor_version: "3", document_settings: { custom_css: ".x{content:\"\\201C\"}" }, elements: [
  { id: "c000001", elType: "container", settings: { flex_direction: "row" }, elements: [
    { id: "c000002", elType: "container", settings: { _grid_column_span: 2 }, elements: [
      w("w000001", "heading", { title: "Come back to your body", typography_font_size: { unit: "px", size: 56 } }),
      w("w000001", "button", { text: "Book a call" }),
    ] },
    { id: "c000003", elType: "container", settings: { container_type: "grid", grid_columns_grid: { unit: "fr", size: 3 }, grid_rows_grid: { unit: "fr", size: 4 } }, elements: [
      w("w000003", "image", { image: { url: "{{SITE_URL}}/wp-content/uploads/2026/10/hero.webp", id: "" }, height: { unit: "px", size: 420 } }),
      w("w000004", "icon-list", { icon_list: [] }),
      w("w000005", "testimonial", { testimonial_content: "Life changing" }),
      w("w000006", "heading", { title: "<span style=\"font-size:40px\">Couples</span>", typography_text_transform: "none" }),
      w("w000007", "text-editor", { editor: "Line one\\nline two" }),
    ] },
  ] },
] });

t("every formatting problem is repaired and the gate then passes", () => {
  const doc = broken();
  assert.ok(lintDoc(doc).problems.length >= 10, "the sample really is broken first");
  const fixed = autofixDoc(doc);
  assert.ok(fixed.length >= 10, fixed.join("\n"));
  assert.deepStrictEqual(lintDoc(doc).problems, []);
});

t("repairs keep the content: words, links and image addresses untouched", () => {
  const doc = broken();
  autofixDoc(doc);
  const all = JSON.stringify(doc);
  for (const words of ["Come back to your body", "Book a call", "Life changing", "Couples", "{{SITE_URL}}/wp-content/uploads/2026/10/hero.webp"]) {
    assert.ok(all.includes(words), words);
  }
});

t("the safe values: mobile heading size, row widths, grid rows, text transform", () => {
  const doc = broken();
  autofixDoc(doc);
  const [col1, grid] = doc.elements[0].elements;
  const h = col1.elements[0].settings;
  assert.strictEqual(h.typography_font_size_mobile.size, 35);   // 56 × 0.62
  assert.strictEqual(h.typography_text_transform, "none");
  assert.strictEqual(col1.settings.width.size, 50);              // two columns in the row
  assert.strictEqual(col1.settings.width_mobile.size, 100);
  assert.strictEqual(grid.settings.grid_rows_grid.size, 2);       // 5 items in 3 columns
  assert.strictEqual(grid.settings.grid_columns_grid_mobile.size, 1);
  assert.notStrictEqual(col1.elements[0].id, col1.elements[1].id, "duplicate ids made unique");
});

t("what cannot be repaired is still caught: no elements, an image with no usable address", () => {
  assert.deepStrictEqual(lintDoc({ elements: [] }).problems, ["no elements"]);
  const doc = { elements: [{ id: "c1", elType: "container", settings: {}, elements: [w("w1", "image", { image: { url: "assets/hero.webp" } })] }] };
  autofixDoc(doc);
  assert.match(lintDoc(doc).problems.join(" "), /image url not absolute/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
