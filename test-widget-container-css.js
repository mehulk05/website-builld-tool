// Rules for a widget's inner wrapper (".elementor-widget-container") style nothing on Elementor's lean markup, which
// every Growth99 site uses. Magnolia Contact, 18 Nov 2026: the crop of a photo the design zooms to 135% was written for
// that wrapper, so the photo spilled out and the page scrolled sideways by 22px.
"use strict";
const assert = require("assert");
const fs = require("fs");
const { widgetContainerCss, autofixDoc } = require("./lib/gitops/elementor-agent/autofix");

let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack.split("\n").slice(0, 3).join("\n       ")); } }

t("the Magnolia Contact rule styles the widget itself", () => {
  assert.deepStrictEqual(widgetContainerCss(".elementor-element-w00002d .elementor-widget-container{overflow:hidden}"),
    { css: ".elementor-element-w00002d{overflow:hidden}", n: 1 });
});
t("a child combinator and the element's own 'selector' are rewritten too", () => {
  assert.strictEqual(widgetContainerCss(".elementor-element-abc > .elementor-widget-container{padding:4px}").css, ".elementor-element-abc{padding:4px}");
  assert.strictEqual(widgetContainerCss("selector .elementor-widget-container{border-radius:8px}").css, "selector{border-radius:8px}");
});
t("other rules are left exactly as they are", () => {
  for (const css of [".elementor-element-w1 img{transform:scale(1.35)}", ".elementor-widget-container{margin:0}", "a.selector-x{color:red}", ""]) {
    assert.deepStrictEqual(widgetContainerCss(css), { css, n: 0 });
  }
});
t("autofixDoc rewrites the page's CSS and each element's CSS, and says so", () => {
  const doc = { document_settings: { custom_css: ".elementor-element-w00002d .elementor-widget-container{overflow:hidden}\n.elementor-element-w00002d img{transform:scale(1.35)}" },
    elements: [{ id: "c1", elType: "container", settings: {}, elements: [{ id: "w1", elType: "widget", widgetType: "image", settings: { image: { url: "x", id: "1" }, custom_css: "selector .elementor-widget-container{overflow:hidden}" }, elements: [] }] }] };
  const fixed = autofixDoc(doc);
  assert.strictEqual(doc.document_settings.custom_css, ".elementor-element-w00002d{overflow:hidden}\n.elementor-element-w00002d img{transform:scale(1.35)}");
  assert.strictEqual(doc.elements[0].elements[0].settings.custom_css, "selector{overflow:hidden}");
  assert.ok(fixed.some((x) => /2 rule\(s\) for the widget's inner wrapper/.test(x)), fixed.join(" | "));
});
t("the design check treats the form card's links wrapper as the tool's own marker", () => {
  assert.ok(/form-links/.test(fs.readFileSync(require.resolve("./lib/qa/design-match"), "utf8").match(/const MARKERS = .*$/m)[0]));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
