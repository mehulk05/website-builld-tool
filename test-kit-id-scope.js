// White Orchid beta, 18 Nov 2026: cssToKit moved Botox Cosmetic's c000050::after watermark to Site Settings as
// .elementor-element-c000050, and Home's and About's c000050 (another section) got it too: 101px sideways scroll.
"use strict";
const assert = require("assert");
const { cssToKit } = require("./lib/gitops/auditFixes");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); } };
const doc = (css, pageCss) => JSON.stringify({ document_settings: pageCss ? { custom_css: pageCss } : {}, elements: [
  { id: "c000050", elType: "container", settings: css ? { custom_css: css } : {}, elements: [{ id: "w000051", elType: "widget", widgetType: "heading", settings: {}, elements: [] }] }] });
const run = () => {
  const files = new Map([
    ["resources/pages/botox-cosmetic/elementor.json", doc("selector::after{right:-7%;width:620px}", ".elementor-element-w000051{color:red}")],
    ["resources/pages/about/elementor.json", doc("", "")]]);
  return { files, out: cssToKit(files) };
};
t("one page's element rule does not reach the same-numbered element on another page", () => {
  const { files, out } = run();
  const botox = JSON.parse(files.get("resources/pages/botox-cosmetic/elementor.json")).elements[0];
  const about = JSON.parse(files.get("resources/pages/about/elementor.json")).elements[0];
  assert.notStrictEqual(botox.id, about.id);
  assert.ok(out.css.includes(`.elementor-element-${botox.id}::after`), out.css);
  assert.ok(!out.css.includes(`elementor-element-${about.id}`) && !out.css.includes("c000050"), out.css);
});
t("the page's own CSS follows its renamed elements", () => {
  const { files, out } = run();
  const w = JSON.parse(files.get("resources/pages/botox-cosmetic/elementor.json")).elements[0].elements[0];
  assert.ok(out.css.includes(`.elementor-element-${w.id}{color:red}`), out.css);
});
t("the same page gets the same ids on every ship", () => {
  assert.strictEqual(run().out.css, run().out.css);
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
