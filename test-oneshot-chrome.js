// lib/oneshot/chrome.js: rows whose items touch (rowGapProblems) and the pages-only push that must still
// ship the header/footer templates + menu when the site has none yet (applyChrome templatesInRepo).
const assert = require("assert");
const fs = require("fs");
const C = require("./lib/oneshot/chrome");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};
const row = (id, gap, n = 2) => ({ id, elType: "container", settings: { flex_direction: "row", ...(gap === undefined ? {} : { flex_gap: { column: gap, row: "32" } }) },
  elements: Array.from({ length: n }, (_, i) => ({ id: id + i, elType: "widget", widgetType: "image", settings: {}, elements: [] })) });

t("a row of two items with a 0px column gap is reported", () => {
  const p = C.rowGapProblems({ elements: [{ id: "s", elType: "container", settings: {}, elements: [row("c000105", "0")] }] });
  assert.strictEqual(p.length, 1);
  assert.match(p[0], /c000105 is a row of 2 items with a 0px column gap/);
});

t("a 24px gap, no flex_gap (Elementor's 20px default), a column, or a single item pass", () => {
  const col = { id: "k", elType: "container", settings: { flex_direction: "column", flex_gap: { column: "0" } }, elements: row("x", "0").elements };
  assert.deepStrictEqual(C.rowGapProblems({ elements: [row("a", "24"), row("b", undefined), col, row("d", "0", 1)] }), []);
});

t("the live infratest home page (beta branch) is caught", () => {
  if (!fs.existsSync("/tmp/infra-home.json")) return console.log("       (skipped: no copy of the infratest home page)");
  const p = C.rowGapProblems(JSON.parse(fs.readFileSync("/tmp/infra-home.json", "utf8")));
  assert.ok(p.some((x) => /c000105/.test(x)), p.join("\n"));
});

const chrome = { header: { id: "h", elType: "container", settings: {}, elements: [] }, footer: { id: "f", elType: "container", settings: {}, elements: [] }, css: "", menu: [{ title: "About", url: "/about/" }] };
const page = () => new Map([["resources/pages/about/elementor.json", JSON.stringify({ elements: [
  { id: "h", elType: "container", settings: { _title: C.HEADER }, elements: [] },
  { id: "b", elType: "container", settings: {}, elements: [] },
  { id: "f", elType: "container", settings: { _title: C.FOOTER }, elements: [] }] })]]);

t("pages-only push to a site with no templates yet ships the templates and the menu", () => {
  const files = page();
  C.applyChrome(files, chrome, { pagesOnly: true, templatesInRepo: false });
  assert.ok(files.has("resources/templates/g99-header/resource.json"));
  assert.ok(files.has("resources/menus.json"));
});

t("pages-only push to a site that has them leaves templates and menu alone", () => {
  const files = page();
  C.applyChrome(files, chrome, { pagesOnly: true, templatesInRepo: true });
  assert.ok(!files.has("resources/templates/g99-header/resource.json"));
  assert.ok(!files.has("resources/menus.json"));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
